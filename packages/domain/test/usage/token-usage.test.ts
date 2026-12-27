import { describe, expect, it } from 'bun:test';
import {
  addTokenEntry,
  addToTokenReading,
  countedRowsOf,
  createTokenLedger,
  createTokenReading,
  MachineTokenUsage,
  olderRowsOf,
  rememberTokenRow,
  sortTokenRows,
  startSessionsOnce,
  type TokenEntry,
  type TokenUsageRow,
  TokenUsageVersion,
  tokenIdOf,
  tokenRowsOf,
} from '#domain/usage/token-usage';
import { hoursOf } from './ledger-of';

function rowOf(hour: number, overrides: Partial<TokenUsageRow> = {}): TokenUsageRow {
  return {
    hour: `2026-11-10T${String(hour).padStart(2, '0')}:00:00.000Z`,
    account: 'work',
    provider: 'claude',
    model: 'claude-test-1',
    input: 10,
    cacheRead: 1000,
    cacheWrite: 100,
    output: 50,
    sessions: 1,
    ...overrides,
  };
}

function countsOf(output: number) {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output };
}

function countedAs(account: string) {
  return { ...rowOf(14, { account }), requests: `${tokenIdOf('same')}:1:1:1:1` };
}

function named(row: TokenUsageRow, session = 'a') {
  return { ...row, session, requests: 'id:1:1:1:1' };
}

describe('the record a machine keeps', () => {
  const olderHours = (version: number, stored: TokenUsageRow[], fresh: TokenUsageRow[]) =>
    olderRowsOf({ stored, version, fresh }).map(({ account, hour }) => `${account} ${hour.slice(11, 13)}`);

  it('answers with the requests, and with what an older record knew beyond them', () => {
    const stored = [rowOf(9), rowOf(10), rowOf(11), named(rowOf(10, { output: 5, sessions: 0 })), named(rowOf(11))];
    expect(countedRowsOf(stored)).toEqual([
      rowOf(9),
      rowOf(10, { input: 0, cacheRead: 0, cacheWrite: 0, output: 45 }),
      { ...rowOf(10, { output: 5, sessions: 0 }), session: 'a' },
      { ...rowOf(11), session: 'a' },
    ]);
  });
  it('never adds an older hour to requests that already reach it', () => {
    const more = named(rowOf(10, { output: 80 }));
    expect(countedRowsOf([rowOf(10), more])).toEqual([{ ...rowOf(10, { output: 80 }), session: 'a' }]);
  });
  it('drops an older hour written again, number by number, under a second account', () => {
    const twice = [rowOf(9, { account: 'personal' }), rowOf(9)];
    expect(countedRowsOf(twice)).toEqual([twice[0]!]);
    expect(countedRowsOf([...twice, named(rowOf(9))])).toEqual([{ ...rowOf(9), session: 'a' }]);
  });
  it('keeps every older hour as it was, except in a record of the first version', () => {
    const stored = [rowOf(8), rowOf(10), rowOf(10, { account: 'gone' }), named(rowOf(12))];
    const fresh = [rowOf(10), rowOf(12)];
    for (const version of [2, 3, TokenUsageVersion]) {
      expect(olderHours(version, stored, fresh)).toEqual(['work 08', 'work 10', 'gone 10']);
    }
    expect(olderHours(1, stored, fresh)).toEqual(['work 08', 'gone 10']);
  });
  it('never moves a counted request, whatever a later log says of it', () => {
    const ledger = createTokenLedger('personal');
    rememberTokenRow(ledger, { ...countedAs('work'), session: 'first', sessions: 1 }, TokenUsageVersion);
    const at = Date.parse('2026-11-10T09:00:00.000Z');
    addTokenEntry(ledger, { key: 'same', at, session: 'other', model: 'other', ...countsOf(7) });
    expect(tokenRowsOf(ledger, 'claude')).toMatchObject([
      { hour: rowOf(14).hour, account: 'work', model: rowOf(14).model, session: 'first', output: 7, sessions: 1 },
    ]);
  });
  it('starts a session on the row of its first request, in this count and in every later one', () => {
    const ledger = createTokenLedger();
    for (const [key, minute, account] of [
      ['one', 5, 'work'],
      ['two', 40, 'personal'],
    ] as const) {
      ledger.source = { account };
      const at = Date.parse(`2026-11-10T14:${`${minute}`.padStart(2, '0')}:00.000Z`);
      addTokenEntry(ledger, { key, at, session: 'a', model: 'm', ...countsOf(1) });
    }
    const rows = tokenRowsOf(ledger, 'claude');
    const later = createTokenLedger();
    for (const row of sortTokenRows(rows)) rememberTokenRow(later, row, TokenUsageVersion);
    for (const each of [rows, tokenRowsOf(later, 'claude'), startSessionsOnce(sortTokenRows(rows))]) {
      expect(sortTokenRows(each).map(({ account, sessions }) => [account, sessions])).toEqual([
        ['personal', 0],
        ['work', 1],
      ]);
    }
  });
  it('gives a request the same id forever, because the record holds it', () => {
    expect(tokenIdOf('msg_one:req_one')).toBe('19eqh4begk3');
  });
  it('accepts a machine that was never read', () => {
    expect(MachineTokenUsage.safeParse({ rows: [], skippedRecords: 0 }).success).toBe(true);
    expect(MachineTokenUsage.safeParse({ rows: [rowOf(10, { output: -1 })], skippedRecords: 0 }).success).toBe(false);
  });
});

