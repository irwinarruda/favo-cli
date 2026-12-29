import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { binaryNameOf, HostTarget } from '@/build-settings';
import type { GateReport } from './gate';
import { librariesIn, measureBinaries } from './measure-binaries';
import { type Chunk, measureBundle, measureWeb, startedWorkOf } from './measure-source';

setDefaultTimeout(30_000);

const Modules = 'node_modules/.bun';
const Zod = `${Modules}/zod@4.6.7/node_modules/zod/index.js`;
const React = `${Modules}/react@19.3.1/node_modules/react/index.js`;
const OldReact = `${Modules}/react@18.0.0/node_modules/react/index.js`;
const Devtools = `${Modules}/react-devtools-core@7.0.1/node_modules/react-devtools-core/dist/backend.js`;
const OpenTui = `${Modules}/@opentui+core@0.9.17/node_modules/@opentui/core/index.js`;

let folder: string;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'favo-gates-test-'));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function chunkOf(inputs: string[], bytes: number, imports: Chunk['imports'] = [], entryPoint?: string): Chunk {
  return { bytes, entryPoint, imports, inputs: Object.fromEntries(inputs.map((input) => [input, {}])) };
}

function measured(outputs: Record<string, Chunk>) {
  return Object.fromEntries(measureBundle(outputs).map(({ id, ...rest }) => [id, rest]));
}

describe('the bundle', () => {
  const Main = 'apps/cli/src/main.ts';
  const lazy = {
    './main.js': chunkOf(
      [Main],
      100,
      [
        { path: './shared.js', kind: 'import-statement' },
        { path: './comb.js', kind: 'dynamic-import' },
      ],
      Main
    ),
    './shared.js': chunkOf([Zod], 20),
    './comb.js': chunkOf([React, OpenTui], 1_000, [{ path: './shared.js', kind: 'import-statement' }]),
  };

  it('counts what a command loads apart from what the comb loads later', () => {
    expect(measured(lazy)).toMatchObject({
      'startup-code': { measured: 120 },
      'startup-packages': { measured: 0 },
      'bundle-code': { measured: 1_120 },
      'debug-packages': { measured: 0 },
      'duplicate-packages': { measured: 0 },
    });
  });
  it('names the packages of a comb that loads with every command', () => {
    const eager = {
      ...lazy,
      './main.js': chunkOf([Main], 100, [{ path: './comb.js', kind: 'import-statement' }], Main),
    };
    expect(measured(eager)).toMatchObject({
      'startup-code': { measured: 1_120 },
      'startup-packages': { measured: 2, details: ['react', '@opentui/core'] },
    });
  });
  it('names a debugging package, even one that only loads later', () => {
    const debuggable = { ...lazy, './devtools.js': chunkOf([Devtools], 5) };
    expect(measured(debuggable)['debug-packages']).toEqual({ measured: 1, details: ['react-devtools-core'] });
  });
  it('names a package bundled in two versions, with both places', () => {
    const doubled = { ...lazy, './old.js': chunkOf([OldReact], 5) };
    const places = `react: ${React.replace('index.js', '')} and ${OldReact.replace('index.js', '')}`;
    expect(measured(doubled)['duplicate-packages']).toEqual({ measured: 1, details: [places] });
  });
  it('reads the paths Windows writes', () => {
    const windows = (path: string) => path.replaceAll('/', '\\');
    const toShared = [{ path: './shared.js', kind: 'import-statement' }];
    const outputs = {
      './main.js': chunkOf([windows(Main)], 7, toShared, windows(Main)),
      './shared.js': chunkOf([Zod, React].map(windows), 20),
      './comb.js': chunkOf([windows(OpenTui)], 1_000, toShared),
    };
    expect(measured(outputs)).toMatchObject({
      'startup-code': { measured: 27 },
      'startup-packages': { details: ['react'] },
    });
  });
  it('fails rather than measure nothing when favo starts somewhere else', () => {
    expect(() => measureBundle({ './other.js': chunkOf([Zod], 1) })).toThrow('found 0');
  });
});

