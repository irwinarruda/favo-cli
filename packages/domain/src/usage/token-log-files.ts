import type { TokenSeat } from '#domain/usage/token-usage';

export type TokenLogFile = { path: string; realPath: string; createdAt?: number; stamp?: string };

export type TokenLogFolder = { root?: string; files: TokenLogFile[] };

export type SeatTokenLogs = TokenSeat & Pick<TokenLogFolder, 'root' | 'files'>;

export type SeatTokenLog = TokenLogFile & TokenSeat;

export function tokenLogsToRead(seats: SeatTokenLogs[]) {
  const roots = seats.flatMap(({ root }) => (root === undefined ? [] : [root]));
  const read = new Set<string>();
  const logs: SeatTokenLog[] = [];
  for (const { account, provider, root, files } of seats) {
    for (const file of files) {
      const isInAnotherSeat = !isInside(file.realPath, root) && roots.some((other) => isInside(file.realPath, other));
      if (isInAnotherSeat || read.has(file.realPath)) continue;
      read.add(file.realPath);
      logs.push({ ...file, account, provider });
    }
  }
  return logs;
}

function isInside(path: string, folder: string | undefined) {
  return folder !== undefined && path.startsWith(`${folder}/`);
}