describe('rows by hour', () => {
  const entry = (minute: number, session: string, key?: string) => ({
    key,
    at: Date.parse('2026-11-10T14:00:00.000Z') + minute * 60_000,
    session,
    model: 'claude-test-1',
    input: 1,
    cacheRead: 2,
    cacheWrite: 3,
    output: 4,
  });

  it('counts a session that spans two hours once', () => {
    const ledger = createTokenLedger('work');
    for (const each of [entry(5, 'a'), entry(50, 'a'), entry(70, 'a'), entry(75, 'b')]) addTokenEntry(ledger, each);
    const rows = hoursOf(ledger, 'claude');
    expect(rows.map(({ hour, sessions, output }) => [hour.slice(11, 13), sessions, output])).toEqual([
      ['14', 1, 8],
      ['15', 1, 8],
    ]);
  });
  it('does not count a session for entries that name none', () => {
    const ledger = createTokenLedger('work');
    addTokenEntry(ledger, entry(5, ''));
    expect(hoursOf(ledger, 'claude')[0]?.sessions).toBe(0);
  });
  it('never merges entries that carry no key', () => {
    const ledger = createTokenLedger('work');
    addTokenEntry(ledger, entry(5, 'a'));
    addTokenEntry(ledger, entry(5, 'a'));
    addTokenEntry(ledger, entry(6, 'a', 'same'));
    addTokenEntry(ledger, entry(6, 'a', 'same'));
    expect(hoursOf(ledger, 'claude')[0]?.output).toBe(12);
  });
});

