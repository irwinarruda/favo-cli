import { describe, expect, it } from 'bun:test';
import { Protocol, type RpcRequest } from '@favo/contracts/rpc/envelope';
import { addMachine } from '@favo/contracts/rpc/machines/add-machine';
import { listProviderVersions } from '@favo/contracts/rpc/updates/list-provider-versions';
import { planFavoUpdate } from '@favo/contracts/rpc/updates/plan-favo-update';
import { planUpdate } from '@favo/contracts/rpc/updates/plan-update';
import { recordProviderUpdate } from '@favo/contracts/rpc/updates/record-provider-update';
import { replaceFavo } from '@favo/contracts/rpc/updates/replace-favo';
import { startProviderUpdates } from '@favo/contracts/rpc/updates/start-provider-updates';
import { FavoVersion } from '@favo/contracts/version';
import { decodeArguments } from '@favo/domain/terminal/terminal-plan';
import { createTestServer, Home } from '#test/support/test-server';

const HomebrewBinary = '/opt/homebrew/bin/favo';
const CellarBinary = '/opt/homebrew/Cellar/favo-cli/0.4.0/bin/favo';
const RuntimeBinary = `${Home}/.favo/runtime/0.4.0/favo`;
const Launcher = `${Home}/.nvm/versions/node/v24.16.0/lib/node_modules/favo-cli/bin/favo.mjs`;
const LauncherEnv = { FAVO_LAUNCHER: Launcher, FAVO_LAUNCHER_NODE: `${Home}/.nvm/versions/node/v24.16.0/bin/node` };

async function homebrewServer() {
  const server = createTestServer({ binary: HomebrewBinary, installed: [] });
  await server.fileSystem.link(CellarBinary, HomebrewBinary);
  server.processes.install('brew', '/opt/homebrew/bin/brew');
  return server;
}

function launcherServer(callerEnv: Record<string, string> = LauncherEnv) {
  const server = createTestServer({ binary: RuntimeBinary, installed: [], callerEnv });
  server.processes.install('npm', `${Home}/.nvm/versions/node/v24.16.0/bin/npm`);
  return server;
}

