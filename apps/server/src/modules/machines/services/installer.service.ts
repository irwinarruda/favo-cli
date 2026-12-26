import { installHooks } from '@favo/contracts/rpc/hooks/install-hooks';
import { listHooks } from '@favo/contracts/rpc/hooks/list-hooks';
import { refreshHooks } from '@favo/contracts/rpc/hooks/refresh-hooks';
import { HookState } from '@favo/domain/hooks/provider-hook';
import { RemoteSystem, SshFailureCode, versionFrom } from '@favo/domain/machines/machine';
import { fetchCommandFor, installPlanFor, isOnSameNetwork, ProbeCommands } from '@favo/domain/machines/remote-commands';
import { assertDomain, DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { EntryKind } from '@favo/domain/sharing/shared-item';
import type { HooksService } from '@/modules/accounts/services/hooks.service';
import type { ReleaseAssets } from '@/modules/machines/gateways/release-assets';
import type { RemoteBackends } from '@/modules/machines/gateways/remote-backends';
import type { Ssh } from '@/modules/machines/gateways/ssh';
import type { MachinesService } from '@/modules/machines/services/machines.service';
import type { FileSystem } from '@/modules/system/gateways/file-system';
import type { FavoPaths } from '@/shared/config/favo-paths';

const FetchTimeoutMs = 300_000;

export class InstallerService {
  private readonly downloads = new Map<string, Promise<string>>();

  constructor(
    private readonly machines: MachinesService,
    private readonly ssh: Ssh,
    private readonly remotes: RemoteBackends,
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
    const probes = system === RemoteSystem.posix ? [ProbeCommands.posix, ProbeCommands.connection] : [];
    const [uname, connection] = await Promise.all(probes.map((command) => this.ssh.exec(target, command)));
    const isNearby = isOnSameNetwork(connection?.stdout ?? '');
    assertDomain(
      uname?.code !== SshFailureCode,
      DomainErrorCode.machineUnreachable,
      `Could not reach ${machine.name}.`
    );
    const plan = installPlanFor(system, uname?.stdout ?? '');
    const canFetch = system === RemoteSystem.posix && !isNearby;
    const fetchCommand = canFetch ? await this.fetchCommandOf(plan.assetName) : undefined;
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

  private async fetchCommandOf(assetName: string) {
    try {
      if (await this.hasLocalBuild(assetName)) return undefined;
      return fetchCommandFor(await this.releaseAssets.find(assetName, this.version));
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return undefined;
    }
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
    const path = `${this.paths.releasedAssets}/${assetName}`;
    if (await this.isMissing(path)) await this.releaseAssets.download(assetName, this.version, path);
    return path;
  }

  private async hasLocalBuild(assetName: string) {
    return !(await this.isMissing(this.localBuildOf(assetName)));
  }

  private localBuildOf(assetName: string) {
    return `${this.paths.versionedAssets}/${assetName}`;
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
