import { describe, expect, it } from 'bun:test';
import { FixedClock } from '@/modules/system/gateways/fixed.clock';
import { LoginShellEnvironment, ShellProbe } from '@/modules/system/gateways/login.shell-environment';
import { MemoryFileSystem } from '@/modules/system/gateways/memory.file-system';
import { ScriptedProcessRunner } from '@/modules/system/gateways/scripted.process-runner';

const Marker = '__FAVO_PATH__';
const Home = '/home/bee';
const SavedPathsFile = `${Home}/.favo/login-paths.json`;
const Zsh = {
  command: '/bin/zsh',
  home: Home,
  directory: `${Home}/project`,
  inheritedPath: '/inherited',
  savedPathsFile: SavedPathsFile,
};
const Minute = 60_000;

function answerOf(path: string, variables = ['', '', '', '', '']) {
  return [path, ...variables].map((value) => `${Marker}${value}`).join('') + Marker;
}

function computer() {
  const processes = new ScriptedProcessRunner();
  const fileSystem = new MemoryFileSystem();
  const clock = new FixedClock();
  function shellSays(stdout: string, code = 0, command = Zsh.command) {
    processes.reply(`${command} -ilc ${ShellProbe}`, { stdout, code });
  }
  return {
    processes,
    fileSystem,
    clock,
    shellSays,
    newFavo: (shell: Partial<typeof Zsh & { isPathResolved: boolean }> = {}) =>
      new LoginShellEnvironment(processes, fileSystem, clock, { ...Zsh, ...shell }),
    wait(minutes: number) {
      clock.instant = new Date(clock.instant.getTime() + minutes * Minute);
    },
  };
}

function shellWith(stdout: string) {
  const { shellSays, newFavo } = computer();
  shellSays(stdout);
  return newFavo();
}

describe('the login shell', () => {
  it('gives its PATH, past whatever a startup file prints', async () => {
    const shell = shellWith(`welcome back\n${answerOf('/opt/homebrew/bin:/usr/bin')}`);
    expect(await shell.path()).toBe('/opt/homebrew/bin:/usr/bin');
  });
  it('falls back to the inherited PATH when it answers nothing', async () => {
    expect(await shellWith('').path()).toBe('/inherited');
  });
  it('gives the variables a provider reads to turn updates off, and only those set', async () => {
    const shell = shellWith(answerOf('/usr/bin', ['1', '', '', '', '/seat']));
    expect(await shell.variables()).toEqual({ DISABLE_UPDATES: '1', CLAUDE_CONFIG_DIR: '/seat' });
  });
  it('asks the shell once', async () => {
    const { processes, newFavo } = computer();
    const shell = newFavo();
    await Promise.all([shell.path(), shell.variables(), shell.refresh(), shell.path()]);
    expect(processes.calls).toHaveLength(1);
  });
  it('runs away from the terminal, so an interactive shell cannot take it from favo', async () => {
    const { processes, newFavo } = computer();
    await newFavo().path();
    expect(processes.calls[0]?.isAwayFromTerminal).toBe(true);
  });
  it('is not killed before another machine stops waiting, so a slow profile can finish', async () => {
    const { processes, newFavo } = computer();
    await newFavo().path();
    const { timeoutMs = 0, killGraceMs = 0 } = processes.calls[0] ?? {};
    expect(timeoutMs + killGraceMs).toBeGreaterThan(45_000);
  });
});