describe('updating favo on this computer', () => {
  it('runs Homebrew for a Homebrew favo, naming only favo', async () => {
    const plan = await (await homebrewServer()).client.call(planFavoUpdate, {});
    expect(plan.installedWith).toBe('Homebrew formula favo-cli');
    expect([plan.upgrade?.command, ...(plan.upgrade?.args ?? [])]).toEqual([
      '/opt/homebrew/bin/brew',
      'upgrade',
      '--formula',
      'favo-cli',
    ]);
  });
  it('has Homebrew fetch the tap first, or a release from the last day stays out of sight', async () => {
    const plan = await (await homebrewServer()).client.call(planFavoUpdate, {});
    expect(plan.upgrade?.env.HOMEBREW_AUTO_UPDATE_SECS).toBe('0');
    expect(plan.upgrade?.unsetEnv).toEqual(['HOMEBREW_NO_AUTO_UPDATE']);
  });
  it('restarts from the link Homebrew moves, not from the old version folder', async () => {
    const plan = await (await homebrewServer()).client.call(planFavoUpdate, {});
    expect(plan.restart?.command).toBe('/opt/homebrew/bin/favo');
  });
  it('runs the npm that holds the launcher', async () => {
    const plan = await launcherServer().client.call(planFavoUpdate, {});
    expect(plan.upgrade?.command).toBe(`${Home}/.nvm/versions/node/v24.16.0/bin/npm`);
    expect(plan.upgrade?.args).toEqual(['install', '--global', 'favo-cli@latest']);
    expect(plan.upgrade?.unsetEnv).toEqual([]);
  });
  it('restarts through the launcher, which fetches the new binary', async () => {
    const plan = await launcherServer().client.call(planFavoUpdate, {});
    expect(plan.restart).toMatchObject({ command: LauncherEnv.FAVO_LAUNCHER_NODE, args: [Launcher] });
  });
  it('restarts pnpm through the stable path, because the real one holds the old version', async () => {
    const stable = `${Home}/.local/share/pnpm/global/5/node_modules/favo-cli`;
    const versioned = `${Home}/.local/share/pnpm/global/5/.pnpm/favo-cli@0.4.0/node_modules/favo-cli`;
    const server = launcherServer({ ...LauncherEnv, FAVO_LAUNCHER: `${stable}/bin/favo.mjs` });
    await server.fileSystem.link(versioned, stable);
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan.installedWith).toBe('pnpm');
    expect(plan.restart?.args).toEqual([`${stable}/bin/favo.mjs`]);
  });
  it('looks for the package manager on a fresh PATH', async () => {
    const server = createTestServer({ binary: HomebrewBinary, installed: [], refreshedPath: '/new/bin' });
    await server.fileSystem.link(CellarBinary, HomebrewBinary);
    server.processes.installIn('/new/bin', 'brew');
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan.upgrade?.command).toBe('/new/bin/brew');
  });
  it('leaves a pinned favo alone', async () => {
    const server = await homebrewServer();
    server.processes.reply('/opt/homebrew/bin/brew list --pinned', { stdout: 'favo-cli\n' });
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan).toEqual({
      version: FavoVersion,
      installedWith: 'Homebrew formula favo-cli',
      heldBack: 'it is pinned in Homebrew',
    });
  });
  it('has no upgrade when the package manager is gone', async () => {
    const server = createTestServer({ binary: HomebrewBinary, installed: [] });
    await server.fileSystem.link(CellarBinary, HomebrewBinary);
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan.upgrade).toBeUndefined();
    expect(plan.installedWith).toBe('Homebrew formula favo-cli');
  });
  it('knows nothing to run from source', async () => {
    const server = createTestServer({ installed: [] });
    expect(await server.client.call(planFavoUpdate, {})).toEqual({ version: FavoVersion });
  });
  it('does not trust a launcher left in the environment by another favo', async () => {
    const server = createTestServer({ binary: `${Home}/.favo/bin/favo`, installed: [], callerEnv: LauncherEnv });
    server.processes.install('npm', '/usr/bin/npm');
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan.upgrade).toBeUndefined();
    expect(plan.restart).toMatchObject({ command: `${Home}/.favo/bin/favo`, args: [] });
  });
  it('knows nothing to run through npx', async () => {
    const launcher = `${Home}/.npm/_npx/a1b2/node_modules/favo-cli/bin/favo.mjs`;
    const server = launcherServer({ ...LauncherEnv, FAVO_LAUNCHER: launcher });
    expect(await server.client.call(planFavoUpdate, {})).toEqual({ version: FavoVersion });
  });
  it('does not take another package in that folder for favo', async () => {
    const server = createTestServer({ binary: '/opt/homebrew/Cellar/other/1.0/bin/favo', installed: [] });
    expect(await server.client.call(planFavoUpdate, {})).toEqual({ version: FavoVersion });
  });
});

