import { z } from 'zod';
import { ProviderId } from '#domain/providers/provider';

const HourMs = 3_600_000;
const Count = z.number().int().min(0);

export const TokenUsageVersion = 4;
const FirstVersionCountingSharedLogsOnce = 2;
const BeforeAnyLog = 0;
export const MaximumTokenCount = 1_000_000_000_000;
export const TokenUsageFreshForMs = 24 * HourMs;
export const TokenProviders: ProviderId[] = [
  ProviderId.claude,
  ProviderId.codex,
  ProviderId.antigravity,
  ProviderId.opencode,
];

export const TokenUsageRow = z.strictObject({
  hour: z.iso.datetime(),
  account: z.string(),
  provider: z.enum(ProviderId),
  model: z.string(),
  input: Count,
  cacheRead: Count,
  cacheWrite: Count,
  output: Count,
  sessions: Count,
  session: z.string().optional(),
});
export type TokenUsageRow = z.infer<typeof TokenUsageRow>;

export const MachineTokenUsage = z.strictObject({
  readAt: z.iso.datetime().optional(),
  rows: z.array(TokenUsageRow),
  skippedRecords: Count,
});
export type MachineTokenUsage = z.infer<typeof MachineTokenUsage>;

export const CountedTokenRow = TokenUsageRow.extend({ requests: z.string().optional() });
export type CountedTokenRow = z.infer<typeof CountedTokenRow>;

export const TokenOwners = z.partialRecord(z.enum(ProviderId), z.record(z.string(), z.string()));
export type TokenOwners = z.infer<typeof TokenOwners>;

export type TokenCounts = Pick<TokenUsageRow, 'input' | 'cacheRead' | 'cacheWrite' | 'output'>;

export type TokenEntry = TokenCounts & {
  key?: string;
  at: number;
  session: string;
  model: string;
};

export type TokenReading = { entries: TokenEntry[]; skipped: number };

export type TokenSource = { account: string; createdAt?: number };

export type TokenTable = { name: string; query: string };

export type TokenSeat = Pick<TokenUsageRow, 'account' | 'provider'>;

type TokenRequest = Omit<TokenEntry, 'key'> & TokenSource & { isCounted?: boolean; isOutdated?: boolean };

export type TokenLedger = {
  entries: Map<string, TokenRequest>;
  nameless: Map<string, number>;
  owners: Map<string, string>;
  skipped: number;
  source: TokenSource;
};

export function createTokenLedger(account = '', owners: Record<string, string> = {}): TokenLedger {
  return {
    entries: new Map(),
    nameless: new Map(),
    owners: new Map(Object.entries(owners)),
    skipped: 0,
    source: { account },
  };
}

export function rememberTokenRow({ entries }: TokenLedger, row: CountedTokenRow, version: number) {
  const { account, model, session = '' } = row;
  const isOutdated = version !== TokenUsageVersion;
  for (const request of row.requests?.split(' ') ?? []) {
    const [id = '', ...counts] = request.split(':');
    const [input = 0, cacheRead = 0, cacheWrite = 0, output = 0] = counts.map(Number);
    const at = Date.parse(row.hour) + (row.sessions > 0 ? 0 : HourMs - 1);
    const numbers = { input, cacheRead, cacheWrite, output };
    entries.set(id, { at, session, model, account, isCounted: true, isOutdated, ...numbers });
  }
}

export function createTokenReading(): TokenReading {
  return { entries: [], skipped: 0 };
}

export function addToTokenReading({ entries }: TokenReading, entry: TokenEntry) {
  const last = entries.at(-1);
  if (last === undefined || last.key === undefined || last.key !== entry.key || entry.at < last.at) {
    entries.push(entry);
    return;
  }
  last.input = Math.max(last.input, entry.input);
  last.cacheRead = Math.max(last.cacheRead, entry.cacheRead);
  last.cacheWrite = Math.max(last.cacheWrite, entry.cacheWrite);
  last.output = Math.max(last.output, entry.output);
}

