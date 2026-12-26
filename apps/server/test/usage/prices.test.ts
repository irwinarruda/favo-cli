import { afterEach, describe, expect, it } from 'bun:test';
import { createAccount } from '@favo/contracts/rpc/accounts/create-account';
import { renameAccount } from '@favo/contracts/rpc/accounts/rename-account';
import { selectTheme } from '@favo/contracts/rpc/themes/select-theme';
import { readTokenPrices } from '@favo/contracts/rpc/usage/read-token-prices';
import { readUsageView } from '@favo/contracts/rpc/usage/read-usage-view';
import { refreshTokenPrices } from '@favo/contracts/rpc/usage/refresh-token-prices';
import { saveUsageView } from '@favo/contracts/rpc/usage/save-usage-view';
import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { createTestServer } from '#test/support/test-server';
import { LitellmPriceSource } from '@/modules/usage/gateways/litellm.price-source';

const Table = {
  'claude-test-1': { input_cost_per_token: 0.000003, output_cost_per_token: 0.000015 },
  'openai/gpt-test-1': { input_cost_per_token: 0.000002, output_cost_per_token: 0.000008 },
};
const Minute = 60_000;
const Hour = 60 * Minute;
const Day = 24 * Hour;
const FetchedAt = '2026-10-31T12:00:00.000Z';

function serverWithTable() {
  const server = createTestServer();
  server.priceSource.table = Table;
  return server;
}

type TestServer = ReturnType<typeof createTestServer>;

function readPrices({ client }: TestServer, isFresh = false) {
  return client.call(readTokenPrices, { models: ['claude-test-1'], isFresh });
}

function wait({ clock }: TestServer, milliseconds: number) {
  clock.instant = new Date(clock.instant.getTime() + milliseconds);
}

async function nextProcess(server: TestServer) {
  const next = createTestServer();
  next.clock.instant = server.clock.instant;
  for (const path of [server.paths.priceTableFile, server.paths.priceAttemptFile]) {
    const text = await server.fileSystem.readText(path);
    if (text !== undefined) await next.fileSystem.writePrivateText(path, text);
  }
  return next;
}

describe('the price table', () => {
  it('is fetched the first time, and answers only for the models asked about', async () => {
    const { client, priceSource } = serverWithTable();
    const prices = await client.call(readTokenPrices, { models: ['claude-test-1', 'mystery-1'], isFresh: false });
    expect(prices.fetchedAt).toBe('2026-10-31T12:00:00.000Z');
    expect(Object.keys(prices.rates)).toEqual(['claude-test-1']);
    expect(priceSource.fetches).toBe(1);
  });
  it('is kept under ~/.favo and fetched at most once a day', async () => {
    const server = serverWithTable();
    await readPrices(server);
    expect(await server.fileSystem.readText(server.paths.priceTableFile)).toContain('gpt-test-1');
    wait(server, 23 * Hour);
    expect((await readPrices(server)).isDue).toBe(false);
    wait(server, 2 * Hour);
    expect((await readPrices(server)).isDue).toBe(true);
    expect(server.priceSource.fetches).toBe(1);
    const refreshed = await readPrices(server, true);
    expect(refreshed).toMatchObject({ fetchedAt: '2026-11-01T13:00:00.000Z', isDue: false });
    expect((await readPrices(server)).isDue).toBe(false);
    expect(server.priceSource.fetches).toBe(2);
  });
  it('answers from a copy a day old without waiting for the network', async () => {
    const server = serverWithTable();
    await readPrices(server);
    wait(server, 6 * Day);
    const prices = await readPrices(server);
    expect(prices).toMatchObject({ fetchedAt: FetchedAt, isDue: true });
    expect(prices.rates['claude-test-1']?.output).toBe(0.000015);
    expect(server.priceSource.fetches).toBe(1);
  });
  it('waits for a new one when the copy is a week old or cannot be read', async () => {
    const server = serverWithTable();
    await readPrices(server);
    wait(server, 7 * Day);
    expect((await readPrices(server)).fetchedAt).toBe('2026-11-07T12:00:00.000Z');
    await server.fileSystem.writePrivateText(server.paths.priceTableFile, '{"fetchedAt":');
    expect(Object.keys((await readPrices(server)).rates)).toEqual(['claude-test-1']);
    expect(server.priceSource.fetches).toBe(3);
  });
  it('is fetched once for everyone who asks at the same moment', async () => {
    const server = serverWithTable();
    const answers = await Promise.all([readPrices(server), readPrices(server), readPrices(server, true)]);
    expect(answers.map(({ fetchedAt }) => fetchedAt)).toEqual([FetchedAt, FetchedAt, FetchedAt]);
    expect(server.priceSource.fetches).toBe(1);
  });
  it('is fetched again when asked to refresh', async () => {
    const { client, priceSource } = serverWithTable();
    await client.call(readTokenPrices, { models: [], isFresh: false });
    await client.call(readTokenPrices, { models: [], isFresh: true });
    expect(priceSource.fetches).toBe(2);
  });
  it('uses the copy it kept when the fetch fails', async () => {
    const { client, priceSource } = serverWithTable();
    await client.call(readTokenPrices, { models: [], isFresh: false });
    priceSource.table = undefined;
    const prices = await client.call(readTokenPrices, { models: ['gpt-test-1'], isFresh: true });
    expect(prices.fetchedAt).toBe('2026-10-31T12:00:00.000Z');
    expect(prices.rates['gpt-test-1']?.output).toBe(0.000008);
  });
  it('keeps the copy when the answer is not a price table', async () => {
    const { client, priceSource } = serverWithTable();
    await client.call(readTokenPrices, { models: [], isFresh: false });
    priceSource.table = { error: 'rate limited' };
    const prices = await client.call(readTokenPrices, { models: ['claude-test-1'], isFresh: true });
    expect(Object.keys(prices.rates)).toEqual(['claude-test-1']);
  });
  it('does not try again on every page when the fetch just failed, unless asked to refresh', async () => {
    const { client, priceSource, clock } = createTestServer();
    const read = (isFresh: boolean) => client.call(readTokenPrices, { models: [], isFresh });
    await read(false);
    await read(false);
    expect(priceSource.fetches).toBe(1);
    await read(true);
    expect(priceSource.fetches).toBe(2);
    clock.instant = new Date(clock.instant.getTime() + 11 * 60_000);
    await read(false);
    expect(priceSource.fetches).toBe(3);
  });
  it('says there is none yet when this computer was never online', async () => {
    const { client } = createTestServer();
    const prices = await client.call(readTokenPrices, { models: ['claude-test-1'], isFresh: false });
    expect(prices).toEqual({ source: 'litellm', rates: {} });
  });
});