describe('updating a standalone favo', () => {
  const Newer = '99.1.0';
  const Standalone = `${Home}/.favo/bin/favo`;
  const Command = `${Home}/.local/bin/favo`;
  const StagedFile = /\/\.favo\/bin\/favo\.new\.[\w-]+(?:\.exe)?$/;
  const StagedStart = /\/\.favo\/bin\/favo\.new\.\S+ --version$/;
  const platforms = [
    { platform: 'darwin', arch: 'arm64', asset: 'favo-darwin-arm64', extension: '' },
    { platform: 'darwin', arch: 'x64', asset: 'favo-darwin-x64', extension: '' },
    { platform: 'linux', arch: 'x64', asset: 'favo-linux-x64', extension: '' },
    { platform: 'linux', arch: 'arm64', asset: 'favo-linux-arm64', extension: '' },
    { platform: 'win32', arch: 'x64', asset: 'favo-windows-x64.exe', extension: '.exe' },
  ];

  async function standaloneServer({ platform, arch, extension } = platforms[2]!, latest = Newer) {
    const isWindows = platform === 'win32';
    const binary = `${Standalone}${extension}`;
    const server = createTestServer({ binary, installed: [], platform, arch, isWindows });
    await server.fileSystem.writePrivateText(binary, 'the running favo');
    server.releaseAssets.latest = latest;
    server.processes.reply(StagedStart, { stdout: `${latest}\n` });
    return { ...server, binary };
  }

  it.each(platforms)('swaps in the newest release on $platform $arch', async (platform) => {
    const server = await standaloneServer(platform);
    expect(await server.client.call(replaceFavo, {})).toEqual({ version: Newer });
    expect(server.releaseAssets.downloads).toEqual([
      { assetName: platform.asset, version: Newer, destination: expect.stringMatching(StagedFile) },
    ]);
    expect(server.releaseAssets.downloads[0]!.destination).toEndWith(platform.extension);
    expect(await server.fileSystem.readText(server.binary)).toBe(`${platform.asset} ${Newer}`);
    expect(await server.fileSystem.list(`${Home}/.favo/bin`)).toEqual([`favo${platform.extension}`]);
  });
  it.each(platforms)('is known and restarted from where it is on $platform $arch', async (platform) => {
    const server = await standaloneServer(platform);
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan).toEqual({
      version: FavoVersion,
      installedWith: `standalone install at ${server.binary}`,
      isStandalone: true,
      restart: { command: server.binary, args: [], env: {}, unsetEnv: [] },
    });
  });
  it('replaces the binary, not the link on the PATH', async () => {
    const server = createTestServer({ binary: Command, installed: [], platform: 'linux', arch: 'x64' });
    await server.fileSystem.writePrivateText(Standalone, 'the running favo');
    await server.fileSystem.link(Standalone, Command);
    server.releaseAssets.latest = Newer;
    server.processes.reply(StagedStart, { stdout: Newer });
    await server.client.call(replaceFavo, {});
    expect((await server.fileSystem.entry(Command)).kind).toBe('link');
    expect(await server.fileSystem.readText(Command)).toBe(`favo-linux-x64 ${Newer}`);
  });
  it.each([FavoVersion, '0.0.1'])('downloads nothing when the newest release is %s', async (latest) => {
    const server = await standaloneServer(platforms[2], latest);
    expect(await server.client.call(replaceFavo, {})).toEqual({ version: FavoVersion });
    expect(server.releaseAssets.downloads).toEqual([]);
  });
  it('keeps the favo it has when the download fails its checksum', async () => {
    const server = await standaloneServer();
    server.releaseAssets.downloadFailure = 'favo-linux-x64.gz failed its checksum.';
    await expect(server.client.call(replaceFavo, {})).rejects.toMatchObject({ code: 'assetMissing' });
    expect(await server.fileSystem.readText(server.binary)).toBe('the running favo');
  });
  it('downloads each time to a name of its own, so two updates at once never share a file', async () => {
    const server = await standaloneServer();
    await Promise.all([server.client.call(replaceFavo, {}), server.client.call(replaceFavo, {})]);
    const [first, second] = server.releaseAssets.downloads;
    expect(first!.destination).not.toBe(second!.destination);
    expect(await server.fileSystem.readText(server.binary)).toBe(`favo-linux-x64 ${Newer}`);
  });
  it.each([
    ['fails to load', { code: 1, stderr: 'GLIBC_2.99 not found' }],
    ['prints its version and then fails', { code: 1, stdout: `${Newer}\n` }],
    ['prints another version', { stdout: '99.0.9\n' }],
    ['is refused by the system', new Error('EACCES: permission denied, posix_spawn')],
  ])('keeps the favo it has when the new one %s', async (_how, reply) => {
    const server = await standaloneServer();
    server.processes.reply(StagedStart, reply);
    await expect(server.client.call(replaceFavo, {})).rejects.toMatchObject({
      code: 'updateFailed',
      message: `favo ${Newer} does not start here, so it was not installed.`,
    });
    expect(await server.fileSystem.readText(server.binary)).toBe('the running favo');
    expect(await server.fileSystem.list(`${Home}/.favo/bin`)).toEqual(['favo']);
  });
  it('knows the npm favo by its folder on Windows, however the drive and folders are capitalized', async () => {
    const launcher = 'C:/Users/Bee/AppData/Roaming/npm/node_modules/favo-cli/bin/favo.mjs';
    const server = createTestServer({
      home: 'c:/users/bee',
      binary: 'C:\\Users\\Bee\\.favo\\runtime\\0.4.0\\favo.exe',
      installed: [],
      platform: 'win32',
      arch: 'x64',
      isWindows: true,
      callerEnv: { FAVO_LAUNCHER: launcher, FAVO_LAUNCHER_NODE: 'C:/nodejs/node.exe' },
    });
    const plan = await server.client.call(planFavoUpdate, {});
    expect(plan.isStandalone).toBeUndefined();
    expect(plan.installedWith).toStartWith('npm in ');
    await expect(server.client.call(replaceFavo, {})).rejects.toMatchObject({ code: 'updateFailed' });
    expect(server.releaseAssets.downloads).toEqual([]);
  });
  it('never replaces a favo Homebrew or npm holds, or one from source', async () => {
    for (const server of [await homebrewServer(), launcherServer(), createTestServer()]) {
      server.releaseAssets.latest = Newer;
      await expect(server.client.call(replaceFavo, {})).rejects.toMatchObject({ code: 'updateFailed' });
      expect((await server.client.call(planFavoUpdate, {})).isStandalone).toBeUndefined();
      expect(server.releaseAssets.downloads).toEqual([]);
    }
  });
});

