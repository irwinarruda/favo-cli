import { afterAll, describe, expect, it } from 'bun:test';
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccount } from '@favo/contracts/rpc/accounts/create-account';
import { renameAccount } from '@favo/contracts/rpc/accounts/rename-account';
import { addMachine } from '@favo/contracts/rpc/machines/add-machine';
import { keepTokenUsage } from '@favo/contracts/rpc/usage/keep-token-usage';
import { readKeptTokenUsage } from '@favo/contracts/rpc/usage/read-kept-token-usage';
import { readTokenUsage } from '@favo/contracts/rpc/usage/read-token-usage';
import { DomainErrorCode } from '@favo/domain/shared/domain-error';
import { TokenUsageVersion } from '@favo/domain/usage/token-usage';
import { createTestServer, Home } from '#test/support/test-server';
import { DiskTokenLogs } from '@/modules/usage/gateways/disk.token-logs';
import { RpcRouter } from '@/shared/rpc/rpc-router';

const ClaudeLogs = `${Home}/.claude/projects/-home-bee-hive`;
const WorkLogs = `${Home}/.favo/accounts/work/claude/projects/-home-bee-hive`;
const CodexLogs = `${Home}/.codex/sessions/2026/10/30`;
const WorkCodexLogs = `${Home}/.favo/accounts/work/codex/sessions/2026/10/30`;
const Rollout = 'rollout-2026-10-30T16-00-00-c.jsonl';
const OpencodeDatabase = `${Home}/.local/share/opencode/opencode.db`;
const WorkOpencodeDatabase = `${Home}/.favo/accounts/work/opencode/opencode/opencode.db`;
const AntigravityTranscript = `${Home}/.gemini/antigravity-cli/brain/conv-1/.system_generated/logs/transcript.jsonl`;
const WorkAntigravityTranscript = `${Home}/.favo/accounts/work/antigravity/.gemini/antigravity-cli/brain/conv-2/.system_generated/logs/transcript.jsonl`;

function claudeLine(id: string, output: number, overrides: Record<string, unknown> = {}) {
  return {
    type: 'assistant',
    timestamp: '2026-10-30T14:05:00.000Z',
    requestId: `req_${id}`,
    sessionId: 'session-a',
    message: {
      id: `msg_${id}`,
      model: 'claude-test-1',
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 100,
        output_tokens: output,
      },
    },
    ...overrides,
  };
}

function codexRollout(output: number) {
  const usage = { input_tokens: 1000, cached_input_tokens: 800, output_tokens: output, total_tokens: 1000 + output };
  return [
    { timestamp: '2026-10-30T16:00:00.000Z', type: 'session_meta', payload: { id: 'session-c' } },
    { timestamp: '2026-10-30T16:00:01.000Z', type: 'turn_context', payload: { model: 'gpt-test-1' } },
    {
      timestamp: '2026-10-30T16:00:09.000Z',
      type: 'event_msg',
      payload: { type: 'token_count', info: { last_token_usage: usage, total_token_usage: usage } },
    },
  ];
}

function opencodeRow(id: string, output: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `msg_${id}`,
    session: 'session-o',
    at: Date.parse('2026-10-30T18:05:00.000Z'),
    model: 'glm-test-1',
    input: 10,
    output,
    reasoning: 5,
    cacheRead: 1000,
    cacheWrite: 0,
    ...overrides,
  };
}

