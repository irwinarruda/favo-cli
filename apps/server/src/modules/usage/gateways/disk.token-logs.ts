import { Database } from 'bun:sqlite';
import { createReadStream, type Stats } from 'node:fs';
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createZstdDecompress } from 'node:zlib';
import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import type { TokenLogFolder } from '@favo/domain/usage/token-log-files';
import type { TokenTable } from '@favo/domain/usage/token-usage';
import { TokenLogs } from '@/modules/usage/gateways/token-logs';
import { ZstdFrameHeaderBytes, zstdContentSizeOf } from '@/modules/usage/utils/zstd-frame';

const CompressedSuffix = '.zst';
const DatabaseSuffix = '.db';
const WindowsPlatform = 'win32';
const LineBreak = 10;
const WholeFileLimitBytes = 32 * 1024 * 1024;
const StreamChunkBytes = 1024 * 1024;
const LongestTurnMs = 8;
const TurnsPerKey = 5;
const SettledAfterMs = 2_000;
const TableQuery = "select 1 from sqlite_master where type = 'table' and name = ?";

export class DiskTokenLogs extends TokenLogs {
  constructor(
    private readonly platform: string,
    private readonly wholeFileLimitBytes = WholeFileLimitBytes,
    private readonly streamChunkBytes = StreamChunkBytes,
    private readonly longestTurnMs = LongestTurnMs,
    private readonly settledAfterMs = SettledAfterMs
  ) {
    super();
  }

  async files(folder: string, suffixes: string[], isDeep = true) {
    const found: TokenLogFolder = { files: [] };
    const root = await realPathOf(folder);
    if (root === undefined) return found;
    await this.walk({ path: folder, realPath: root }, { suffixes, isDeep }, found, new Set());
    return { ...found, root, files: found.files.toSorted((left, right) => (left.path < right.path ? -1 : 1)) };
  }