describe('updating the provider CLIs on a machine', () => {
  function fakeRemote(version: string, protocol = Protocol) {
    return {
      async send(request: RpcRequest) {
        const result = {
          version,
          protocol,
          hostname: 'devbox',
          platform: 'linux',
          arch: 'x64',
          home: '/h',
          directory: '/h',
        };
        return { id: request.id, ok: true as const, result };
      },
    };
  }

  async function fleet(version: string, protocol?: number) {
    const server = createTestServer({ binary: HomebrewBinary });
    await server.client.call(addMachine, { target: 'bee@devbox' });
    server.remotes.connect('devbox', fakeRemote(version, protocol));
    return server;
  }

  it('runs favo itself on this computer, skipping its own update', async () => {
    const server = createTestServer({ binary: HomebrewBinary });
    expect(await server.client.call(planUpdate, { machineId: 'local' })).toEqual({
      command: HomebrewBinary,
      args: ['update', '--skip-favo', '--machine', 'local'],
      env: {},
      unsetEnv: [],
    });
  });
  it('falls back to the favo on the PATH from source', async () => {
    const plan = await createTestServer().client.call(planUpdate, {});
    expect(plan.command).toBe('favo');
  });
  it('stays attached over ssh on another machine', async () => {
    const server = await fleet(FavoVersion);
    const plan = await server.client.call(planUpdate, { machineId: 'devbox' });
    expect(plan.command).toBe('ssh');
    expect(plan.args.slice(0, 3)).toEqual(['-t', '--', 'bee@devbox']);
    const encoded = plan.args[3]!.split(' ').at(-1)!;
    expect(decodeArguments(encoded)).toEqual(['update', '--skip-favo', '--machine', 'local']);
  });
  it('refuses a machine on an older favo, which has no such command', async () => {
    const server = await fleet('0.0.1');
    await expect(server.client.call(planUpdate, { machineId: 'devbox' })).rejects.toMatchObject({
      code: 'machineOutdated',
      message: 'devbox runs an older favo. To update it: favo machine install devbox',
    });
  });
  it('refuses a machine it cannot reach', async () => {
    const server = createTestServer();
    await server.client.call(addMachine, { target: 'bee@devbox' });
    await expect(server.client.call(planUpdate, { machineId: 'devbox' })).rejects.toMatchObject({
      code: 'machineUnreachable',
    });
  });
  it('passes on why a machine is not usable', async () => {
    const server = createTestServer();
    await server.client.call(addMachine, { target: 'bee@devbox' });
    server.remotes.failure = 'machineNeedsInstall';
    await expect(server.client.call(planUpdate, { machineId: 'devbox' })).rejects.toMatchObject({
      message: 'devbox: scripted failure',
    });
  });
  it('refuses a machine it does not know', async () => {
    await expect(createTestServer().client.call(planUpdate, { machineId: 'nope' })).rejects.toMatchObject({
      code: 'machineNotFound',
    });
  });
});

