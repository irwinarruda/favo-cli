import { dlopen } from 'bun:ffi';
import type { Stats } from 'node:fs';
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const NativeLibraryName = /opentui[^/\\]*\.(?:so|dylib|dll)$/;
const KnownSymbol = { getArenaAllocatedBytes: { args: [], returns: 'u64' } } as const;
const OwnerOnlyFolderMode = 0o700;
const OwnerOnlyFileMode = 0o600;
const OthersCanWrite = 0o022;
const NewFileOnly = 'wx';
const UnusedAfterMs = 7 * 24 * 60 * 60 * 1_000;

export async function keepNativeLibrary(folder: string, embeddedFiles: readonly Blob[] = Bun.embeddedFiles) {
  try {
    const libraries = (embeddedFiles as readonly File[]).filter(({ name }) => NativeLibraryName.test(name));
    const [library] = libraries;
    if (!library || libraries.length > 1) return undefined;
    const bytes = Buffer.from(await library.arrayBuffer());
    const file = join(folder, basename(library.name));
    await claimFolder(folder);
    if (!(await isIntact(file, bytes))) {
      await publish(file, bytes);
      if (!(await isIntact(file, bytes))) return undefined;
    }
    dlopen(file, KnownSymbol).close();
    await markUsed(file);
    await removeUnused(folder);
    return file;
  } catch {
    return undefined;
  }
}

async function claimFolder(folder: string) {
  await mkdir(folder, { recursive: true, mode: OwnerOnlyFolderMode });
  const entry = await lstat(folder);
  if (!entry.isDirectory() || !isOwn(entry)) throw new Error(`${folder} is not a folder of this user`);
  await chmod(folder, OwnerOnlyFolderMode);
}

async function isIntact(file: string, bytes: Buffer) {
  const entry = await lstat(file).catch(() => undefined);
  if (!entry?.isFile() || !isOwn(entry) || canOthersWrite(entry)) return false;
  return bytes.equals(await readFile(file));
}

async function publish(file: string, bytes: Buffer) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: NewFileOnly, mode: OwnerOnlyFileMode });
    await rename(temporary, file).catch(() => {});
  } finally {
    await rm(temporary, { force: true });
  }
}

async function markUsed(file: string) {
  const now = new Date();
  await utimes(file, now, now).catch(() => {});
}

async function removeUnused(folder: string) {
  for (const name of await readdir(folder)) {
    const file = join(folder, name);
    const entry = await lstat(file).catch(() => undefined);
    if (entry && Date.now() - entry.mtimeMs > UnusedAfterMs) await rm(file).catch(() => {});
  }
}

function isOwn(entry: Stats) {
  return process.getuid === undefined || entry.uid === process.getuid();
}

function canOthersWrite(entry: Stats) {
  return process.getuid !== undefined && (entry.mode & OthersCanWrite) !== 0;
}