function serverWithLogs() {
  const server = createTestServer();
  server.tokenLogs.write(`${ClaudeLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
  server.tokenLogs.write(`${CodexLogs}/rollout-2026-10-30T16-00-00-c.jsonl`, codexRollout(70));
  return server;
}

describe('reading tokens', () => {
  it('counts the logs of every Claude Code and Codex seat, by hour', async () => {
    const { client } = serverWithLogs();
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.readAt).toBe('2026-10-31T12:00:00.000Z');
    expect(usage.skippedRecords).toBe(0);
    expect(usage.rows).toEqual([
      {
        hour: '2026-10-30T14:00:00.000Z',
        account: 'personal',
        provider: 'claude',
        model: 'claude-test-1',
        input: 20,
        cacheRead: 2000,
        cacheWrite: 200,
        output: 100,
        sessions: 1,
      },
      {
        hour: '2026-10-30T16:00:00.000Z',
        account: 'personal',
        provider: 'codex',
        model: 'gpt-test-1',
        input: 200,
        cacheRead: 800,
        cacheWrite: 0,
        output: 70,
        sessions: 1,
      },
    ]);
  });
  it('names a cell by its folder, which survives a rename', async () => {
    const { client, tokenLogs } = serverWithLogs();
    await client.call(createAccount, { name: 'work' });
    await client.call(renameAccount, { name: 'work', newName: 'side' });
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('three', 5)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.map(({ account }) => account).toSorted()).toEqual(['personal', 'personal', 'work']);
  });
  it('counts a message copied into the file of a resumed session once', async () => {
    const { client, tokenLogs } = serverWithLogs();
    tokenLogs.write(`${ClaudeLogs}/resumed.jsonl`, [claudeLine('one', 40, { sessionId: 'session-b' })]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows[0]).toMatchObject({ output: 100, sessions: 1 });
  });
  it('reads a rollout once when its compressed copy is still beside it', async () => {
    const { client, tokenLogs } = serverWithLogs();
    tokenLogs.write(`${CodexLogs}/rollout-2026-10-30T16-00-00-c.jsonl.zst`, codexRollout(70));
    tokenLogs.write(`${CodexLogs}/rollout-2026-10-29T09-00-00-d.jsonl.zst`, codexRollout(30));
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.find(({ provider }) => provider === 'codex')?.output).toBe(100);
    expect(tokenLogs.reads.filter((path) => path.endsWith('-c.jsonl.zst'))).toEqual([]);
  });
  it('never reads the text of a message, only the lines that carry numbers', async () => {
    const { client, tokenLogs } = serverWithLogs();
    tokenLogs.write(`${ClaudeLogs}/chat.jsonl`, [{ type: 'user', message: { content: 'a secret' } }]);
    const { rows, skippedRecords } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toHaveLength(2);
    expect(skippedRecords).toBe(0);
  });
  it('says how many records it could not read, and keeps the rest', async () => {
    const { client, tokenLogs } = serverWithLogs();
    tokenLogs.write(`${ClaudeLogs}/broken.jsonl`, ['{"message":{"usage":']);
    tokenLogs.unreadable.push(`${CodexLogs}/rollout-2026-10-30T16-00-00-c.jsonl`);
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.skippedRecords).toBe(2);
    expect(usage.rows).toHaveLength(1);
  });
});

describe('reading the tokens of OpenCode', () => {
  it('counts its database, a message once whichever of its two tables holds it', async () => {
    const { client, tokenLogs } = createTestServer();
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('one', 40), opencodeRow('two', 60)]);
    tokenLogs.writeTable(OpencodeDatabase, 'session_message', [opencodeRow('two', 60), opencodeRow('three', 20)]);
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.skippedRecords).toBe(0);
    expect(usage.rows).toEqual([
      {
        hour: '2026-10-30T18:00:00.000Z',
        account: 'personal',
        provider: 'opencode',
        model: 'glm-test-1',
        input: 30,
        cacheRead: 3000,
        cacheWrite: 0,
        output: 135,
        sessions: 1,
      },
    ]);
  });
  it('finds the database of a cell one folder down, and only there', async () => {
    const { client, tokenLogs } = createTestServer();
    await client.call(createAccount, { name: 'work' });
    tokenLogs.writeTable(WorkOpencodeDatabase, 'message', [opencodeRow('one', 40)]);
    tokenLogs.writeTable(`${Home}/.local/share/opencode/storage/backup/opencode.db`, 'message', [
      opencodeRow('old', 9),
    ]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toMatchObject([{ account: 'work', provider: 'opencode', output: 45 }]);
    expect(tokenLogs.reads).toEqual([WorkOpencodeDatabase]);
  });
  it('keeps what it counted when a session is deleted from the database', async () => {
    const { client, tokenLogs } = createTestServer();
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('one', 40), opencodeRow('two', 60)]);
    await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('two', 60)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toMatchObject([{ output: 110 }]);
  });
  it('says so when the database could not be read, and keeps the other providers', async () => {
    const { client, tokenLogs } = serverWithLogs();
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('one', 40)]);
    tokenLogs.unreadable.push(OpencodeDatabase);
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.skippedRecords).toBe(1);
    expect(usage.rows.map(({ provider }) => provider)).toEqual(['claude', 'codex']);
  });
});

describe('reading the tokens of Antigravity', () => {
  function agyStep(stepIndex: number, output: number, overrides: Record<string, unknown> = {}) {
    return {
      step_index: stepIndex,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-10-30T19:05:00Z',
      model: 'gemini-4-neon-xhigh',
      input_tokens: 100,
      cache_read_tokens: 2000,
      output_tokens: output,
      ...overrides,
    };
  }

  it('counts personal and cell transcripts, ignoring transcript_full.jsonl and non-planner steps', async () => {
    const { client, tokenLogs } = createTestServer();
    await client.call(createAccount, { name: 'work' });
    tokenLogs.write(AntigravityTranscript, [
      { step_index: 0, type: 'USER_INPUT', content: 'secret' },
      agyStep(1, 40),
      agyStep(3, 60),
    ]);
    tokenLogs.write(`${Home}/.gemini/antigravity-cli/brain/conv-1/.system_generated/logs/transcript_full.jsonl`, [
      agyStep(1, 40),
    ]);
    tokenLogs.write(WorkAntigravityTranscript, [agyStep(1, 25)]);
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.skippedRecords).toBe(0);
    expect(usage.rows).toEqual([
      {
        hour: '2026-10-30T19:00:00.000Z',
        account: 'personal',
        provider: 'antigravity',
        model: 'gemini-4-neon-xhigh',
        input: 200,
        cacheRead: 4000,
        cacheWrite: 0,
        output: 100,
        sessions: 1,
      },
      {
        hour: '2026-10-30T19:00:00.000Z',
        account: 'work',
        provider: 'antigravity',
        model: 'gemini-4-neon-xhigh',
        input: 100,
        cacheRead: 2000,
        cacheWrite: 0,
        output: 25,
        sessions: 1,
      },
    ]);
  });
  it('counts a copied conversation transcript once across accounts', async () => {
    const { client, tokenLogs } = createTestServer();
    await client.call(createAccount, { name: 'work' });
    const copy = `${Home}/.favo/accounts/work/antigravity/.gemini/antigravity-cli/brain/conv-1/.system_generated/logs/transcript.jsonl`;
    tokenLogs.write(AntigravityTranscript, [agyStep(1, 40)], 100);
    tokenLogs.write(copy, [agyStep(1, 40)], 200);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toMatchObject([{ account: 'personal', provider: 'antigravity', output: 40, sessions: 1 }]);
  });
});

describe('a log two accounts can reach', () => {
  async function serverWithWork() {
    const server = serverWithLogs();
    await server.client.call(createAccount, { name: 'work' });
    return server;
  }

  async function rowsOfOneSeat() {
    const { rows } = await serverWithLogs().client.call(readTokenUsage, { isFresh: true });
    return rows;
  }

  it('counts a linked session once, for the account that holds the real file', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.link(`${WorkLogs}/one.jsonl`, `${ClaudeLogs}/one.jsonl`);
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage).toMatchObject({ rows: await rowsOfOneSeat(), skippedRecords: 0 });
    expect(tokenLogs.reads).toHaveLength(2);
  });
  it('skips a linked folder of another account with everything under it', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.link(`${Home}/.favo/accounts/work/claude/projects/linked`, `${Home}/.claude/projects`);
    tokenLogs.link(WorkCodexLogs, CodexLogs);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toEqual(await rowsOfOneSeat());
  });
  it('reads a log outside every account once when two accounts link it', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.write('/mnt/backup/old.jsonl', [claudeLine('old', 9)]);
    tokenLogs.link(`${ClaudeLogs}/old.jsonl`, '/mnt/backup/old.jsonl');
    tokenLogs.link(`${WorkLogs}/old.jsonl`, '/mnt/backup/old.jsonl');
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.filter(({ provider }) => provider === 'claude')).toMatchObject([{ account: 'personal', output: 109 }]);
    expect(tokenLogs.reads.filter((path) => path.endsWith('old.jsonl'))).toHaveLength(1);
  });
  it('reads an account whose whole log folder is a link', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.link(`${Home}/.favo/accounts/work/claude/projects`, '/mnt/disk/projects');
    tokenLogs.write('/mnt/disk/projects/-home-bee-hive/own.jsonl', [claudeLine('own', 5, { sessionId: 'session-w' })]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.find(({ account }) => account === 'work')).toMatchObject({ output: 5, sessions: 1 });
  });
  it('skips a link that leads nowhere, without calling it a record it could not read', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.link(`${WorkLogs}/gone.jsonl`, '/mnt/backup/gone.jsonl');
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage).toMatchObject({ rows: await rowsOfOneSeat(), skippedRecords: 0 });
  });
  it('counts a request copied into another account once, tokens and sessions', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toEqual(await rowsOfOneSeat());
  });
  it('gives a copied request to the account whose file is older', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)], 300);
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)], 200);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.filter(({ provider }) => provider === 'claude')).toMatchObject([{ account: 'work', output: 100 }]);
  });
  it('keeps the largest numbers when one copy is partial', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('two', 75)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.filter(({ provider }) => provider === 'claude')).toMatchObject([{ account: 'personal', output: 115 }]);
  });
  it('counts a request that carries no id in each account, since nothing can compare it', async () => {
    const { client, tokenLogs } = await serverWithWork();
    const nameless = claudeLine('one', 8, {
      requestId: undefined,
      message: { ...claudeLine('one', 8).message, id: undefined },
    });
    tokenLogs.write(`${ClaudeLogs}/nameless.jsonl`, [nameless]);
    tokenLogs.write(`${WorkLogs}/nameless.jsonl`, [nameless]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.filter(({ provider }) => provider === 'claude')).toMatchObject([
      { account: 'personal', output: 108 },
      { account: 'work', output: 8 },
    ]);
  });
  it('counts a Codex rollout that sits in two accounts once', async () => {
    const { client, tokenLogs } = await serverWithWork();
    tokenLogs.write(`${WorkCodexLogs}/${Rollout}.zst`, codexRollout(70));
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows).toEqual(await rowsOfOneSeat());
  });
  it('forgets what an older favo counted twice, and only for the account that was wrong', async () => {
    const { client, tokenLogs, fileSystem, paths } = await serverWithWork();
    tokenLogs.link(`${WorkLogs}/one.jsonl`, `${ClaudeLogs}/one.jsonl`);
    const own = { timestamp: '2026-10-30T18:05:00.000Z', sessionId: 'session-w' };
    tokenLogs.write(`${WorkLogs}/own.jsonl`, [claudeLine('own', 5, own)]);
    const [claude, codex] = await rowsOfOneSeat();
    const august = '2026-08-05T10:00:00.000Z';
    const record = {
      version: 1,
      readAt: '2026-10-30T00:00:00.000Z',
      skippedRecords: 0,
      rows: [
        { ...claude!, hour: august, output: 7 },
        claude,
        codex,
        { ...claude!, account: 'work', hour: august, output: 7 },
        { ...claude!, account: 'work' },
        { ...claude!, account: 'work', hour: '2026-10-30T18:00:00.000Z', output: 5 },
      ],
    };
    await fileSystem.replaceText(paths.tokenUsageFile, JSON.stringify(record));
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.map(({ account, hour, output }) => [account, hour.slice(5, 13), output])).toEqual([
      ['personal', '08-05T10', 7],
      ['personal', '10-30T14', 100],
      ['personal', '10-30T16', 70],
      ['work', '10-30T18', 5],
    ]);
  });
  it('keeps every stored hour of a machine with no shared log when the reader changes', async () => {
    const { client, tokenLogs, fileSystem, paths } = await serverWithWork();
    tokenLogs.write(`${WorkLogs}/own.jsonl`, [claudeLine('own', 5, { sessionId: 'session-w' })]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    const gone = { ...rows.find(({ account }) => account === 'work')!, hour: '2026-08-05T10:00:00.000Z' };
    const record = { version: 1, readAt: '2026-10-30T00:00:00.000Z', skippedRecords: 0, rows: [...rows, gone] };
    await fileSystem.replaceText(paths.tokenUsageFile, JSON.stringify(record));
    const after = await client.call(readTokenUsage, { isFresh: true });
    expect(after.rows).toHaveLength(rows.length + 1);
    expect(after.rows).toEqual(expect.arrayContaining([...rows, gone]));
  });
});

describe('a thread that changes place between two counts', () => {
  const Later = '2026-10-30T18:05:00.000Z';
  const Thread = [claudeLine('one', 40), claudeLine('two', 60, { timestamp: Later })];

  async function serverWithWork() {
    const server = createTestServer();
    await server.client.call(createAccount, { name: 'work' });
    async function total() {
      const { rows } = await server.client.call(readTokenUsage, { isFresh: true });
      return rows.reduce((sum, row) => [sum[0]! + row.output, sum[1]! + row.sessions], [0, 0]);
    }
    return { ...server, total };
  }

  it.each([
    ['from personal to a cell', ClaudeLogs, WorkLogs],
    ['from a cell to personal', WorkLogs, ClaudeLogs],
  ])('is counted once when its log moves %s', async (_name, from, to) => {
    const { tokenLogs, total } = await serverWithWork();
    tokenLogs.write(`${from}/one.jsonl`, Thread, 100);
    expect(await total()).toEqual([100, 1]);
    tokenLogs.remove(`${from}/one.jsonl`);
    tokenLogs.write(`${to}/one.jsonl`, [...Thread, claudeLine('three', 5, { timestamp: Later })], 200);
    expect(await total()).toEqual([105, 1]);
    expect(await total()).toEqual([105, 1]);
  });
  it('gives each account its own requests when a thread fails over with a copy of its history', async () => {
    const { client, tokenLogs, total } = await serverWithWork();
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, Thread, 100);
    await total();
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [...Thread, claudeLine('three', 5, { timestamp: Later })], 200);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.map(({ account, output, sessions }) => [account, output, sessions])).toEqual([
      ['personal', 40, 1],
      ['personal', 60, 0],
      ['work', 5, 0],
    ]);
  });
  it('is counted once when the logs of a cell join a folder that the cell then links', async () => {
    const { tokenLogs, total } = await serverWithWork();
    tokenLogs.write(`${WorkLogs}/one.jsonl`, Thread);
    expect(await total()).toEqual([100, 1]);
    tokenLogs.remove(`${WorkLogs}/one.jsonl`);
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, Thread);
    tokenLogs.link(`${Home}/.favo/accounts/work/claude/projects`, `${Home}/.claude/projects`);
    expect(await total()).toEqual([100, 1]);
  });
  it('is counted once when an account that comes first links the same shared folder', async () => {
    const { client, tokenLogs, total } = await serverWithWork();
    tokenLogs.write('/mnt/shared/one.jsonl', Thread);
    tokenLogs.link(WorkLogs, '/mnt/shared');
    expect(await total()).toEqual([100, 1]);
    await client.call(createAccount, { name: 'alt' });
    tokenLogs.link(WorkLogs.replace('/work/', '/alt/'), '/mnt/shared');
    expect(await total()).toEqual([100, 1]);
    tokenLogs.link(ClaudeLogs, '/mnt/shared');
    expect(await total()).toEqual([100, 1]);
  });
  it.each([
    ['the copy looks older', 300, 200],
    ['both files say the same', 100, 100],
    ['neither file says', undefined, undefined],
  ])('is counted once when a copy shows up and %s', async (_name, original, copy) => {
    const { tokenLogs, total } = await serverWithWork();
    tokenLogs.write(`${WorkLogs}/one.jsonl`, Thread, original);
    expect(await total()).toEqual([100, 1]);
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, Thread, copy);
    expect(await total()).toEqual([100, 1]);
  });
  it('is counted once when the log of a fork outlives the one it copied, with a new time on its last line', async () => {
    const { tokenLogs, total } = await serverWithWork();
    const fork = { sessionId: 'session-fork', forkedFrom: { sessionId: 'session-a', messageUuid: 'u' } };
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, Thread);
    tokenLogs.write(`${ClaudeLogs}/0-fork.jsonl`, [
      claudeLine('one', 40, fork),
      claudeLine('two', 60, { ...fork, timestamp: '2026-10-30T20:05:00.000Z' }),
    ]);
    expect(await total()).toEqual([100, 1]);
    tokenLogs.remove(`${ClaudeLogs}/one.jsonl`);
    expect(await total()).toEqual([100, 1]);
  });
  it('is one session, whichever of its logs is gone or could not be read', async () => {
    const { tokenLogs, total } = await serverWithWork();
    const main = `${ClaudeLogs}/one.jsonl`;
    tokenLogs.write(main, [claudeLine('one', 40)]);
    tokenLogs.write(`${ClaudeLogs}/one/subagents/agent-a.jsonl`, [claudeLine('two', 60, { timestamp: Later })]);
    tokenLogs.unreadable.push(main);
    expect(await total()).toEqual([60, 1]);
    tokenLogs.unreadable.splice(0);
    expect(await total()).toEqual([100, 1]);
    tokenLogs.remove(main);
    expect(await total()).toEqual([100, 1]);
  });
  it('is counted once in Codex, OpenCode and Antigravity too', async () => {
    const { tokenLogs, total } = await serverWithWork();
    const step = {
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      created_at: Later,
      model: 'gemini-test-1',
      output_tokens: 20,
    };
    tokenLogs.write(`${CodexLogs}/${Rollout}`, codexRollout(70));
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('one', 40)]);
    tokenLogs.write(AntigravityTranscript, [step]);
    const before = await total();
    expect(before).toEqual([135, 3]);
    for (const path of [`${CodexLogs}/${Rollout}`, OpencodeDatabase, AntigravityTranscript]) tokenLogs.remove(path);
    tokenLogs.write(`${WorkCodexLogs}/${Rollout}.zst`, codexRollout(70));
    tokenLogs.writeTable(WorkOpencodeDatabase, 'message', [opencodeRow('one', 40)]);
    tokenLogs.write(WorkAntigravityTranscript.replace('conv-2', 'conv-1'), [step]);
    expect(await total()).toEqual(before);
  });
  it('counts requests without an id the same however many times it looks', async () => {
    const { tokenLogs, total } = await serverWithWork();
    const line = claudeLine('one', 40);
    const bare = { ...line, requestId: undefined, message: { ...line.message, id: undefined } };
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, [bare, bare]);
    for (const _look of [1, 2, 3]) expect(await total()).toEqual([80, 1]);
  });
  it('counts a Codex thread resumed as another account once, with what it did there', async () => {
    const { tokenLogs, total } = await serverWithWork();
    const usage = { input_tokens: 0, output_tokens: 5, total_tokens: 5 };
    const totals = { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 75, total_tokens: 1075 };
    const next = {
      timestamp: Later,
      type: 'event_msg',
      payload: { type: 'token_count', info: { last_token_usage: usage, total_token_usage: totals } },
    };
    tokenLogs.write(`${CodexLogs}/${Rollout}`, codexRollout(70), 100);
    tokenLogs.write(`${WorkCodexLogs}/${Rollout}`, [...codexRollout(70), next], 200);
    expect(await total()).toEqual([75, 1]);
  });
});

type Counted = { session: string; requests: string };

describe('what the record remembers about the logs', () => {
  async function serverWithWork() {
    const server = serverWithLogs();
    await server.client.call(createAccount, { name: 'work' });
    return server;
  }

  async function recordOf({ fileSystem, paths }: ReturnType<typeof createTestServer>) {
    return JSON.parse((await fileSystem.readText(paths.tokenUsageFile))!);
  }

  it('writes down each request it counted, without the ids the provider gave it', async () => {
    const server = serverWithLogs();
    await server.client.call(readTokenUsage, { isFresh: true });
    const { rows } = await recordOf(server);
    expect(rows.map(({ session, requests }: Counted) => [session, requests.split(' ').length])).toEqual([
      ['session-a', 2],
      ['session-c', 1],
    ]);
    expect(JSON.stringify(rows)).not.toContain('msg_one');
  });
  it('lets a later reader lower an hour whose logs are all on disk, and not one a deleted log fed', async () => {
    const server = serverWithLogs();
    const { client, tokenLogs, fileSystem, paths } = server;
    const later = { timestamp: '2026-10-30T18:05:00.000Z', sessionId: 'session-b' };
    tokenLogs.write(`${ClaudeLogs}/later.jsonl`, [claudeLine('later', 5, later)]);
    await client.call(readTokenUsage, { isFresh: true });
    const record = await recordOf(server);
    const rows = record.rows.map((row: Counted) => ({
      ...row,
      requests: row.requests.replaceAll(/\d+(?= |$)/g, (n) => `${+n + 900}`),
    }));
    await fileSystem.replaceText(paths.tokenUsageFile, JSON.stringify({ ...record, version: 99, rows }));
    tokenLogs.remove(`${ClaudeLogs}/later.jsonl`);
    const after = await client.call(readTokenUsage, { isFresh: true });
    expect(after.rows.map(({ hour, output }) => [hour.slice(11, 13), output])).toEqual([
      ['14', 100],
      ['16', 70],
      ['18', 905],
    ]);
  });
  it('keeps a copied request with its first account after that account loses its log', async () => {
    const server = await serverWithWork();
    const { client, tokenLogs } = server;
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    const first = await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.remove(`${ClaudeLogs}/one.jsonl`);
    const second = await client.call(readTokenUsage, { isFresh: true });
    expect(second.rows).toEqual(first.rows);
    expect(await client.call(readTokenUsage, { isFresh: true })).toMatchObject({ rows: first.rows });
  });
  it('keeps a copied Codex rollout with its first account after that account loses its log', async () => {
    const server = await serverWithWork();
    const { client, tokenLogs } = server;
    tokenLogs.write(`${WorkCodexLogs}/${Rollout}.zst`, codexRollout(70));
    const first = await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.remove(`${CodexLogs}/${Rollout}`);
    const second = await client.call(readTokenUsage, { isFresh: true });
    expect(second.rows).toEqual(first.rows);
  });
  it('counts a request once when a log comes back in another account after every copy was gone', async () => {
    const server = await serverWithWork();
    const { client, tokenLogs } = server;
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40)]);
    await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.remove(`${ClaudeLogs}/one.jsonl`);
    tokenLogs.remove(`${WorkLogs}/one.jsonl`);
    await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.write(`${WorkLogs}/back.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows.map(({ account, output }) => [account, output])).toEqual([
      ['personal', 100],
      ['personal', 70],
    ]);
  });
  it('reads the record of the version before, and starts remembering from there', async () => {
    const server = serverWithLogs();
    const { client, fileSystem, paths } = server;
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    const august = { ...rows[0]!, hour: '2026-08-05T10:00:00.000Z', output: 7 };
    const before = { version: 2, readAt: '2026-10-30T00:00:00.000Z', skippedRecords: 0, rows: [august, ...rows] };
    await fileSystem.replaceText(paths.tokenUsageFile, JSON.stringify(before));
    const after = await client.call(readTokenUsage, { isFresh: true });
    expect(after.rows).toEqual([august, ...rows]);
    const record = await recordOf(server);
    expect(record).toMatchObject({
      version: TokenUsageVersion,
      rows: [august, rows[0], { session: 'session-a' }, rows[1], { session: 'session-c' }],
    });
    expect((await client.call(readTokenUsage, { isFresh: true })).rows).toEqual(after.rows);
  });
});