describe('the work a command starts', () => {
  it('lists each process and download, with the command that started it', async () => {
    const entry = join(folder, 'busy.ts');
    await Bun.write(
      entry,
      `await Bun.spawn([process.execPath, '--version'], { stdout: 'ignore' }).exited;
Bun.spawnSync({ cmd: [process.execPath, '--revision'] });
await fetch('data:,prices');
await fetch(new Request('data:,themes'));
await Bun.$\`echo hello\`.nothrow().quiet();`
    );
    const work = await startedWorkOf(entry, [['list']], join(folder, 'busy'));
    expect(work).toEqual([
      `favo list: spawn ${JSON.stringify([process.execPath, '--version'])}`,
      `favo list: spawnSync ${JSON.stringify([process.execPath, '--revision'])}`,
      'favo list: fetch "data:,prices"',
      'favo list: fetch "data:,themes"',
      'favo list: shell ["echo hello"]',
    ]);
  });
  it('is named even when it made the command crash, as a download does offline', async () => {
    const entry = join(folder, 'offline.ts');
    await Bun.write(entry, `await fetch('data:,prices'); throw new Error('offline');`);
    expect(await startedWorkOf(entry, [['list']], join(folder, 'offline'))).toEqual([
      'favo list: fetch "data:,prices"',
    ]);
  });
  it('is named even when it never ends, and the process it left holds the output', async () => {
    const entry = join(folder, 'hanging.ts');
    const shell = [process.execPath, '-e', 'await Bun.sleep(15_000)'];
    await Bun.write(
      entry,
      `await Bun.spawn(${JSON.stringify(shell)}, { stdout: 'ignore', stderr: 'inherit' }).exited;`
    );
    const start = performance.now();
    expect(await startedWorkOf(entry, [['list']], join(folder, 'hanging'), 4_000)).toEqual([
      `favo list: spawn ${JSON.stringify(shell)}`,
    ]);
    expect(performance.now() - start).toBeLessThan(12_000);
  });
  it('is not zero just because the command never ended', async () => {
    const entry = join(folder, 'stuck.ts');
    await Bun.write(entry, 'await Bun.sleep(60_000);');
    await expect(startedWorkOf(entry, [['list']], join(folder, 'stuck'), 1_000)).rejects.toThrow('limit of 1000 ms');
  });
  it('is not zero just because the command crashed', async () => {
    const entry = join(folder, 'broken.ts');
    await Bun.write(entry, `throw new Error('no comb today');`);
    await expect(startedWorkOf(entry, [['list']], join(folder, 'broken'))).rejects.toThrow('no comb today');
  });
});

it('measures the website as it is built, code apart from pictures and fonts', async () => {
  const [code, total] = await measureWeb(join(folder, 'web'));
  expect(code!.measured).toBeGreaterThan(10_000);
  expect(total!.measured).toBeGreaterThan(code!.measured);
  expect(total!.details).toHaveLength(5);
});

describe('a binary', () => {
  const One = 'js /$bunfs/root/libopentui-btrjeasm.so more /$bunfs/root/libopentui-btrjeasm.so opentui ';
  const Musl = '/$bunfs/root/libopentui-smyhkn1r.so ';

  it.each([
    [One, ['libopentui-btrjeasm.so']],
    [One + Musl, ['libopentui-btrjeasm.so', 'libopentui-smyhkn1r.so']],
    ['/$bunfs/root/libopentui-dqmd6b2v.dylib', ['libopentui-dqmd6b2v.dylib']],
    ['B:/~BUN/root/opentui-bdcyzt4n.dll', ['opentui-bdcyzt4n.dll']],
    ['@opentui/core and /$bunfs/root/main.js', []],
  ])('lists each terminal library it holds once', (content, libraries) => {
    expect(librariesIn(Buffer.from(content))).toEqual(libraries);
  });
  it('is measured on disk and compressed, and named when it holds two libraries', async () => {
    await Bun.write(join(folder, 'favo-linux-x64'), One + Musl);
    await Bun.write(join(folder, 'favo-windows-x64.exe'), `B:/~BUN/root/opentui-a.dll${'0'.repeat(10_000)}`);
    const [library, ...sizes] = await measureBinaries(folder, ['linux-x64', 'windows-x64']);
    expect(library).toEqual({
      id: 'terminal-library',
      measured: 1,
      details: ['favo-linux-x64 holds libopentui-btrjeasm.so, libopentui-smyhkn1r.so'],
    });
    expect(sizes.map(({ id }) => id)).toEqual([
      'linux-x64-download',
      'linux-x64-binary',
      'windows-x64-download',
      'windows-x64-binary',
    ]);
    expect(sizes[2]!.measured).toBeLessThan(sizes[3]!.measured);
  });
  it('has to be there', async () => {
    await expect(measureBinaries(folder, ['darwin-arm64'])).rejects.toThrow('bun run build');
  });
});

it('ends with an error and still writes the report when a gate fails', async () => {
  const work = join(folder, 'command');
  await Bun.write(join(work, 'dist', binaryNameOf(HostTarget)), 'a binary without a library');
  const command = [process.execPath, join(import.meta.dir, 'check-gates.ts'), 'binaries', '--json', 'out/gates.json'];
  const child = Bun.spawn(command, { cwd: work, stdout: 'pipe' });
  expect(await new Response(child.stdout).text()).toContain(`- ${binaryNameOf(HostTarget)} holds none`);
  expect(await child.exited).toBe(1);
  const { gates }: GateReport = await Bun.file(join(work, 'out/gates.json')).json();
  expect(gates.filter(({ isPassing }) => !isPassing).map(({ id }) => id)).toEqual(['terminal-library']);
});

it.each([
  [['binaries', '--json', '--all'], '--json'],
  [['binaries', '--json'], '--json'],
  [['binaries', '--al'], '--al'],
  [['binaries', 'linux-x64'], 'Usage'],
  [['sources'], 'Usage'],
  [[], 'Usage'],
])('refuses %j rather than check something else', async (options, problem) => {
  const command = [process.execPath, join(import.meta.dir, 'check-gates.ts'), ...options];
  const child = Bun.spawn(command, { cwd: folder, stdout: 'ignore', stderr: 'pipe' });
  expect(await new Response(child.stderr).text()).toContain(problem);
  expect(await child.exited).toBe(1);
  expect(await Bun.file(join(folder, '--all')).exists()).toBe(false);
});
