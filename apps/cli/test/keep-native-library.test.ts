import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { keepNativeLibrary } from '@/keep-native-library';
import { removeFolder } from './support/remove-folder';

const OpenTui = createRequire(realpathSync(Bun.resolveSync('@opentui/core', import.meta.dir)));
const Package = dirname(OpenTui.resolve(`@opentui/core-${process.platform}-${process.arch}`));
const LibraryFile = readdirSync(Package).find((name) => /opentui\.(?:so|dylib|dll)$/.test(name))!;
const Library = readFileSync(join(Package, LibraryFile));
const Name = LibraryFile.replace('opentui.', 'opentui-1a2b3c4d.');
const Embedded = [new File(['a grammar'], 'highlights-5e6f7a8b.scm'), new File([Library], Name)];
const Day = 24 * 60 * 60 * 1_000;
const isWindows = process.platform === 'win32';

let root: string;
let folder: string;

beforeEach(() => {
  root = mkdtempSync(`${tmpdir()}/favo-library-`).replaceAll('\\', '/');
  folder = `${root}/home/native`;
});

afterEach(() => removeFolder(root));

function keptFile() {
  return join(folder, Name);
}

describe('the native library the comb runs', () => {
  it('is written once and used again by every later start', async () => {
    expect(await keepNativeLibrary(folder, Embedded)).toBe(keptFile());
    const { ino } = statSync(keptFile());
    expect(await keepNativeLibrary(folder, Embedded)).toBe(keptFile());
    expect(statSync(keptFile()).ino).toBe(ino);
    expect(readdirSync(folder)).toEqual([Name]);
    expect(readFileSync(keptFile()).equals(Library)).toBe(true);
  });
  it('is one whole file when many combs start for the first time together', async () => {
    const starts = await Promise.all(Array.from({ length: 8 }, () => keepNativeLibrary(folder, Embedded)));
    if (!isWindows) expect(new Set(starts)).toEqual(new Set([keptFile()]));
    expect(readdirSync(folder)).toEqual([Name]);
    expect(readFileSync(keptFile()).equals(Library)).toBe(true);
  });
  it('is written again when the copy was cut short', async () => {
    await keepNativeLibrary(folder, Embedded);
    truncateSync(keptFile(), 4096);
    expect(await keepNativeLibrary(folder, Embedded)).toBe(keptFile());
    expect(readFileSync(keptFile()).equals(Library)).toBe(true);
  });
  it('is written again when the copy has other content of the same size', async () => {
    await keepNativeLibrary(folder, Embedded);
    writeFileSync(keptFile(), Buffer.alloc(Library.length));
    expect(await keepNativeLibrary(folder, Embedded)).toBe(keptFile());
    expect(readFileSync(keptFile()).equals(Library)).toBe(true);
  });
  it('goes away a week after its last use, along with what a crash left behind', async () => {
    mkdirSync(folder, { recursive: true });
    const ages = { 'libopentui-old.so': 8, 'libopentui-old.so.1.tmp': 8, 'libopentui-other.so': 6 };
    for (const [name, days] of Object.entries(ages)) {
      const lastUse = new Date(Date.now() - days * Day);
      writeFileSync(join(folder, name), 'old');
      utimesSync(join(folder, name), lastUse, lastUse);
    }
    await keepNativeLibrary(folder, Embedded);
    expect(readdirSync(folder).toSorted()).toEqual([Name, 'libopentui-other.so'].toSorted());
  });
  it('stays while it is in use, however old it is', async () => {
    await keepNativeLibrary(folder, Embedded);
    const lastUse = new Date(Date.now() - 30 * Day);
    utimesSync(keptFile(), lastUse, lastUse);
    expect(await keepNativeLibrary(folder, Embedded)).toBe(keptFile());
    expect(existsSync(keptFile())).toBe(true);
    expect(Date.now() - statSync(keptFile()).mtimeMs).toBeLessThan(Day);
  });
});

describe.skipIf(isWindows)('who can touch the native library', () => {
  it('is its owner alone, even when the folder was open before', async () => {
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, 0o777);
    await keepNativeLibrary(folder, Embedded);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(keptFile()).mode & 0o777).toBe(0o600);
  });
  it('replaces a copy that others can write to', async () => {
    await keepNativeLibrary(folder, Embedded);
    chmodSync(keptFile(), 0o666);
    await keepNativeLibrary(folder, Embedded);
    expect(statSync(keptFile()).mode & 0o777).toBe(0o600);
  });
  it('replaces a link with a real file, and leaves what it pointed to alone', async () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${root}/elsewhere`, Library);
    symlinkSync(`${root}/elsewhere`, keptFile());
    utimesSync(`${root}/elsewhere`, new Date(0), new Date(0));
    expect(await keepNativeLibrary(folder, Embedded)).toBe(keptFile());
    expect(realpathSync(keptFile())).toBe(join(realpathSync(folder), Name));
    expect(statSync(`${root}/elsewhere`).mtimeMs).toBe(0);
  });
  it('never uses a folder that is a link', async () => {
    mkdirSync(`${root}/elsewhere`);
    mkdirSync(`${root}/home`);
    symlinkSync(`${root}/elsewhere`, folder);
    expect(await keepNativeLibrary(folder, Embedded)).toBeUndefined();
    expect(readdirSync(`${root}/elsewhere`)).toEqual([]);
  });
});

describe('falling back to the copy inside favo', () => {
  it('happens when the folder cannot be made', async () => {
    writeFileSync(`${root}/home`, 'a file where a folder should be');
    expect(await keepNativeLibrary(folder, Embedded)).toBeUndefined();
  });
  it('happens when the system will not load the file', async () => {
    expect(await keepNativeLibrary(folder, [new File(['not a library'], Name)])).toBeUndefined();
  });
  it('happens when favo carries two libraries and cannot tell which one is right', async () => {
    const both = [...Embedded, new File([Library], Name.replace('1a2b', '9f9f'))];
    expect(await keepNativeLibrary(folder, both)).toBeUndefined();
    expect(existsSync(folder)).toBe(false);
  });
  it('happens from source, where nothing is embedded', async () => {
    expect(await keepNativeLibrary(folder)).toBeUndefined();
    expect(existsSync(folder)).toBe(false);
  });
});