describe.skipIf(process.platform === 'win32')('a thread shared on a real disk', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'favo-shared-')));
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it.each(['symlink', 'hard link', 'copy', 'move'])('is counted once through a %s', async (way) => {
    const root = join(home, way.replace(' ', '-'));
    const server = createTestServer({ home: root, tokenLogs: new DiskTokenLogs(process.platform) });
    await server.client.call(createAccount, { name: 'work' });
    const personal = join(root, '.claude/projects/hive');
    const work = join(root, '.favo/accounts/work/claude/projects/hive');
    const log = join(personal, 'one.jsonl');
    const shared = join(work, 'one.jsonl');
    mkdirSync(personal, { recursive: true });
    mkdirSync(work, { recursive: true });
    writeFileSync(log, `${JSON.stringify(claudeLine('one', 40))}\n`);
    async function total() {
      const { rows } = await server.client.call(readTokenUsage, { isFresh: true });
      return rows.map(({ account, output, sessions }) => [account, output, sessions]);
    }
    expect(await total()).toEqual([['personal', 40, 1]]);
    if (way === 'symlink') symlinkSync(log, shared);
    if (way === 'hard link') linkSync(log, shared);
    if (way === 'copy') copyFileSync(log, shared);
    if (way === 'move') renameSync(log, shared);
    expect(await total()).toEqual([['personal', 40, 1]]);
    if (way === 'hard link' || way === 'copy') rmSync(log);
    expect(await total()).toEqual([['personal', 40, 1]]);
  });
});