describe('the PATH the login shell gave last time', () => {
  it('answers the next favo without asking the shell again', async () => {
    const { processes, shellSays, newFavo } = computer();
    shellSays(answerOf('/tools'));
    expect(await newFavo().path()).toBe('/tools');
    expect(await newFavo().path()).toBe('/tools');
    expect(processes.calls).toHaveLength(1);
  });
  it('lasts an hour', async () => {
    const { shellSays, newFavo, wait } = computer();
    shellSays(answerOf('/old'));
    await newFavo().path();
    shellSays(answerOf('/new'));
    wait(59);
    expect(await newFavo().path()).toBe('/old');
    wait(1);
    expect(await newFavo().path()).toBe('/new');
  });
  it('lasts an hour in a favo that stays open too', async () => {
    const { processes, shellSays, newFavo, wait } = computer();
    shellSays(answerOf('/old'));
    await newFavo().path();
    shellSays(answerOf('/new'));
    const comb = newFavo();
    expect(await comb.path()).toBe('/old');
    wait(60);
    expect(await comb.path()).toBe('/new');
    expect(await comb.path()).toBe('/new');
    expect(processes.calls).toHaveLength(2);
  });
  it('is forgotten for every folder and every inherited PATH at once', async () => {
    const { fileSystem, shellSays, newFavo } = computer();
    const others = [{ inheritedPath: '/other' }, { directory: `${Home}/other` }];
    shellSays(answerOf('/old'));
    for (const other of [{}, ...others]) await newFavo(other).path();
    shellSays(answerOf('/new'));
    const shell = newFavo();
    expect(await shell.path()).toBe('/old');
    await shell.forget();
    expect(await fileSystem.readText(SavedPathsFile)).toBeUndefined();
    expect(await shell.path()).toBe('/new');
    for (const other of others) expect(await newFavo(other).path()).toBe('/new');
  });
  it('can be forgotten when nothing was saved', async () => {
    const { shellSays, newFavo } = computer();
    shellSays(answerOf('/tools'));
    const shell = newFavo();
    await shell.forget();
    expect(await shell.path()).toBe('/tools');
  });
  it('is not trusted when the clock went back', async () => {
    const { shellSays, newFavo, wait } = computer();
    shellSays(answerOf('/old'));
    await newFavo().path();
    shellSays(answerOf('/new'));
    wait(-1);
    expect(await newFavo().path()).toBe('/new');
  });
  it('is forgotten when a startup file changes', async () => {
    const { fileSystem, shellSays, newFavo } = computer();
    shellSays(answerOf('/old'));
    await newFavo().path();
    shellSays(answerOf('/new'));
    await fileSystem.writePrivateText(`${Home}/.zshrc`, 'export PATH=/new');
    expect(await newFavo().path()).toBe('/new');
  });
  it('belongs to one shell, one home, one folder and one inherited PATH, and each keeps its own', async () => {
    const { processes, shellSays, newFavo } = computer();
    shellSays(answerOf('/from-zsh'));
    shellSays(answerOf('/from-bash'), 0, '/bin/bash');
    for (let round = 0; round < 2; round++) {
      expect(await newFavo().path()).toBe('/from-zsh');
      expect(await newFavo({ command: '/bin/bash' }).path()).toBe('/from-bash');
      await newFavo({ inheritedPath: '/other' }).path();
      await newFavo({ home: '/home/wasp' }).path();
      await newFavo({ directory: `${Home}/other` }).path();
    }
    expect(processes.calls).toHaveLength(5);
  });
  it('is all that is kept: no variable, and nothing older than an hour', async () => {
    const { fileSystem, shellSays, newFavo, wait } = computer();
    shellSays(answerOf('/tools', ['1', '', '', '', '/seat']));
    await newFavo({ inheritedPath: '/other' }).path();
    wait(61);
    await newFavo().path();
    const saved = JSON.parse((await fileSystem.readText(SavedPathsFile))!);
    expect(Object.values(saved)).toEqual([{ path: '/tools', savedAt: expect.any(Number) }]);
  });
  it('is never taken for the update switches, which always come from the shell', async () => {
    const { processes, shellSays, newFavo } = computer();
    shellSays(answerOf('/tools'));
    await newFavo().path();
    shellSays(answerOf('/tools', ['1', '', '', '', '']));
    expect(await newFavo().variables()).toEqual({ DISABLE_UPDATES: '1' });
    expect(processes.calls).toHaveLength(2);
  });
  it('gives way to a fresh answer, here and for the next favo', async () => {
    const { shellSays, newFavo } = computer();
    shellSays(answerOf('/old'));
    await newFavo().path();
    shellSays(answerOf('/new'));
    const shell = newFavo();
    expect(await shell.path()).toBe('/old');
    await shell.refresh();
    expect(await shell.path()).toBe('/new');
    expect(await newFavo().path()).toBe('/new');
  });
  it('still serves when asking again fails', async () => {
    const { shellSays, newFavo } = computer();
    shellSays(answerOf('/tools'));
    await newFavo().path();
    shellSays('', 143);
    const shell = newFavo();
    await shell.refresh();
    expect(await shell.path()).toBe('/tools');
  });
  it.each([
    ['an empty answer', '', 0],
    ['an empty PATH', answerOf(''), 0],
    ['a shell that was cut off', answerOf('/half'), 143],
  ])('is never %s', async (_name, stdout, code) => {
    const { fileSystem, processes, shellSays, newFavo } = computer();
    shellSays(stdout, code);
    await newFavo().path();
    expect(await fileSystem.readText(SavedPathsFile)).toBeUndefined();
    await newFavo().path();
    expect(processes.calls).toHaveLength(2);
  });
  it.each(['', '{', '[]', '{"key":{"path":""}}', 'null'])('is asked for again when the file holds %p', async (text) => {
    const { fileSystem, shellSays, newFavo } = computer();
    shellSays(answerOf('/tools'));
    await newFavo().path();
    await fileSystem.writePrivateText(SavedPathsFile, text);
    shellSays(answerOf('/new'));
    expect(await newFavo().path()).toBe('/new');
    expect(await newFavo().path()).toBe('/new');
  });
  it('is a convenience: favo works when it cannot be written', async () => {
    const { fileSystem, shellSays, newFavo } = computer();
    fileSystem.replaceText = () => Promise.reject(new Error('read-only disk'));
    shellSays(answerOf('/tools'));
    expect(await newFavo().path()).toBe('/tools');
  });
});

describe('a PATH the launch already found', () => {
  it('is used as it is, without asking the shell', async () => {
    const { processes, newFavo } = computer();
    expect(await newFavo({ isPathResolved: true }).path()).toBe('/inherited');
    expect(processes.calls).toHaveLength(0);
  });
  it('gives way to the shell when something is missing from it', async () => {
    const { shellSays, newFavo } = computer();
    shellSays(answerOf('/tools'));
    const shell = newFavo({ isPathResolved: true });
    await shell.refresh();
    expect(await shell.path()).toBe('/tools');
  });
});
