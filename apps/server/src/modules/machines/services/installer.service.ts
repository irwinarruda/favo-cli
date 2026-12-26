import { installHooks } from '@favo/contracts/rpc/hooks/install-hooks';
import { listHooks } from '@favo/contracts/rpc/hooks/list-hooks';
import { refreshHooks } from '@favo/contracts/rpc/hooks/refresh-hooks';
import { HookState } from '@favo/domain/hooks/provider-hook';
import { RemoteSystem, SshFailureCode, versionFrom } from '@favo/domain/machines/machine';
import {
  fetchCommandFor,
  installPlanFor,
  isOnSameNetwork,
  ProbeCommands,
  parsePosixProbe,
  tailscaleAddressOf,
} from '@favo/domain/machines/remote-commands';
import { assertDomain, DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { EntryKind } from '@favo/domain/sharing/shared-item';
import type { HooksService } from '@/modules/accounts/services/hooks.service';
import type { ReleaseAssets } from '@/modules/machines/gateways/release-assets';
import type { RemoteBackends } from '@/modules/machines/gateways/remote-backends';
import type { Ssh } from '@/modules/machines/gateways/ssh';
import type { Tailscale } from '@/modules/machines/gateways/tailscale';
import type { MachinesService } from '@/modules/machines/services/machines.service';
import type { FileSystem } from '@/modules/system/gateways/file-system';
import type { FavoPaths } from '@/shared/config/favo-paths';

const FetchTimeoutMs = 300_000;

export class InstallerService {
  private readonly releases = new Map<string, Promise<{ url: string; sha256: string }>>();
  private readonly downloads = new Map<string, Promise<string>>();

  constructor(
    private readonly machines: MachinesService,
    private readonly ssh: Ssh,
    private readonly remotes: RemoteBackends,
    private readonly tailscale: Tailscale,
    private readonly releaseAssets: ReleaseAssets,
    private readonly hooks: HooksService,
    private readonly fileSystem: FileSystem,
    private readonly paths: FavoPaths,
    private readonly version: string
  ) {}

  async install(id: string) {
    const machine = await this.machines.requireRemote(id);
    const target = machine.target!;
    const system = machine.system ?? RemoteSystem.posix;
    const isWindows = system === RemoteSystem.windows;
    const probe = await this.ssh.exec(target, isWindows ? ProbeCommands.windowsInstall : ProbeCommands.posixInstall);
    assertDomain(probe.code !== SshFailureCode, DomainErrorCode.machineUnreachable, `Could not reach ${machine.name}.`);
    const { uname, connection } = isWindows ? { uname: '', connection: probe.stdout } : parsePosixProbe(probe.stdout);
    const isNearby = isOnSameNetwork(connection, await this.tailscaleRouteOf(connection));
    const plan = installPlanFor(system, uname, id);
    const canFetch = !isWindows && !isNearby;
    const fetchCommand = canFetch ? await this.fetchCommandOf(plan.assetName, plan.stagedName) : undefined;
    const binary = fetchCommand ? undefined : await this.binaryOf(plan.assetName);
    const hooksStep = await this.hooksStepFor(id);
    await this.ssh.exec(target, plan.prepare);
    const fetched = fetchCommand ? await this.ssh.exec(target, fetchCommand, FetchTimeoutMs) : undefined;
    assertDomain(
      fetched?.code !== SshFailureCode,
      DomainErrorCode.machineUnreachable,
      `Lost the connection to ${machine.name}.`
    );
    if (fetched?.code !== 0) {
      const localPath = binary ?? (await this.binaryOf(plan.assetName));
      const upload = await this.ssh.upload(target, localPath, plan.stagedPath, !isNearby);
      assertDomain(upload.code === 0, DomainErrorCode.machineUnreachable, `Upload to ${machine.name} failed.`);
    }
    this.remotes.close(id);
    const activate = await this.ssh.exec(target, plan.activate);
    const version = versionFrom(activate.stdout);
    assertDomain(version, DomainErrorCode.machineUnreachable, `favo did not start on ${machine.name}.`);
    if (hooksStep) await this.machines.forward(this.request(hooksStep, id)).catch(() => undefined);
    return { version };
  }

  private async tailscaleRouteOf(connection: string) {
    const address = tailscaleAddressOf(connection);
    if (!address) return undefined;
    const peers = await this.tailscale.peers().catch(() => []);
    return peers.find(({ addresses }) => addresses?.includes(address))?.route;
  }

  private async fetchCommandOf(assetName: string, stagedName: string) {
    try {
      if (await this.hasLocalBuild(assetName)) return undefined;
      return fetchCommandFor(await this.releaseOf(assetName), stagedName);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const hasCached = !(await this.isMissing(this.releasedBuildOf(assetName))) || this.downloads.has(assetName);
      if (!hasCached) throw error;
      return undefined;
    }
  }

  private releaseOf(assetName: string) {
    const running = this.releases.get(assetName);
    if (running) return running;
    const lookup = this.releaseAssets.find(assetName, this.version).finally(() => this.releases.delete(assetName));
    this.releases.set(assetName, lookup);
    return lookup;
  }

  private async binaryOf(assetName: string) {
    if (await this.hasLocalBuild(assetName)) return this.localBuildOf(assetName);
    const running = this.downloads.get(assetName);
    if (running) return running;
    const download = this.downloadRelease(assetName).finally(() => this.downloads.delete(assetName));
    this.downloads.set(assetName, download);
    return download;
  }

  private async downloadRelease(assetName: string) {
    const path = this.releasedBuildOf(assetName);
    if (await this.isMissing(path)) await this.releaseAssets.download(assetName, this.version, path);
    return path;
  }

  private async hasLocalBuild(assetName: string) {
    return !(await this.isMissing(this.localBuildOf(assetName)));
  }

  private localBuildOf(assetName: string) {
    return `${this.paths.versionedAssets}/${assetName}`;
  }

  private releasedBuildOf(assetName: string) {
    return `${this.paths.releasedAssets}/${assetName}`;
  }

  private async isMissing(path: string) {
    return (await this.fileSystem.entry(path)).kind === EntryKind.missing;
  }

  private async hooksStepFor(machineId: string) {
    try {
      const response = await this.machines.forward(this.request(listHooks.name, machineId));
      const hooks = response.ok ? listHooks.result.safeParse(response.result).data : undefined;
      return hooks?.some(({ state }) => state !== HookState.absent) ? refreshHooks.name : undefined;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      if (error.code !== DomainErrorCode.machineNeedsInstall) return undefined;
      return (await this.hooks.isInstalled()) ? installHooks.name : undefined;
    } finally {
      this.remotes.close(machineId);
    }
  }

  private request(method: string, machineId: string) {
    return { id: 0, method, params: {}, machineId };
  }
}