describe('updating the provider CLIs in the background', () => {
  const FirstPid = 7_000;

  function serverWith(installed: string[], { isFromSource = false } = {}) {
    const server = createTestServer({ binary: isFromSource ? undefined : HomebrewBinary, installed });
    server.processes.reply('/usr/bin/claude --version', { stdout: '2.1.290 (Claude Code)\n' });
    server.processes.reply('/usr/bin/codex --version', { stdout: 'codex-cli 0.164.0\n' });
    return server;
  }

  function startsOf(server: ReturnType<typeof createTestServer>, command = HomebrewBinary) {
    return server.processes.calls.filter((call) => call.command === command).map(({ args }) => args);
  }

  function versionChecksOf(server: ReturnType<typeof createTestServer>) {
    return server.processes.calls.filter(({ args }) => args.join(' ') === '--version').map(({ command }) => command);
  }

  it('starts favo apart from itself, naming each provider CLI installed here', async () => {
    const server = serverWith(['claude', 'codex']);
    expect(await server.client.call(startProviderUpdates, {})).toEqual({
      started: [
        { provider: 'claude', version: '2.1.290' },
        { provider: 'codex', version: '0.164.0' },
      ],
    });
    expect(startsOf(server)).toEqual([
      ['update', '--skip-favo', '--machine', 'local', '--provider', 'claude', '--provider', 'codex'],
    ]);
  });
  it('shows each of them updating at once, from the version it had', async () => {
    const server = serverWith(['claude', 'codex']);
    await server.client.call(startProviderUpdates, {});
    const [claude, codex] = await server.client.call(listProviderVersions, {});
    expect(claude?.lastUpdate).toMatchObject({ state: 'updating', from: '2.1.290' });
    expect(codex?.lastUpdate).toMatchObject({ state: 'updating', from: '0.164.0' });
  });
  it('ties the update to the favo it started, so it reads stopped once that one is gone', async () => {
    const server = serverWith(['claude']);
    await server.client.call(startProviderUpdates, {});
    server.processes.gone.add(FirstPid);
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(claude?.lastUpdate?.state).toBe('stopped');
  });
  it('updates only the provider CLIs it is asked for, and can include running ones', async () => {
    const server = serverWith(['claude', 'codex']);
    await server.client.call(startProviderUpdates, { providers: ['codex'], isRunningIncluded: true });
    expect(startsOf(server)).toEqual([
      ['update', '--skip-favo', '--machine', 'local', '--provider', 'codex', '--update-running'],
    ]);
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(claude?.lastUpdate).toBeUndefined();
  });
  it('leaves alone a provider CLI another favo is still updating', async () => {
    const server = serverWith(['claude', 'codex']);
    await server.client.call(startProviderUpdates, { providers: ['claude'] });
    const { started } = await server.client.call(startProviderUpdates, {});
    expect(started.map(({ provider }) => provider)).toEqual(['codex']);
    expect(startsOf(server).at(-1)).toEqual(['update', '--skip-favo', '--machine', 'local', '--provider', 'codex']);
  });
  it('starts nothing at all when every provider CLI is already updating', async () => {
    const server = serverWith(['claude']);
    await server.client.call(startProviderUpdates, {});
    expect(await server.client.call(startProviderUpdates, {})).toEqual({ started: [] });
    expect(startsOf(server)).toHaveLength(1);
  });
  it('keeps showing a provider CLI whose binary is gone for a moment while it updates', async () => {
    const server = serverWith(['claude']);
    await server.client.call(startProviderUpdates, {});
    server.processes.uninstall('claude');
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(claude).toMatchObject({ provider: 'claude', installedWith: 'being replaced by its update' });
    expect(claude?.version).toBeUndefined();
    expect(claude?.lastUpdate?.state).toBe('updating');
    server.processes.gone.add(FirstPid);
    expect(await server.client.call(listProviderVersions, {})).toEqual([]);
  });
  it('asks no provider CLI for its version while another favo updates it', async () => {
    const server = serverWith(['claude', 'codex']);
    server.processes.detach({ command: 'earlier', args: [] });
    const before = await server.client.call(listProviderVersions, {});
    await server.client.call(startProviderUpdates, { providers: ['claude'] });
    const checked = versionChecksOf(server).length;
    server.processes.reply('/usr/bin/claude --version', { stdout: '2.1.316 (Claude Code)\n' });
    const [claude, codex] = await server.client.call(listProviderVersions, {});
    expect(versionChecksOf(server).slice(checked)).toEqual(['/usr/bin/codex']);
    expect(claude).toMatchObject({ version: '2.1.290', installedWith: before[0]!.installedWith });
    expect(codex).toEqual(before[1]!);
  });
  it('asks again as soon as the update is over', async () => {
    const server = serverWith(['claude']);
    server.processes.detach({ command: 'earlier', args: [] });
    await server.client.call(startProviderUpdates, {});
    server.processes.reply('/usr/bin/claude --version', { stdout: '2.1.316 (Claude Code)\n' });
    await server.client.call(recordProviderUpdate, { provider: 'claude' });
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(claude?.version).toBe('2.1.316');
    expect(claude?.lastUpdate).toBeUndefined();
  });
  it('asks again when the favo that ran the update is gone', async () => {
    const server = serverWith(['claude']);
    server.processes.detach({ command: 'earlier', args: [] });
    await server.client.call(startProviderUpdates, {});
    server.processes.reply('/usr/bin/claude --version', { stdout: '2.1.316 (Claude Code)\n' });
    server.processes.gone.add(FirstPid + 1);
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(claude).toMatchObject({ version: '2.1.316', lastUpdate: { state: 'stopped' } });
  });
  it('gives the favo that runs the update the version it ended on', async () => {
    const server = serverWith(['claude']);
    const outcome = { state: 'updating' as const, from: '2.1.290' };
    await server.client.call(recordProviderUpdate, { provider: 'claude', outcome });
    server.processes.reply('/usr/bin/claude --version', { stdout: '2.1.316 (Claude Code)\n' });
    const [claude] = await server.client.call(listProviderVersions, { provider: 'claude' });
    expect(claude).toMatchObject({ version: '2.1.316', lastUpdate: { state: 'updating' } });
  });
  it('gives it that version even when a second favo started updating the same provider CLI', async () => {
    const server = serverWith(['claude']);
    const outcome = { state: 'updating' as const, from: '2.1.290' };
    await server.client.call(recordProviderUpdate, { provider: 'claude', outcome });
    const record = `${server.paths.updates}/claude.json`;
    const saved = JSON.parse((await server.fileSystem.readText(record)) ?? '');
    await server.fileSystem.replaceText(record, JSON.stringify({ ...saved, pid: saved.pid + 1 }));
    server.processes.reply('/usr/bin/claude --version', { stdout: '2.1.316 (Claude Code)\n' });
    const [claude] = await server.client.call(listProviderVersions, { provider: 'claude' });
    expect(claude?.version).toBe('2.1.316');
  });
  it('keeps showing a provider CLI whose version was unknown when its update started', async () => {
    const server = serverWith(['claude']);
    server.processes.detach({ command: 'earlier', args: [] });
    server.processes.reply('/usr/bin/claude --version', { stdout: '' });
    await server.client.call(startProviderUpdates, {});
    const checked = versionChecksOf(server).length;
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(versionChecksOf(server).slice(checked)).toEqual([]);
    expect(claude).toMatchObject({ provider: 'claude', lastUpdate: { state: 'updating' } });
    expect(claude?.version).toBeUndefined();
  });
  it('starts nothing when no provider CLI is installed', async () => {
    const server = serverWith([]);
    expect(await server.client.call(startProviderUpdates, {})).toEqual({ started: [] });
    expect(startsOf(server)).toEqual([]);
  });
  it('says so when favo cannot start, and marks nothing as updating', async () => {
    const server = serverWith(['claude']);
    server.processes.failToDetach(HomebrewBinary);
    await expect(server.client.call(startProviderUpdates, {})).rejects.toMatchObject({ code: 'updateNotStarted' });
    const [claude] = await server.client.call(listProviderVersions, {});
    expect(claude?.lastUpdate).toBeUndefined();
  });
  it('falls back to the favo on the PATH from source', async () => {
    const server = serverWith(['claude'], { isFromSource: true });
    await server.client.call(startProviderUpdates, {});
    expect(startsOf(server, 'favo')).toHaveLength(1);
  });
  it('runs on the machine it is sent to', async () => {
    const mac = serverWith(['claude']);
    const devbox = serverWith(['claude']);
    await mac.client.call(addMachine, { target: 'bee@devbox' });
    mac.remotes.connect('devbox', devbox.router);
    await mac.client.call(startProviderUpdates, {}, { machineId: 'devbox' });
    expect(startsOf(devbox)).toHaveLength(1);
    expect(startsOf(mac)).toEqual([]);
  });
});
