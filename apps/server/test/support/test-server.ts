import { createRpcClient } from '@favo/contracts/rpc/client';
import { ProviderId } from '@favo/domain/providers/provider';
import { ScriptedDesktopApps } from '@/modules/desktop/gateways/scripted.desktop-apps';
import { ScriptedHerdr } from '@/modules/herdr/gateways/scripted.herdr';
import { LoopbackRemoteBackends } from '@/modules/machines/gateways/loopback.remote-backends';
import { ScriptedReleaseAssets } from '@/modules/machines/gateways/scripted.release-assets';
import { ScriptedSsh } from '@/modules/machines/gateways/scripted.ssh';
import { StaticTailscale } from '@/modules/machines/gateways/static.tailscale';
import type { TailscalePeer } from '@/modules/machines/gateways/tailscale';
import { ScriptedProviderCli } from '@/modules/providers/gateways/scripted.provider-cli';
import { FixedClock } from '@/modules/system/gateways/fixed.clock';
import { InheritedShellEnvironment } from '@/modules/system/gateways/inherited.shell-environment';
import { MemoryFileSystem } from '@/modules/system/gateways/memory.file-system';
import { ScriptedProcessRunner } from '@/modules/system/gateways/scripted.process-runner';
import { MemoryTokenLogs } from '@/modules/usage/gateways/memory.token-logs';
import { ScriptedPriceSource } from '@/modules/usage/gateways/scripted.price-source';
import type { TokenLogs } from '@/modules/usage/gateways/token-logs';
import { createServer } from '@/server';
import { favoPathsOf } from '@/shared/config/favo-paths';

export const Home = '/home/bee';
export const UpdaterPid = 7000;

type TestServerOptions = {
  home?: string;
  hostname?: string;
  platform?: string;
  arch?: string;
  directory?: string;
  isWindows?: boolean;
  peers?: TailscalePeer[];
  callerEnv?: Record<string, string | undefined>;
  installed?: string[];
  binary?: string;
  shellVariables?: Record<string, string>;
  refreshedPath?: string;
  tokenLogs?: TokenLogs;
};

class FixedShellEnvironment extends InheritedShellEnvironment {
  refreshes = 0;

  constructor(
    path: string,
    private readonly fixed: Record<string, string>,
    private readonly refreshedPath = path
  ) {
    super(path);
  }

  override async path() {
    return this.refreshes > 0 ? this.refreshedPath : super.path();
  }

  override async refresh() {
    this.refreshes++;
  }

  override async variables() {
    return this.fixed;
  }
}

export function createTestServer(options: TestServerOptions = {}) {
  const fileSystem = new MemoryFileSystem();
  const processes = new ScriptedProcessRunner();
  for (const command of options.installed ?? ['claude', 'codex', 'agy', 'opencode']) processes.install(command);
  const clis = {
    [ProviderId.claude]: new ScriptedProviderCli(ProviderId.claude),
    [ProviderId.codex]: new ScriptedProviderCli(ProviderId.codex),
    [ProviderId.antigravity]: new ScriptedProviderCli(ProviderId.antigravity, false),
    [ProviderId.opencode]: new ScriptedProviderCli(ProviderId.opencode),
  };
  const ssh = new ScriptedSsh();
  const remotes = new LoopbackRemoteBackends();
  const releaseAssets = new ScriptedReleaseAssets(fileSystem);
  const desktopApps = new ScriptedDesktopApps(`${Home}/.config`);
  const herdr = new ScriptedHerdr();
  const tokenLogs = new MemoryTokenLogs();
  const priceSource = new ScriptedPriceSource();
  const clock = new FixedClock();
  const shell = new FixedShellEnvironment('/usr/bin:/bin', options.shellVariables ?? {}, options.refreshedPath);
  const home = options.home ?? Home;
  const paths = favoPathsOf({ home, isWindows: options.isWindows ?? false });
  const server = createServer(
    {
      fileSystem,
      processes,
      shell,
      clock,
      clis,
      ssh,
      tailscale: new StaticTailscale(options.peers),
      remotes,
      releaseAssets,
      desktopApps,
      herdr,
      tokenLogs: options.tokenLogs ?? tokenLogs,
      priceSource,
    },
    {
      paths,
      host: {
        hostname: options.hostname ?? 'macbook',
        platform: options.platform ?? 'darwin',
        arch: options.arch ?? 'arm64',
        home,
        directory: options.directory ?? `${home}/projects/hive`,
      },
      callerEnv: options.callerEnv ?? {},
      pid: UpdaterPid,
      binary: options.binary,
    }
  );
  return {
    ...server,
    client: createRpcClient(server.router),
    fileSystem,
    processes,
    clis,
    ssh,
    remotes,
    releaseAssets,
    desktopApps,
    herdr,
    tokenLogs,
    priceSource,
    clock,
    shell,
    paths,
  };
}

export async function seedClaudeBase(fileSystem: MemoryFileSystem) {
  await fileSystem.writePrivateText(`${Home}/.claude/CLAUDE.md`, 'be kind');
  await fileSystem.writePrivateText(`${Home}/.claude/settings.json`, '{}');
  await fileSystem.writePrivateText(`${Home}/.claude/.claude.json`, '{"oauth":"secret"}');
  await fileSystem.ensureDirectory(`${Home}/.claude/skills`);
  await fileSystem.ensureDirectory(`${Home}/.claude/projects`);
}
