import { describe, expect, it } from 'bun:test';
import { codexRolloutsOf } from '#domain/usage/codex-token-log';
import { type SeatTokenLogs, tokenLogsToRead } from '#domain/usage/token-log-files';

function seatOf(account: string, files: [path: string, realPath?: string][], root = `/${account}/projects`) {
  const logs = files.map(([path, realPath]) => ({
    path: `/${account}/projects/${path}`,
    realPath: realPath ?? `${root}/${path}`,
  }));
  return { account, provider: 'claude', root, files: logs } satisfies SeatTokenLogs;
}

function plan(...seats: SeatTokenLogs[]) {
  return tokenLogsToRead(seats).map(({ account, path }) => `${account}:${path}`);
}

describe('the logs a machine reads', () => {
  it('reads every log of every seat when none is linked', () => {
    const read = plan(seatOf('personal', [['a.jsonl']]), seatOf('work', [['a.jsonl']]));
    expect(read).toEqual(['personal:/personal/projects/a.jsonl', 'work:/work/projects/a.jsonl']);
  });
  it('leaves a log linked from another seat to the seat that holds it, in either order', () => {
    const personal = seatOf('personal', [['a.jsonl']]);
    const work = seatOf('work', [['a.jsonl', '/personal/projects/a.jsonl'], ['b.jsonl']]);
    for (const seats of [
      [personal, work],
      [work, personal],
    ]) {
      const read = plan(...seats);
      expect(read.toSorted()).toEqual(['personal:/personal/projects/a.jsonl', 'work:/work/projects/b.jsonl']);
    }
  });
  it('reads a log that leaves every seat once, for the first seat that reaches it', () => {
    const read = plan(
      seatOf('personal', [['old.jsonl', '/mnt/old.jsonl']]),
      seatOf('work', [['old.jsonl', '/mnt/old.jsonl']])
    );
    expect(read).toEqual(['personal:/personal/projects/old.jsonl']);
  });
  it('treats a seat whose folder is a link as the owner of what is inside it', () => {
    const read = plan(seatOf('work', [['a.jsonl']], '/mnt/disk/projects'));
    expect(read).toEqual(['work:/work/projects/a.jsonl']);
  });
  it('reads one folder once when two seats link all of it', () => {
    const read = plan(seatOf('personal', [['a.jsonl']], '/mnt/all'), seatOf('work', [['a.jsonl']], '/mnt/all'));
    expect(read).toEqual(['personal:/personal/projects/a.jsonl']);
  });
});

describe('the rollouts a machine reads', () => {
  const log = (account: string, path: string, createdAt?: number) => ({
    account,
    path: `/${account}/${path}`,
    createdAt,
  });

  it('prefers a rollout to its compressed copy, and names a session by its file', () => {
    const rollouts = codexRolloutsOf([
      log('work', '10/a.jsonl'),
      log('work', '10/a.jsonl.zst'),
      log('work', '10/b.jsonl.zst'),
    ]);
    expect(rollouts.map(({ path, session }) => [path, session])).toEqual([
      ['/work/10/a.jsonl', 'a.jsonl'],
      ['/work/10/b.jsonl.zst', 'b.jsonl'],
    ]);
  });
});