describe('a record written before requests had an id', () => {
  const hour = '2026-10-30T14:00:00.000Z';
  const cell = { hour, provider: 'claude', model: 'claude-test-1', input: 20, cacheRead: 2000, cacheWrite: 200 };

  async function serverWithRecord(rows: unknown[], owners = {}) {
    const server = createTestServer();
    const { client, fileSystem, paths } = server;
    await client.call(createAccount, { name: 'work' });
    const record = { version: 3, rows, skippedRecords: 0, logs: {}, goneHours: [], owners };
    await fileSystem.replaceText(paths.tokenUsageFile, JSON.stringify(record));
    async function outputs() {
      const { rows } = await client.call(readTokenUsage, { isFresh: true });
      return rows.map(({ account, output, sessions }) => [account, output, sessions]);
    }
    return { ...server, outputs };
  }

  it('keeps the owner it wrote down for a copied request whose first log is gone', async () => {
    const mixed = { ...cell, account: 'personal', output: 107, sessions: 2 };
    const owners = { claude: { 'msg_one:req_one': 'personal', 'msg_two:req_two': 'personal' } };
    const { tokenLogs, outputs } = await serverWithRecord([mixed], owners);
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    expect(await outputs()).toEqual([['personal', 107, 2]]);
    expect(await outputs()).toEqual([['personal', 107, 2]]);
  });
  it('keeps the owner it wrote down for a copied Codex rollout', async () => {
    const codex = { ...cell, hour: '2026-10-30T16:00:00.000Z', provider: 'codex', model: 'gpt-test-1' };
    const row = { ...codex, account: 'personal', input: 200, cacheRead: 900, cacheWrite: 0, output: 77, sessions: 2 };
    const { tokenLogs, outputs } = await serverWithRecord([row], { codex: { [Rollout]: 'personal' } });
    tokenLogs.write(`${WorkCodexLogs}/${Rollout}.zst`, codexRollout(70));
    expect(await outputs()).toEqual([['personal', 77, 2]]);
  });
  it('does not count an hour again once a log it could not read at first can be read', async () => {
    const { tokenLogs, outputs } = await serverWithRecord([{ ...cell, account: 'personal', output: 107, sessions: 2 }]);
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    tokenLogs.unreadable.push(`${ClaudeLogs}/one.jsonl`);
    expect(await outputs()).toEqual([['personal', 107, 2]]);
    tokenLogs.unreadable.splice(0);
    expect(await outputs()).toEqual([['personal', 107, 2]]);
  });
  it('keeps that owner until it could read every log', async () => {
    const owners = { claude: { 'msg_one:req_one': 'personal', 'msg_two:req_two': 'personal' } };
    const { tokenLogs, outputs } = await serverWithRecord(
      [{ ...cell, account: 'personal', output: 107, sessions: 2 }],
      owners
    );
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    tokenLogs.unreadable.push(`${WorkLogs}/one.jsonl`);
    expect(await outputs()).toEqual([['personal', 107, 2]]);
    tokenLogs.unreadable.splice(0);
    expect(await outputs()).toEqual([['personal', 107, 2]]);
  });
  it('keeps the sessions of an hour when only one of their logs is left', async () => {
    const opus = { ...cell, account: 'personal', model: 'claude-z', output: 100, sessions: 2 };
    const { tokenLogs, outputs } = await serverWithRecord([
      opus,
      { ...opus, model: 'claude-a', output: 9, sessions: 0 },
    ]);
    const byModel = (id: string, output: number, model: string, minute: string) => {
      const line = claudeLine(id, output, { timestamp: `2026-10-30T14:${minute}:00.000Z` });
      return { ...line, message: { ...line.message, model } };
    };
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, [
      byModel('one', 40, 'claude-z', '05'),
      byModel('two', 9, 'claude-a', '40'),
    ]);
    const sessions = (await outputs()).reduce((sum, [, , count]) => sum + Number(count), 0);
    expect(sessions).toBe(2);
  });
  it('corrects a thread it counted under two accounts', async () => {
    const twice = ['personal', 'work'].map((account) => ({ ...cell, account, output: 100, sessions: 1 }));
    const { tokenLogs, outputs } = await serverWithRecord(twice);
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    expect(await outputs()).toEqual([['work', 100, 1]]);
  });
});