describe('refreshing the price table apart', () => {
  async function serverWithOldTable(options = {}) {
    const server = createTestServer(options);
    server.priceSource.table = Table;
    await readPrices(server);
    wait(server, 25 * Hour);
    return server;
  }

  it('leaves the download to a favo that outlives this one', async () => {
    const server = await serverWithOldTable({ binary: '/opt/favo' });
    await server.client.call(refreshTokenPrices, {});
    expect(server.processes.calls).toEqual([{ command: '/opt/favo', args: ['refresh-prices'] }]);
    expect(server.priceSource.fetches).toBe(1);
  });
  it('is not asked for again for ten minutes, whichever favo asks', async () => {
    const server = await serverWithOldTable();
    await server.client.call(refreshTokenPrices, {});
    const next = await nextProcess(server);
    expect(await readPrices(next)).toMatchObject({ fetchedAt: FetchedAt, isDue: false });
    wait(next, 11 * Minute);
    expect(await readPrices(next)).toMatchObject({ fetchedAt: FetchedAt, isDue: true });
  });
  it('still happens at once when asked to refresh', async () => {
    const server = await serverWithOldTable();
    await server.client.call(refreshTokenPrices, {});
    const next = await nextProcess(server);
    next.priceSource.table = Table;
    expect((await readPrices(next, true)).fetchedAt).toBe('2026-11-01T13:00:00.000Z');
  });
  it('is tried again by the next favo when there is no copy to show', async () => {
    const offline = createTestServer();
    await readPrices(offline);
    const online = await nextProcess(offline);
    online.priceSource.table = Table;
    expect((await readPrices(online)).fetchedAt).toBe(FetchedAt);
    expect(online.priceSource.fetches).toBe(1);
  });
  it('remembers a failed fetch in the next favo when the copy is too old', async () => {
    const old = await serverWithOldTable();
    wait(old, 7 * Day);
    old.priceSource.table = undefined;
    expect((await readPrices(old)).fetchedAt).toBe(FetchedAt);
    const later = await nextProcess(old);
    expect((await readPrices(later)).fetchedAt).toBe(FetchedAt);
    expect(later.priceSource.fetches).toBe(0);
  });
  it('does not trust a last try from the future', async () => {
    const server = await serverWithOldTable();
    await server.client.call(refreshTokenPrices, {});
    wait(server, -30 * Minute);
    expect((await readPrices(server)).isDue).toBe(true);
  });
  it('starts nothing, and fails nothing, when the try cannot be remembered', async () => {
    const server = await serverWithOldTable();
    server.fileSystem.replaceText = async () => {
      throw new DomainError(DomainErrorCode.invalidConfig, 'the disk is full');
    };
    expect(await server.client.call(refreshTokenPrices, {})).toEqual({});
    expect(server.processes.calls).toEqual([]);
  });
  it('waits ten minutes after a failed fetch even when the try cannot be saved', async () => {
    const server = await serverWithOldTable();
    wait(server, 7 * Day);
    server.priceSource.table = undefined;
    server.fileSystem.replaceText = async () => {
      throw new DomainError(DomainErrorCode.invalidConfig, 'the disk is full');
    };
    await readPrices(server);
    expect((await readPrices(server)).isDue).toBe(false);
    expect(server.priceSource.fetches).toBe(2);
    wait(server, 11 * Minute);
    await readPrices(server);
    expect(server.priceSource.fetches).toBe(3);
  });
});