  async childFiles(folder: string, relativePath: string) {
    const root = await realPathOf(folder);
    if (root === undefined) return { files: [] };
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    const files: TokenLogFolder['files'] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const path = `${folder}/${entry.name}/${relativePath}`;
      const realPath = await realPathOf(`${root}/${entry.name}/${relativePath}`);
      const info = realPath === undefined ? undefined : await stat(realPath).catch(() => undefined);
      if (realPath === undefined || !info?.isFile()) continue;
      files.push(await this.fileOf(path, realPath, info));
    }
    return { root, files: files.toSorted((left, right) => (left.path < right.path ? -1 : 1)) };
  }

  async read(path: string, markers: string[], onLine: (line: string) => void) {
    try {
      const needles = markers.map((marker) => Buffer.from(marker));
      const carried: Buffer[] = [];
      const { chunks, unpackedSize } = await this.chunksOf(path);
      let seen = 0;
      for await (const chunk of chunks) {
        seen += chunk.length;
        let from = 0;
        for (let end = chunk.indexOf(LineBreak); end >= 0; end = chunk.indexOf(LineBreak, from)) {
          const piece = chunk.subarray(from, end);
          emit(carried.length > 0 ? Buffer.concat([...carried.splice(0), piece]) : piece, needles, onLine);
          from = end + 1;
        }
        if (from < chunk.length) carried.push(chunk.subarray(from));
      }
      if (seen < (unpackedSize ?? 0)) throw new Error('it ends before its last line');
      if (carried.length > 0) emit(Buffer.concat(carried), needles, onLine);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new DomainError(DomainErrorCode.logUnreadable, `Could not read ${path}: ${reason}`);
    }
  }

  async rows(path: string, tables: TokenTable[], onRow: (row: unknown) => void) {
    try {
      using database = new Database(path, { readonly: true });
      let turnStartedAt = performance.now();
      for (const { name, query } of tables) {
        if (!database.query(TableQuery).get(name)) continue;
        for (const row of database.query(query).iterate()) {
          onRow(row);
          if (performance.now() - turnStartedAt < this.longestTurnMs) continue;
          for (let given = 0; given < TurnsPerKey; given += 1) await nextTurn();
          turnStartedAt = performance.now();
        }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new DomainError(DomainErrorCode.logUnreadable, `Could not read ${path}: ${reason}`);
    }
  }

  private async walk(
    folder: { path: string; realPath: string },
    wanted: { suffixes: string[]; isDeep: boolean },
    found: TokenLogFolder,
    walked: Set<string>
  ) {
    const { suffixes, isDeep } = wanted;
    if (walked.has(folder.realPath)) return;
    walked.add(folder.realPath);
    const entries = await readdir(folder.realPath, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = `${folder.path}/${entry.name}`;
      const direct = `${folder.realPath}/${entry.name}`;
      const isLink = entry.isSymbolicLink();
      const isLog = suffixes.some((suffix) => entry.name.endsWith(suffix));
      if (!isLink && entry.isDirectory()) {
        if (isDeep) await this.walk({ path, realPath: direct }, wanted, found, walked);
        continue;
      }
      if (!isLink && !isLog) continue;
      const realPath = isLink ? await realPathOf(direct) : direct;
      const info = realPath === undefined ? undefined : await stat(realPath).catch(() => undefined);
      if (realPath === undefined || info === undefined) continue;
      if (info.isDirectory()) {
        if (isDeep) await this.walk({ path, realPath }, wanted, found, walked);
        continue;
      }
      if (isLog) found.files.push(await this.fileOf(path, realPath, info));
    }
  }

  private async fileOf(path: string, realPath: string, info: Stats) {
    const pending = path.endsWith(DatabaseSuffix) ? await stat(`${realPath}-wal`).catch(() => undefined) : undefined;
    const isPending = pending !== undefined && pending.size > 0;
    const hasWaitingWritesOnWindows = isPending && this.platform === WindowsPlatform;
    const parts = isPending ? [info, pending] : [info];
    const changedAt = Math.max(...parts.flatMap(({ mtimeMs, ctimeMs }) => [mtimeMs, ctimeMs]));
    const stamp = parts.map(({ dev, ino, size, mtimeMs, ctimeMs }) => [dev, ino, size, mtimeMs, ctimeMs].join(':'));
    return {
      path,
      realPath,
      createdAt: info.birthtimeMs > 0 ? info.birthtimeMs : undefined,
      stamp: hasWaitingWritesOnWindows || Date.now() - changedAt < this.settledAfterMs ? undefined : stamp.join('|'),
    };
  }

  private async chunksOf(path: string): Promise<{ chunks: AsyncIterable<Buffer> | Buffer[]; unpackedSize?: number }> {
    const { size } = await stat(path);
    if (!path.endsWith(CompressedSuffix)) {
      if (size <= this.wholeFileLimitBytes) return { chunks: [await readFile(path)] };
      return { chunks: createReadStream(path, { highWaterMark: this.streamChunkBytes }) };
    }
    const unpackedSize = await this.unpackedSizeOf(path);
    if (unpackedSize !== undefined && Math.max(size, unpackedSize) <= this.wholeFileLimitBytes) {
      const unpacked = await Bun.zstdDecompress(await readFile(path));
      return { chunks: [Buffer.from(unpacked.buffer, unpacked.byteOffset, unpacked.byteLength)] };
    }
    const packed = createReadStream(path, { highWaterMark: this.streamChunkBytes });
    const unpacked = createZstdDecompress();
    packed.on('error', (error) => unpacked.destroy(error));
    unpacked.on('close', () => packed.destroy());
    return { chunks: packed.pipe(unpacked), unpackedSize };
  }

  private async unpackedSizeOf(path: string) {
    const file = await open(path, 'r');
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(ZstdFrameHeaderBytes), 0, ZstdFrameHeaderBytes, 0);
      return zstdContentSizeOf(buffer.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
  }
}

async function realPathOf(path: string) {
  const real = await realpath(path).catch(() => undefined);
  return real?.replaceAll('\\', '/');
}

function emit(line: Buffer, needles: Buffer[], onLine: (line: string) => void) {
  if (needles.some((needle) => line.includes(needle))) onLine(line.toString('utf8'));
}
