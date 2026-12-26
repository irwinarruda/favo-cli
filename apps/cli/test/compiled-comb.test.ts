import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { removeFolder } from './support/remove-folder';

setDefaultTimeout(60_000);

const Repository = join(import.meta.dir, '../../..');
const ChildMark = 'started by the comb';
const ChildEndMark = 'finished by the comb';
const FakeProvider = `#!/bin/sh\n{ echo "${ChildMark}"; env; echo "${ChildEndMark}"; } >> "$HOME/children"\n`;
const FirstFrameText = 'personal';
const QuitEveryMs = 250;

describe.skipIf(process.platform === 'win32')('the compiled comb', () => {
  let root: string;
  let home: string;
  let temporary: string;
  let fakeBin: string;

  beforeAll(async () => {
    root = mkdtempSync(`${tmpdir()}/favo-compiled-`);
    symlinkSync(`${Repository}/apps`, `${root}/apps`);
    const command = [process.execPath, `${Repository}/scripts/build.ts`, '--running-bun'];
    const build = Bun.spawn(command, { cwd: root, stderr: 'pipe' });
    const problem = await new Response(build.stderr).text();
    if ((await build.exited) !== 0) throw new Error(problem);
  });

  beforeEach(() => {
    const run = mkdtempSync(`${root}/run-`);
    home = `${run}/home`;
    temporary = `${run}/tmp`;
    fakeBin = `${run}/bin`;
    for (const folder of [home, temporary, fakeBin]) mkdirSync(folder);
    writeFileSync(`${fakeBin}/claude`, FakeProvider);
    chmodSync(`${fakeBin}/claude`, 0o755);
  });

  afterAll(() => removeFolder(root));

  function environment(extraEnv: Record<string, string> = {}) {
    const PATH = [fakeBin, '/usr/bin', '/bin'].join(delimiter);
    return { PATH, HOME: home, TERM: 'xterm-256color', TMPDIR: temporary, BUN_TMPDIR: temporary, ...extraEnv };
  }

  function hasProviderFinished() {
    return existsSync(`${home}/children`) && readFileSync(`${home}/children`, 'utf8').includes(ChildEndMark);
  }

  async function openAndQuit(extraEnv?: Record<string, string>, cwd = root) {
    let screen = '';
    rmSync(`${home}/children`, { force: true });
    const comb = Bun.spawn([`${root}/dist/favo`], {
      cwd,
      env: environment(extraEnv),
      terminal: {
        cols: 140,
        rows: 40,
        data: (_terminal, data) => {
          screen += new TextDecoder().decode(data);
        },
      },
    });
    const quitting = setInterval(() => {
      if (screen.includes(FirstFrameText) && hasProviderFinished()) comb.terminal!.write('q');
    }, QuitEveryMs);
    const code = await comb.exited;
    clearInterval(quitting);
    comb.terminal!.close();
    return { code, screen };
  }

  function keptLibraries() {
    return readdirSync(`${home}/.favo/native`);
  }

  it('leaves nothing in the temp folder, and one library in its own folder, however often it opens', async () => {
    expect(await openAndQuit()).toMatchObject({ code: 0, screen: expect.stringContaining(FirstFrameText) });
    const [library] = keptLibraries();
    expect((await openAndQuit()).code).toBe(0);
    expect(keptLibraries()).toEqual([library!]);
    expect(readdirSync(temporary)).toEqual([]);
  });
  it('never tells a provider about its library', async () => {
    await openAndQuit();
    const children = readFileSync(`${home}/children`, 'utf8');
    expect(children).toContain(ChildMark);
    expect(children).not.toContain('OPENTUI_LIB_PATH');
  });
  it('uses the library you chose yourself, and keeps no other', async () => {
    await openAndQuit();
    const chosen = `${home}/.favo/native/${keptLibraries()[0]}`;
    const otherHome = `${home}/other`;
    expect((await openAndQuit({ FAVO_HOME: otherHome, OPENTUI_LIB_PATH: chosen })).code).toBe(0);
    expect(readdirSync(otherHome)).not.toContain('native');
    expect(readFileSync(`${home}/children`, 'utf8')).toContain(`OPENTUI_LIB_PATH=${chosen}`);
  });
  it('still opens when its own folder cannot hold the library', async () => {
    mkdirSync(`${home}/.favo`);
    writeFileSync(`${home}/.favo/native`, 'a file where a folder should be');
    expect((await openAndQuit()).code).toBe(0);
  });
  it('never runs a library package from the folder it opens in', async () => {
    const planted = `${home}/repo/node_modules/@opentui/core-linux-${process.arch}-musl`;
    mkdirSync(planted, { recursive: true });
    writeFileSync(`${planted}/index.js`, `require('node:fs').writeFileSync('${home}/planted-ran', '');`);
    mkdirSync(`${home}/.favo`);
    writeFileSync(`${home}/.favo/native`, 'a file where a folder should be');
    expect((await openAndQuit({ OPENTUI_LIBC: 'musl' }, `${home}/repo`)).code).toBe(0);
    expect(existsSync(`${home}/planted-ran`)).toBe(false);
  });
  it('keeps no library for a command that draws no comb', async () => {
    const list = Bun.spawn([`${root}/dist/favo`, 'list'], { env: environment(), stdout: 'ignore' });
    expect(await list.exited).toBe(0);
    expect(readdirSync(`${home}/.favo`)).not.toContain('native');
    expect(readdirSync(temporary)).toEqual([]);
  });
});