describe('fetching the table', () => {
  let server: ReturnType<typeof Bun.serve> | undefined;

  function serve(respond: () => Response) {
    server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: respond });
    return `http://127.0.0.1:${server.port}/prices.json`;
  }

  afterEach(async () => {
    await server?.stop(true);
    server = undefined;
  });

  it('reads the document the source publishes', async () => {
    const url = serve(() => Response.json(Table));
    expect(await new LitellmPriceSource(url).fetchTable()).toEqual(Table);
  });
  it('turns a refusal, a timeout and a page that is not JSON into one error', async () => {
    const refused = new LitellmPriceSource(serve(() => new Response('no', { status: 503 })));
    await expect(refused.fetchTable()).rejects.toMatchObject({ code: DomainErrorCode.pricesUnavailable });
    await server?.stop(true);
    const notJson = new LitellmPriceSource(serve(() => new Response('<html>')));
    await expect(notJson.fetchTable()).rejects.toMatchObject({ code: DomainErrorCode.pricesUnavailable });
    await server?.stop(true);
    const slow = serve(() => new Promise<Response>(() => {}) as unknown as Response);
    await expect(new LitellmPriceSource(slow, 20).fetchTable()).rejects.toMatchObject({
      code: DomainErrorCode.pricesUnavailable,
    });
  });
});

describe('the usage view', () => {
  it('starts on Limits over 30 days', async () => {
    const { client } = createTestServer();
    expect(await client.call(readUsageView, {})).toEqual({ page: 'limits', period: '30d' });
  });
  it('remembers the tab and the period in config.json, beside what is already there', async () => {
    const { client, fileSystem, paths } = createTestServer();
    await fileSystem.writePrivateText(paths.configFile, JSON.stringify({ theme: 'wax' }));
    await client.call(saveUsageView, { page: 'cost', period: '7d' });
    expect(await client.call(readUsageView, {})).toEqual({ page: 'cost', period: '7d' });
    expect(JSON.parse((await fileSystem.readText(paths.configFile))!)).toEqual({
      theme: 'wax',
      usageView: { page: 'cost', period: '7d' },
    });
  });
  it('loses nothing when the tab, the theme and a name are saved at the same moment', async () => {
    const { client, fileSystem, paths } = createTestServer();
    await client.call(createAccount, { name: 'work' });
    await Promise.all([
      client.call(saveUsageView, { page: 'tokens', period: '7d' }),
      client.call(selectTheme, { id: 'wax' }),
      client.call(renameAccount, { name: 'work', newName: 'side' }),
      client.call(saveUsageView, { page: 'cost', period: '90d' }),
    ]);
    expect(JSON.parse((await fileSystem.readText(paths.configFile))!)).toEqual({
      usageView: { page: 'cost', period: '90d' },
      theme: 'wax',
      accountNames: { work: 'side' },
    });
  });
  it('falls back when what config.json holds is from another favo', async () => {
    const { client, fileSystem, paths } = createTestServer();
    await fileSystem.writePrivateText(paths.configFile, JSON.stringify({ usageView: { page: 'graphs' } }));
    expect(await client.call(readUsageView, {})).toEqual({ page: 'limits', period: '30d' });
  });
  it('refuses a tab it does not have', async () => {
    const { client } = createTestServer();
    const call = client.call(saveUsageView, { page: 'graphs' as 'cost', period: '7d' });
    await expect(call).rejects.toMatchObject({ code: DomainErrorCode.invalidParams });
  });
});
