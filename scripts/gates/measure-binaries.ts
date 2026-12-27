import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { binaryNameOf } from '@/build-settings';
import type { Measurement } from './gate';

const ReleaseCompression = { level: 9 };
const Library = 'opentui';
const LibraryPath = /(?:\/\$bunfs\/|B:\/~BUN\/)root\/([\w.-]*opentui[\w.-]*\.(?:so|dylib|dll))/g;
const LongestPath = 200;

export async function measureBinaries(folder: string, targets: string[]): Promise<Measurement[]> {
  const binaries = await Promise.all(targets.map((target) => measureBinary(folder, target)));
  const wrong = binaries.filter(({ libraries }) => libraries.length !== 1);
  return [
    {
      id: 'terminal-library',
      measured: wrong.length,
      details: wrong.map(({ target, libraries }) => `${binaryNameOf(target)} holds ${libraries.join(', ') || 'none'}`),
    },
    ...binaries.flatMap(({ target, raw, compressed }) => [
      { id: `${target}-download`, measured: compressed },
      { id: `${target}-binary`, measured: raw },
    ]),
  ];
}

export function librariesIn(binary: Buffer) {
  const found = new Set<string>();
  for (let at = binary.indexOf(Library); at !== -1; at = binary.indexOf(Library, at + Library.length)) {
    const around = binary.toString('latin1', Math.max(0, at - LongestPath), at + LongestPath);
    for (const [, name] of around.matchAll(LibraryPath)) found.add(name!);
  }
  return [...found].sort();
}

async function measureBinary(folder: string, target: string) {
  const file = Bun.file(join(folder, binaryNameOf(target)));
  if (!(await file.exists())) throw new Error(`${file.name} is missing. Run: bun run build, or build:all with --all`);
  const binary = Buffer.from(await file.arrayBuffer());
  const compressed = await promisify(gzip)(binary, ReleaseCompression);
  return { target, raw: binary.length, compressed: compressed.length, libraries: librariesIn(binary) };
}