describe('what one log held', () => {
  const Start = Date.parse('2026-11-10T14:00:00.000Z');
  const entry = (minute: number, output: number, key?: string, model = 'claude-test-1'): TokenEntry => ({
    key,
    at: Start + minute * 60_000,
    session: 'a',
    model,
    input: 10 - output,
    cacheRead: 2,
    cacheWrite: 3,
    output,
  });

  function readingOf(entries: TokenEntry[]) {
    const reading = createTokenReading();
    for (const each of entries) addToTokenReading(reading, { ...each });
    return reading.entries;
  }

  function countedWith(entries: TokenEntry[], held?: string) {
    const ledger = createTokenLedger();
    if (held) rememberTokenRow(ledger, countedAs(held), TokenUsageVersion);
    ledger.source = { account: 'personal', createdAt: 300 };
    addTokenEntry(ledger, entry(30, 5, 'same'));
    ledger.source = { account: 'work', createdAt: 200 };
    for (const each of entries) addTokenEntry(ledger, each);
    return ledger;
  }

  it('keeps one entry for a request written several times in a row, with the largest numbers', () => {
    expect(readingOf([entry(1, 1, 'same'), entry(2, 4, 'same'), entry(2, 3, 'same')])).toEqual([
      { ...entry(1, 4, 'same'), input: 9 },
    ]);
  });
  it('keeps every entry that has no key, another key, or an earlier time', () => {
    const entries = [entry(5, 1), entry(5, 1), entry(5, 1, 'a'), entry(5, 1, 'b'), entry(4, 1, 'b')];
    expect(readingOf(entries)).toEqual(entries);
  });
  it.each<[string, TokenEntry[]]>([
    ['later copies', [entry(1, 1, 'same'), entry(70, 4, 'same', 'claude-test-2'), entry(90, 2, 'same')]],
    ['earlier copies', [entry(90, 1, 'same'), entry(70, 4, 'same', 'claude-test-2'), entry(1, 2, 'same')]],
    ['mixed copies', [entry(45, 1, 'same'), entry(80, 7, 'same'), entry(10, 2, 'same'), entry(5, 1), entry(5, 1)]],
  ])('counts the same as the log itself, with %s', (_name, entries) => {
    expect(readingOf(entries).length).toBeLessThanOrEqual(entries.length);
    for (const owners of [undefined, 'personal', 'side']) {
      expect(countedWith(readingOf(entries), owners)).toEqual(countedWith(entries, owners));
    }
  });
});

describe('a request two accounts hold', () => {
  const entry = (output: number, key?: string) => ({
    key,
    at: Date.parse('2026-11-10T14:05:00.000Z'),
    session: 'a',
    model: 'claude-test-1',
    input: 1,
    cacheRead: 2,
    cacheWrite: 3,
    output,
  });

  function ledgerOf(...copies: [account: string, createdAt: number | undefined, output: number, key?: string][]) {
    const ledger = createTokenLedger();
    for (const [account, createdAt, output, key = 'same'] of copies) {
      ledger.source = { account, createdAt };
      addTokenEntry(ledger, entry(output, key));
    }
    return ledger;
  }

  it('is counted once, with the largest numbers, for the account whose file is older', () => {
    const ledger = ledgerOf(['personal', 300, 4], ['work', 200, 9], ['side', 250, 1]);
    expect(hoursOf(ledger, 'claude')).toMatchObject([{ account: 'work', output: 9, sessions: 1 }]);
  });
  it('stays with the first account in favo order when the file system cannot say which is older', () => {
    const ledger = ledgerOf(['personal', undefined, 4], ['work', 200, 9]);
    expect(hoursOf(ledger, 'claude')).toMatchObject([{ account: 'personal', output: 9 }]);
  });
  it('goes to the account an older record gave it, whichever file is older', () => {
    const ledger = createTokenLedger('', { same: 'personal' });
    for (const source of [
      { account: 'work', createdAt: 200 },
      { account: 'side', createdAt: 100 },
    ]) {
      ledger.source = source;
      addTokenEntry(ledger, entry(9, 'same'));
      addTokenEntry(ledger, entry(3, 'other'));
    }
    expect(hoursOf(ledger, 'claude')).toMatchObject([
      { account: 'personal', output: 9 },
      { account: 'side', output: 3 },
    ]);
  });
  it('stays with the account favo wrote down, whichever file is older or still there', () => {
    const ledger = createTokenLedger();
    rememberTokenRow(ledger, countedAs('personal'), TokenUsageVersion);
    ledger.source = { account: 'work', createdAt: 200 };
    addTokenEntry(ledger, entry(9, 'same'));
    addTokenEntry(ledger, entry(3, 'other'));
    expect(hoursOf(ledger, 'claude')).toMatchObject([
      { account: 'personal', output: 9 },
      { account: 'work', output: 3 },
    ]);
  });
});