describe('a log that did not change', () => {
  const Transcript = [
    {
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      created_at: '2026-10-30T20:05:00.000Z',
      model: 'gemini-test-1',
      input_tokens: 10,
      output_tokens: 20,
    },
  ];

  async function countedServer() {
    const server = serverWithLogs();
    const { client, tokenLogs } = server;
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('one', 40)]);
    tokenLogs.write(AntigravityTranscript, Transcript);
    tokenLogs.write(`${ClaudeLogs}/broken.jsonl`, ['{"message":{"usage":', claudeLine('three', 1)]);
    const first = await client.call(readTokenUsage, { isFresh: true });
    const everyLog = tokenLogs.reads.splice(0);
    return { ...server, first, everyLog };
  }

  async function recordOf({ fileSystem, paths }: ReturnType<typeof createTestServer>) {
    return fileSystem.readText(paths.tokenUsageFile);
  }

  it('is read once, whoever wrote it, and still counts the same', async () => {
    const server = await countedServer();
    const record = await recordOf(server);
    expect(server.everyLog).toHaveLength(5);
    expect(server.first).toMatchObject({ skippedRecords: 1, rows: { length: 4 } });
    expect(await server.client.call(readTokenUsage, { isFresh: true })).toEqual(server.first);
    expect(server.tokenLogs.reads).toEqual([]);
    expect(await recordOf(server)).toBe(record);
  });
  it('leaves what favo remembers alone when no other log changed either', async () => {
    const { client, fileSystem, paths } = await countedServer();
    const replaced: string[] = [];
    const replaceText = fileSystem.replaceText.bind(fileSystem);
    fileSystem.replaceText = async (path, text) => {
      replaced.push(path);
      await replaceText(path, text);
    };
    await client.call(readTokenUsage, { isFresh: true });
    expect(replaced).toEqual([paths.tokenUsageFile]);
  });
  it('is not read again because another one did', async () => {
    const { client, tokenLogs } = await countedServer();
    tokenLogs.write(`${ClaudeLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 65)]);
    tokenLogs.writeTable(OpencodeDatabase, 'message', [opencodeRow('one', 40), opencodeRow('two', 7)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(tokenLogs.reads).toEqual([`${ClaudeLogs}/one.jsonl`, OpencodeDatabase]);
    expect(rows.map(({ provider, output }) => [provider, output])).toEqual([
      ['claude', 106],
      ['codex', 70],
      ['opencode', 57],
      ['antigravity', 20],
    ]);
  });
  it('shares its requests with a copy that shows up later in another account', async () => {
    const { client, tokenLogs, first } = await countedServer();
    await client.call(createAccount, { name: 'work' });
    tokenLogs.write(`${WorkLogs}/one.jsonl`, [claudeLine('one', 40), claudeLine('two', 60)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(tokenLogs.reads).toEqual([`${WorkLogs}/one.jsonl`]);
    expect(rows).toEqual(first.rows);
  });
  it('is read every time while it may still be changing', async () => {
    const { client, tokenLogs, first } = await countedServer();
    tokenLogs.unsettled.push(`${ClaudeLogs}/one.jsonl`);
    for (let count = 0; count < 2; count += 1) {
      expect(await client.call(readTokenUsage, { isFresh: true })).toEqual(first);
      expect(tokenLogs.reads.splice(0)).toEqual([`${ClaudeLogs}/one.jsonl`]);
    }
  });
  it('is read every time when it could not be read to its end', async () => {
    const server = createTestServer();
    const path = `${ClaudeLogs}/one.jsonl`;
    server.tokenLogs.write(path, [claudeLine('one', 40), claudeLine('two', 60)]);
    server.tokenLogs.truncated.push(path);
    for (let count = 1; count <= 2; count += 1) {
      const { rows, skippedRecords } = await server.client.call(readTokenUsage, { isFresh: true });
      expect(rows[0]).toMatchObject({ output: 100 });
      expect(skippedRecords).toBe(1);
      expect(server.tokenLogs.reads).toHaveLength(count);
    }
  });
  it('is forgotten once it is gone, and its hours stay', async () => {
    const { client, tokenLogs, first, fileSystem, paths } = await countedServer();
    expect(await fileSystem.readText(paths.tokenReadingsFile)).toContain(`${ClaudeLogs}/one.jsonl`);
    tokenLogs.remove(`${ClaudeLogs}/one.jsonl`);
    expect((await client.call(readTokenUsage, { isFresh: true })).rows).toEqual(first.rows);
    expect(await fileSystem.readText(paths.tokenReadingsFile)).not.toContain(`${ClaudeLogs}/one.jsonl`);
  });
  it.each<[string, (text: string) => string]>([
    ['is empty', () => ''],
    ['is not JSON', (text) => `x${text}`],
    ['is JSON of another shape', () => '{"version":1}'],
    ['was written by another favo', (text) => text.replace(/"version":"[^"]+"/, '"version":"0.0.1"')],
    ['was counted by other rules', (text) => text.replace(`/${TokenUsageVersion}"`, '/0"')],
    ['lost its last logs', (text) => text.split('\n').slice(0, 3).join('\n')],
    ['holds entries of another shape', (text) => text.replaceAll('"at":', '"when":')],
    ['has a number changed', (text) => text.replace('"output":60', '"output":90')],
  ])('is read again when what favo remembers %s', async (_name, damage) => {
    const { client, tokenLogs, first, everyLog, fileSystem, paths } = await countedServer();
    const text = (await fileSystem.readText(paths.tokenReadingsFile))!;
    await fileSystem.replaceText(paths.tokenReadingsFile, damage(text));
    expect(await client.call(readTokenUsage, { isFresh: true })).toEqual(first);
    expect(tokenLogs.reads.splice(0)).toEqual(everyLog);
    expect(await client.call(readTokenUsage, { isFresh: true })).toEqual(first);
    expect(tokenLogs.reads).toEqual([]);
  });
  it('is counted even when favo has nowhere to remember it', async () => {
    const server = serverWithLogs();
    const { client, fileSystem, paths } = server;
    const replaceText = fileSystem.replaceText.bind(fileSystem);
    fileSystem.replaceText = async (path, text) => {
      if (path === paths.tokenReadingsFile) throw new Error('ENOSPC: no space left on device');
      await replaceText(path, text);
    };
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.rows).toHaveLength(2);
    expect(await client.call(readTokenUsage, { isFresh: false })).toEqual(usage);
  });
  it('gives the turn back while it is counted again', async () => {
    const { client, tokenLogs, clock } = createTestServer();
    const lines = Array.from({ length: 200 }, (_, index) => claudeLine(`many-${index}`, 1));
    tokenLogs.write(`${ClaudeLogs}/many.jsonl`, lines);
    await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.reads.splice(0);
    const start = clock.instant.getTime();
    let elapsed = 0;
    let turns = 0;
    clock.now = () => {
      elapsed += 1;
      return new Date(start + elapsed);
    };
    clock.sleep = async () => {
      turns += 1;
    };
    await client.call(readTokenUsage, { isFresh: true });
    expect(tokenLogs.reads).toEqual([]);
    expect(turns).toBeGreaterThanOrEqual(10);
  });
});