function isCreatedBefore(left: TokenSource, right: TokenSource) {
  return left.createdAt !== undefined && right.createdAt !== undefined && left.createdAt < right.createdAt;
}

export function addTokenEntry(ledger: TokenLedger, entry: TokenEntry) {
  const { entries, source } = ledger;
  const id = tokenIdOf(entry.key ?? namelessKeyOf(ledger, entry));
  const held = entries.get(id);
  if (!held) {
    const { at, session, model } = entry;
    entries.set(id, { at, session, model, ...sourceOf(ledger, entry), ...countsOf(entry) });
    return;
  }
  if (held.isOutdated) {
    Object.assign(held, { isOutdated: false, ...countsOf(entry) });
    return;
  }
  held.input = Math.max(held.input, entry.input);
  held.cacheRead = Math.max(held.cacheRead, entry.cacheRead);
  held.cacheWrite = Math.max(held.cacheWrite, entry.cacheWrite);
  held.output = Math.max(held.output, entry.output);
  if (held.isCounted) return;
  if (isCreatedBefore(source, held)) Object.assign(held, source);
  if (entry.at < held.at) Object.assign(held, { at: entry.at, session: entry.session, model: entry.model });
}

function sourceOf({ owners, source }: TokenLedger, { key = '' }: TokenEntry): TokenSource {
  const owner = owners.get(key);
  return owner === undefined ? source : { account: owner, createdAt: BeforeAnyLog };
}

export function tokenIdOf(key: string) {
  let left = 0xdeadbeef;
  let right = 0x41c6ce57;
  for (let index = 0; index < key.length; index += 1) {
    const code = key.charCodeAt(index);
    left = Math.imul(left ^ code, 2654435761);
    right = Math.imul(right ^ code, 1597334677);
  }
  left = Math.imul(left ^ (left >>> 16), 2246822507) ^ Math.imul(right ^ (right >>> 13), 3266489909);
  right = Math.imul(right ^ (right >>> 16), 2246822507) ^ Math.imul(left ^ (left >>> 13), 3266489909);
  return (4294967296 * (2097151 & right) + (left >>> 0)).toString(36);
}

function namelessKeyOf({ nameless, source }: TokenLedger, entry: TokenEntry) {
  const { at, session, model } = entry;
  const key = JSON.stringify([source.account, session, at, model, countsOf(entry)]);
  const seen = nameless.get(key) ?? 0;
  nameless.set(key, seen + 1);
  return `${key}#${seen}`;
}

function countsOf({ input, cacheRead, cacheWrite, output }: TokenCounts): TokenCounts {
  return { input, cacheRead, cacheWrite, output };
}

export function tokenCountOf(value: unknown) {
  if (typeof value !== 'number' || !(value > 0)) return 0;
  return value <= MaximumTokenCount ? Math.floor(value) : undefined;
}

