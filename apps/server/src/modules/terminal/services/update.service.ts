import type { FavoUpdatePlan } from '@favo/contracts/rpc/updates/plan-favo-update';
import type { PlanUpdateParams } from '@favo/contracts/rpc/updates/plan-update';
import type { StartProviderUpdatesParams } from '@favo/contracts/rpc/updates/start-provider-updates';
import { assetNameOn, isOlderVersion, LocalMachineId, MachineState, versionFrom } from '@favo/domain/machines/machine';
import { assertDomain, DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { remoteTerminalPlan, updateArgumentsFor } from '@favo/domain/terminal/terminal-plan';
import { FavoPackage, installLabelOf, installSourceOf, isStandaloneFavo } from '@favo/domain/updates/install-source';
import { UpdateState } from '@favo/domain/updates/update-outcome';
import type { ReleaseAssets } from '@/modules/machines/gateways/release-assets';
import type { MachinesService } from '@/modules/machines/services/machines.service';
import type { ProviderUpdatesService } from '@/modules/providers/services/provider-updates.service';
import type { FileSystem } from '@/modules/system/gateways/file-system';
import type { ProcessRunner } from '@/modules/system/gateways/process-runner';
import type { FavoPaths } from '@/shared/config/favo-paths';
import type { HostFacts } from '@/shared/config/host-facts';

const FavoCommand = 'favo';
const WindowsPlatform = 'win32';
const FirstStartTimeoutMs = 60_000;

export class UpdateService {
  constructor(
    private readonly providerUpdates: ProviderUpdatesService,
    private readonly machines: MachinesService,
    private readonly releaseAssets: ReleaseAssets,
    private readonly processes: ProcessRunner,
    private readonly fileSystem: FileSystem,
    private readonly paths: FavoPaths,
    private readonly host: HostFacts,
    private readonly callerEnv: Record<string, string | undefined>,
    private readonly version: string,
    private readonly binary?: string
  ) {}

  async planFavo(): Promise<FavoUpdatePlan> {
    const { version } = this;
    await this.providerUpdates.forgetSavedPaths();
    const standalone = await this.standaloneBinary();
    if (standalone) {
      const installedWith = `standalone install at ${standalone}`;
      return { version, installedWith, isStandalone: true, restart: this.planOf(standalone) };
    }
    const install = await this.installOf();
    if (!install) return { version };
    const { source, restart } = install;
    const installedWith = installLabelOf(source);
    if (await this.providerUpdates.isPinned(source)) {
      return { version, installedWith, heldBack: 'it is pinned in Homebrew' };
    }
    return { version, installedWith, upgrade: await this.providerUpdates.upgradeStep(source), restart };
  }

  async replaceFavo() {
    const { version } = this;
    const standalone = await this.standaloneBinary();
    assertDomain(standalone, DomainErrorCode.updateFailed, 'Only a standalone favo can replace itself.');
    const latest = await this.releaseAssets.latestVersion();
    if (!isOlderVersion(version, latest)) return { version };
    const staged = standalone.replace(/favo(\.exe)?$/i, `favo.new.${crypto.randomUUID()}$1`);
    await this.releaseAssets.download(assetNameOn(this.host.platform, this.host.arch), latest, staged);
    const check = await this.processes
      .run({ command: staged, args: ['--version'], timeoutMs: FirstStartTimeoutMs })
      .catch(() => undefined);
    if (check?.code !== 0 || versionFrom(check.stdout) !== latest) {
      await this.fileSystem.unlink(staged).catch(() => undefined);
      throw new DomainError(
        DomainErrorCode.updateFailed,
        `favo ${latest} does not start here, so it was not installed.`
      );
    }
    await this.fileSystem.replaceProgram(staged, standalone);
    return { version: latest };
  }

  async planOn({ machineId }: PlanUpdateParams) {
    const args = updateArgumentsFor({ isHereOnly: true, hasProviders: true });
    if (machineId === undefined || machineId === LocalMachineId) return this.planOf(this.binary ?? FavoCommand, args);
    const machine = await this.machines.requireRemote(machineId);
    const { state, isBehind, message } = await this.machines.status(machine.id);
    assertDomain(
      state !== MachineState.outdated && !isBehind,
      DomainErrorCode.machineOutdated,
      `${machine.name} runs an older favo. To update it: favo machine install ${machine.name}`
    );
    assertDomain(
      state === MachineState.online,
      DomainErrorCode.machineUnreachable,
      message ?? `Could not reach ${machine.name}.`
    );
    return remoteTerminalPlan(machine.target!, machine.system, args);
  }

  async startProviders({ providers, isRunningIncluded }: StartProviderUpdatesParams) {
    const installed = (await this.providerUpdates.versions()).filter(
      ({ provider, lastUpdate }) =>
        (providers === undefined || providers.includes(provider)) && lastUpdate?.state !== UpdateState.updating
    );
    if (installed.length === 0) return { started: [] };
    const chosen = installed.map(({ provider }) => provider);
    const args = updateArgumentsFor({ isHereOnly: true, hasProviders: true, providers: chosen, isRunningIncluded });
    const pid = this.processes.detach({ command: this.binary ?? FavoCommand, args });
    assertDomain(
      pid !== undefined,
      DomainErrorCode.updateNotStarted,
      'favo could not start updating the provider CLIs.'
    );
    await Promise.all(
      installed.map(({ provider, version }) =>
        this.providerUpdates.record(provider, { state: UpdateState.updating, from: version }, pid)
      )
    );
    return { started: installed.map(({ provider, version }) => ({ provider, version })) };
  }

  private async standaloneBinary() {
    if (!this.binary) return undefined;
    const realPath = await this.fileSystem.realPath(this.binary);
    const isStandalone = isStandaloneFavo(realPath) && !(await this.isInRuntime(realPath));
    return isStandalone ? realPath : undefined;
  }

  private async isInRuntime(realPath: string) {
    const runtime = await this.fileSystem.realPath(this.paths.runtime);
    return this.comparable(realPath).startsWith(`${this.comparable(runtime)}/`);
  }

  private comparable(path: string) {
    const forward = path.replaceAll('\\', '/');
    return this.host.platform === WindowsPlatform ? forward.toLowerCase() : forward;
  }

  private async installOf() {
    if (!this.binary) return undefined;
    const realPath = await this.fileSystem.realPath(this.binary);
    if (await this.isInRuntime(realPath)) return this.launcherInstall();
    const source = this.favoSourceOf(realPath);
    return source && { source, restart: this.planOf(`${source.root}/bin/${FavoCommand}`) };
  }

  private async launcherInstall() {
    const { FAVO_LAUNCHER: launcher, FAVO_LAUNCHER_NODE: node } = this.callerEnv;
    if (!launcher || !node) return undefined;
    const source = this.favoSourceOf(await this.fileSystem.realPath(launcher));
    return source && { source, restart: this.planOf(node, [launcher]) };
  }

  private favoSourceOf(path: string) {
    const source = installSourceOf(path);
    return source?.packageName === FavoPackage ? source : undefined;
  }

  private planOf(command: string, args: string[] = []) {
    return { command, args, env: {}, unsetEnv: [] };
  }
}
