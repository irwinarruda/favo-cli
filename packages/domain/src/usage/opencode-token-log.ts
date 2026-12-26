import { isPersonalAccount } from '#domain/accounts/account';
import {
  addToTokenReading,
  processedTokensOf,
  type TokenReading,
  type TokenTable,
  tokenCountOf,
} from '#domain/usage/token-usage';

const DataFolder = 'opencode';
const Numbers = [
  "json_extract(data, '$.tokens.input') as input",
  "json_extract(data, '$.tokens.output') as output",
  "json_extract(data, '$.tokens.reasoning') as reasoning",
  "json_extract(data, '$.tokens.cache.read') as cacheRead",
  "json_extract(data, '$.tokens.cache.write') as cacheWrite",
].join(', ');

export const OpencodeTokenFiles = { suffixes: ['opencode.db'] };
export const OpencodeTokenTables: TokenTable[] = [
  {
    name: 'message',
    query: `select id, session_id as session, time_created as at, json_extract(data, '$.modelID') as model, ${Numbers} from message where json_valid(data) and json_extract(data, '$.role') = 'assistant' and ${notCopiedFrom('session', 'message')}`,
  },
  {
    name: 'session_message',
    query: `select id, session_id as session, time_created as at, json_extract(data, '$.model.id') as model, ${Numbers} from session_message where type in ('assistant', 'compaction') and json_valid(data) and ${notCopiedFrom('session_v2', 'session_message')}`,
  },
];

type OpencodeRow = {
  id?: unknown;
  session?: unknown;
  at?: unknown;
  model?: unknown;
  input?: unknown;
  output?: unknown;
  reasoning?: unknown;
  cacheRead?: unknown;
  cacheWrite?: unknown;
};

function notCopiedFrom(sessions: string, messages: string) {
  return `time_created >= coalesce((select time_created from ${sessions} where ${sessions}.id = ${messages}.session_id), 0)`;
}

export function opencodeTokenFolderOf(account: string, seatPath: string) {
  return isPersonalAccount(account) ? seatPath : `${seatPath}/${DataFolder}`;
}

export function readOpencodeTokenRow(reading: TokenReading, row: unknown) {
  if (typeof row !== 'object' || row === null) return;
  const record: OpencodeRow = row;
  const at = typeof record.at === 'number' ? new Date(record.at).getTime() : Number.NaN;
  const model = typeof record.model === 'string' ? record.model : '';
  if (!Number.isFinite(at) || model.length === 0) return;
  const input = tokenCountOf(record.input);
  const cacheRead = tokenCountOf(record.cacheRead);
  const cacheWrite = tokenCountOf(record.cacheWrite);
  const spoken = tokenCountOf(record.output);
  const reasoning = tokenCountOf(record.reasoning);
  if (
    input === undefined ||
    cacheRead === undefined ||
    cacheWrite === undefined ||
    spoken === undefined ||
    reasoning === undefined
  ) {
    reading.skipped += 1;
    return;
  }
  const counts = { input, cacheRead, cacheWrite, output: spoken + reasoning };
  if (processedTokensOf(counts) === 0) return;
  const key = typeof record.id === 'string' ? record.id : undefined;
  const session = typeof record.session === 'string' ? record.session : '';
  addToTokenReading(reading, { key, at, session, model, ...counts });
}