export function timeOf(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

export function hourOf(at: number) {
  return new Date(Math.floor(at / HourMs) * HourMs).toISOString();
}

export function processedTokensOf({ input, cacheRead, cacheWrite, output }: TokenCounts) {
  return input + cacheRead + cacheWrite + output;
}

export function tokenRowsOf({ entries }: TokenLedger, provider: ProviderId): CountedTokenRow[] {
  const rows = new Map<string, CountedTokenRow & { ids: string[] }>();
  const starts = new Map<string, { at: number; row: CountedTokenRow }>();
  for (const [id, { at, account, model, session, ...rest }] of entries) {
    const hour = hourOf(at);
    const key = `${hour}\n${account}\n${model}\n${session}`;
    const { input, cacheRead, cacheWrite, output } = rest;
    const row = rows.get(key) ?? {
      ...{ hour, account, provider, model, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, sessions: 0 },
      session: session || undefined,
      ids: [],
    };
    row.input += input;
    row.cacheRead += cacheRead;
    row.cacheWrite += cacheWrite;
    row.output += output;
    row.ids.push([id, input, cacheRead, cacheWrite, output].join(':'));
    rows.set(key, row);
    if (session && at < (starts.get(session)?.at ?? Number.POSITIVE_INFINITY)) starts.set(session, { at, row });
  }
  for (const { row } of starts.values()) row.sessions = 1;
  return [...rows.values()].map(({ ids, ...row }) => ({ ...row, requests: ids.join(' ') }));
}

export function startSessionsOnce<Row extends TokenUsageRow>(rows: Row[]) {
  const starts = new Map<string, Row>();
  for (const row of rows) {
    if (row.session === undefined) continue;
    const key = `${row.provider}\n${row.session}`;
    const start = starts.get(key);
    const isEarlier = !start || row.hour < start.hour;
    if (isEarlier || (row.hour === start.hour && row.sessions > start.sessions)) starts.set(key, row);
  }
  const first = new Set(starts.values());
  return rows.map((row) => (row.session === undefined ? row : { ...row, sessions: first.has(row) ? 1 : 0 }));
}

export function workKeyOf(row: TokenUsageRow) {
  const { hour, provider, model, session } = row;
  const identity = session ?? Object.values(countsOf(row)).join(':');
  return `${hour}\n${provider}\n${model}\n${session === undefined ? '=' : '#'}${identity}`;
}

export function hourlyRowsOf(rows: TokenUsageRow[]) {
  const hours = new Map<string, TokenUsageRow>();
  for (const { session: _session, ...row } of rows) {
    const held = hours.get(rowKeyOf(row));
    hours.set(rowKeyOf(row), held ? combined(held, row, 1) : row);
  }
  return sortTokenRows([...hours.values()]);
}

export function olderRowsOf(input: { stored: CountedTokenRow[]; version: number; fresh: TokenUsageRow[] }) {
  const { stored, version, fresh } = input;
  const older = stored.filter(({ requests }) => requests === undefined);
  if (version >= FirstVersionCountingSharedLogsOnce) return older;
  return older.filter((row) => !fresh.some((each) => seatOf(each) === seatOf(row) && each.hour <= row.hour));
}

export function countedRowsOf(stored: CountedTokenRow[]) {
  const named = stored.flatMap(({ requests, ...row }) => (requests === undefined ? [] : [row]));
  const hourly = hourlyRowsOf(named);
  const found = new Map(hourly.map((row) => [rowKeyOf(row), row]));
  const counted = new Set(hourly.map(workKeyOf));
  const unexplained: TokenUsageRow[] = [];
  for (const row of stored) {
    if (row.requests !== undefined || counted.has(workKeyOf(row))) continue;
    counted.add(workKeyOf(row));
    const read = found.get(rowKeyOf(row));
    const rest = read ? combined(row, read, -1) : row;
    if (processedTokensOf(rest) > 0) unexplained.push(rest);
  }
  return sortTokenRows([...unexplained, ...named]);
}

function combined(left: TokenUsageRow, right: TokenUsageRow, sign: 1 | -1): TokenUsageRow {
  return {
    ...left,
    input: Math.max(0, left.input + sign * right.input),
    cacheRead: Math.max(0, left.cacheRead + sign * right.cacheRead),
    cacheWrite: Math.max(0, left.cacheWrite + sign * right.cacheWrite),
    output: Math.max(0, left.output + sign * right.output),
    sessions: Math.max(0, left.sessions + sign * right.sessions),
  };
}

function seatOf({ account, provider }: TokenSeat) {
  return `${account}\n${provider}`;
}

function rowKeyOf({ hour, account, provider, model }: TokenUsageRow) {
  return `${hour}\n${account}\n${provider}\n${model}`;
}

export function sortTokenRows<Row extends TokenUsageRow>(rows: Row[]) {
  return rows.toSorted((left, right) => {
    const order = rowKeyOf(left).localeCompare(rowKeyOf(right));
    return order || (left.session ?? '').localeCompare(right.session ?? '');
  });
}