describe('the record', () => {
  it('is empty before the first read, and is not read just by asking for it', async () => {
    const { client, tokenLogs } = serverWithLogs();
    expect(await client.call(readTokenUsage, { isFresh: false })).toEqual({ rows: [], skippedRecords: 0 });
    expect(tokenLogs.reads).toEqual([]);
  });
  it('is kept under ~/.favo, and answers without reading the logs again', async () => {
    const { client, tokenLogs, fileSystem, paths } = serverWithLogs();
    const read = await client.call(readTokenUsage, { isFresh: true });
    const reads = tokenLogs.reads.length;
    expect(await client.call(readTokenUsage, { isFresh: false })).toEqual(read);
    expect(tokenLogs.reads).toHaveLength(reads);
    expect(JSON.parse((await fileSystem.readText(paths.tokenUsageFile))!)).toMatchObject({
      version: TokenUsageVersion,
    });
  });
  it('keeps an hour whose logs are gone', async () => {
    const { client, tokenLogs } = serverWithLogs();
    await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.remove(`${ClaudeLogs}/one.jsonl`);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows[0]).toMatchObject({ provider: 'claude', output: 100 });
  });
  it('raises an hour when the logs hold more', async () => {
    const { client, tokenLogs } = serverWithLogs();
    await client.call(readTokenUsage, { isFresh: true });
    tokenLogs.write(`${ClaudeLogs}/two.jsonl`, [claudeLine('three', 11)]);
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    expect(rows[0]).toMatchObject({ output: 111, input: 30 });
  });
  it('lets a newer reader replace the hours still on disk, and keeps the older ones', async () => {
    const { client, fileSystem, paths } = serverWithLogs();
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    const inflated = { ...rows[0]!, output: 999 };
    const old = { ...rows[0]!, hour: '2026-08-01T10:00:00.000Z', output: 7 };
    const record = {
      version: 0,
      readAt: '2026-10-30T00:00:00.000Z',
      skippedRecords: 0,
      rows: [old, inflated, rows[1]],
    };
    await fileSystem.replaceText(paths.tokenUsageFile, JSON.stringify(record));
    const after = await client.call(readTokenUsage, { isFresh: true });
    expect(after.rows.map(({ output }) => output)).toEqual([7, 100, 70]);
  });
  it('refuses to count over a record it cannot read, so the hours only it remembers are not lost', async () => {
    const { client, fileSystem, paths } = serverWithLogs();
    const { rows } = await client.call(readTokenUsage, { isFresh: true });
    const august = { ...rows[0]!, hour: '2026-08-01T10:00:00.000Z', addedByALaterFavo: true };
    const record = JSON.stringify({
      version: 1,
      readAt: '2026-10-30T00:00:00.000Z',
      skippedRecords: 0,
      rows: [august],
    });
    await fileSystem.replaceText(paths.tokenUsageFile, record);
    for (const isFresh of [false, true]) {
      const call = client.call(readTokenUsage, { isFresh });
      await expect(call).rejects.toMatchObject({ code: DomainErrorCode.invalidConfig });
    }
    expect(await fileSystem.readText(paths.tokenUsageFile)).toBe(record);
  });
  it('skips a line whose number no count could hold, and keeps a record it can read back', async () => {
    const { client, tokenLogs } = serverWithLogs();
    const absurd = claudeLine('absurd', 1e30);
    tokenLogs.write(`${ClaudeLogs}/absurd.jsonl`, [absurd]);
    const usage = await client.call(readTokenUsage, { isFresh: true });
    expect(usage.skippedRecords).toBe(1);
    expect(usage.rows[0]).toMatchObject({ output: 100 });
    expect(await client.call(readTokenUsage, { isFresh: false })).toEqual(usage);
  });
  it('reads once when two front ends ask at the same moment', async () => {
    const { client, tokenLogs } = serverWithLogs();
    const [first, second] = await Promise.all([
      client.call(readTokenUsage, { isFresh: true }),
      client.call(readTokenUsage, { isFresh: true }),
    ]);
    expect(first).toEqual(second);
    expect(tokenLogs.reads).toHaveLength(2);
  });
});

describe('tokens on another machine', () => {
  it('are counted there, from the logs that live there', async () => {
    const mac = createTestServer();
    await mac.client.call(addMachine, { target: 'bee@devbox' });
    const devbox = serverWithLogs();
    mac.remotes.connect('devbox', devbox.router);
    const usage = await mac.client.call(readTokenUsage, { isFresh: true }, { machineId: 'devbox' });
    expect(usage.rows).toHaveLength(2);
    expect(mac.tokenLogs.reads).toEqual([]);
  });
  it('are kept here on request, so a machine that goes offline still shows its last reading', async () => {
    const mac = createTestServer();
    const devbox = serverWithLogs();
    const usage = await devbox.client.call(readTokenUsage, { isFresh: true });
    expect(await mac.client.call(readKeptTokenUsage, { id: 'devbox' })).toEqual({ rows: [], skippedRecords: 0 });
    await mac.client.call(keepTokenUsage, { id: 'devbox', usage });
    await mac.client.call(keepTokenUsage, { id: '../config', usage });
    expect(await mac.client.call(readKeptTokenUsage, { id: 'devbox' })).toEqual(usage);
    expect(await mac.fileSystem.list(mac.paths.keptTokenUsage)).toEqual(['..%2Fconfig.json', 'devbox.json']);
  });
  it('answer unknownMethod from an older favo, for the front end to explain', async () => {
    const mac = createTestServer();
    await mac.client.call(addMachine, { target: 'bee@devbox' });
    mac.remotes.connect('devbox', new RpcRouter());
    const call = mac.client.call(readTokenUsage, { isFresh: false }, { machineId: 'devbox' });
    await expect(call).rejects.toMatchObject({ code: DomainErrorCode.unknownMethod });
  });
});
