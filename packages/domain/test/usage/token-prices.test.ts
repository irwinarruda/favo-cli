import { describe, expect, it } from 'bun:test';
import { ProviderId } from '#domain/providers/provider';
import {
  cacheSavingsOf,
  findTokenRate,
  hasNewUnpricedModel,
  parsePriceTable,
  priceLookupModelsOf,
  ratesFor,
  type TokenPrices,
  typeCostsOf,
} from '#domain/usage/token-prices';
import { NoUsageFilter } from '#domain/usage/usage-view';

const Table = {
  sample_spec: { input_cost_per_token: 'not a model' },
  'claude-test-1': {
    input_cost_per_token: 0.000003,
    output_cost_per_token: 0.000015,
    cache_read_input_token_cost: 0.0000003,
    cache_creation_input_token_cost: 0.00000375,
  },
  'openai/gpt-test-1': { input_cost_per_token: 0.000002, output_cost_per_token: 0.000008 },
  'reseller/gpt-test-1': { input_cost_per_token: 0.000009, output_cost_per_token: 0.00009 },
  'anthropic.claude-test-2': { input_cost_per_token: 0.000001, output_cost_per_token: 0.000005 },
  'cloud-a/open-model': { input_cost_per_token: 0.000001, output_cost_per_token: 0.000002 },
  'cloud-b/open-model': { input_cost_per_token: 0.000004, output_cost_per_token: 0.000008 },
  'embed-test': { input_cost_per_token: 0.0000001 },
};

describe('the price table', () => {
  const rates = parsePriceTable(Table);

  it('reads the four rates of a model', () => {
    expect(findTokenRate(rates, 'claude-test-1')).toEqual({
      input: 0.000003,
      output: 0.000015,
      cacheRead: 0.0000003,
      cacheWrite: 0.00000375,
    });
  });
  it('falls back to the input rate when a cache rate is missing', () => {
    expect(findTokenRate(rates, 'gpt-test-1')).toMatchObject({ cacheRead: 0.000002, cacheWrite: 0.000002 });
  });
  it("finds a bare name under its maker's prefix, not a reseller's", () => {
    expect(findTokenRate(rates, 'gpt-test-1')?.output).toBe(0.000008);
    expect(findTokenRate(rates, 'claude-test-2')?.input).toBe(0.000001);
  });
  it('leaves a bare name unpriced when two resellers disagree', () => {
    expect(findTokenRate(rates, 'open-model')).toBeUndefined();
  });
  it('leaves a model with no input or no output rate unpriced', () => {
    expect(findTokenRate(rates, 'embed-test')).toBeUndefined();
    expect(findTokenRate(rates, 'never-heard-of-it')).toBeUndefined();
  });
  it('prices a bracketed variant as its base model', () => {
    expect(findTokenRate(rates, 'Claude-Test-1[1m]')).toEqual(findTokenRate(rates, 'claude-test-1'));
  });
  it('prices effort-suffixed models as their base model only for Antigravity, keeping exact matches', () => {
    expect(findTokenRate(rates, 'claude-test-1-high', ProviderId.antigravity)).toEqual(
      findTokenRate(rates, 'claude-test-1')
    );
    expect(findTokenRate(rates, 'claude-test-1-xhigh', ProviderId.antigravity)).toEqual(
      findTokenRate(rates, 'claude-test-1')
    );
    expect(findTokenRate(rates, 'gpt-test-1-max', ProviderId.opencode)).toBeUndefined();
    expect(findTokenRate(rates, 'gpt-test-1-medium', ProviderId.codex)).toBeUndefined();
    expect(findTokenRate(rates, 'claude-test-1-high')).toBeUndefined();
    const exact = { input: 0.00001, output: 0.00002, cacheRead: 0.000001, cacheWrite: 0.000005 };
    expect(
      findTokenRate({ ...rates, 'claude-test-1-high': exact }, 'claude-test-1-high', ProviderId.antigravity)
    ).toEqual(exact);
    expect(findTokenRate({ ...rates, opus: exact }, 'opus-high', ProviderId.antigravity)).toBeUndefined();
    expect(
      priceLookupModelsOf([
        { provider: ProviderId.antigravity, model: 'claude-test-1-high' },
        { provider: ProviderId.opencode, model: 'gpt-test-1-max' },
      ])
    ).toEqual(['claude-test-1-high', 'claude-test-1', 'gpt-test-1-max']);
  });
  it('never prices a bare family name, or a property every object has', () => {
    expect(findTokenRate({ ...rates, opus: rates['claude-test-1']! }, 'opus')).toBeUndefined();
    expect(findTokenRate(rates, 'constructor')).toBeUndefined();
  });
  it('answers only for the models asked about, under the name a model is priced by', () => {
    const answer = ratesFor(rates, ['Claude-Test-1[1m]', 'gpt-test-1', 'nope']);
    expect(Object.keys(answer)).toEqual(['claude-test-1', 'gpt-test-1']);
    expect(findTokenRate(answer, 'Claude-Test-1[1m]')).toEqual(findTokenRate(rates, 'claude-test-1'));
    expect(findTokenRate(answer, 'gpt-test-1')?.output).toBe(0.000008);
  });
  it('is empty for anything that is not a table', () => {
    expect(parsePriceTable(undefined)).toEqual({});
    expect(parsePriceTable('<html>')).toEqual({});
  });
});

describe('a model the stored prices lack', () => {
  const FetchedAt = '2026-11-12T09:30:00.000Z';
  const rates = parsePriceTable(Table);
  const rowOf = (model: string, hour: string, provider: ProviderId = ProviderId.claude) => ({
    hour: `2026-11-${hour}:00:00.000Z`,
    account: 'work',
    provider,
    model,
    input: 1,
    cacheRead: 0,
    cacheWrite: 0,
    output: 1,
    sessions: 1,
  });
  const prices: TokenPrices = { source: 'litellm', fetchedAt: FetchedAt, rates };
  const isNewIn = (...rows: ReturnType<typeof rowOf>[]) => hasNewUnpricedModel(rows, prices, NoUsageFilter);

  it('counts as new when it was first used after they were fetched', () => {
    expect(isNewIn(rowOf('claude-new-1', '12T14'))).toBe(true);
    expect(isNewIn(rowOf('claude-new-1', '12T09'))).toBe(true);
  });
  it('is not new when it was already in use then, or when it has a price', () => {
    expect(isNewIn(rowOf('local-model', '10T09'), rowOf('local-model', '12T14'))).toBe(false);
    expect(isNewIn(rowOf('claude-test-1', '12T14'))).toBe(false);
    expect(isNewIn(rowOf('gpt-test-1-high', '12T14', ProviderId.antigravity))).toBe(false);
  });
  it('cannot be told with no table at all', () => {
    const noTable: TokenPrices = { source: 'litellm', rates: {} };
    expect(hasNewUnpricedModel([rowOf('claude-new-1', '12T14')], noTable, NoUsageFilter)).toBe(false);
  });
  it('does not count when a filter hides it, but a hidden row still shows it was in use', () => {
    const hidden = { ...NoUsageFilter, accounts: ['work'] };
    const isNewHiding = (...rows: ReturnType<typeof rowOf>[]) => hasNewUnpricedModel(rows, prices, hidden);
    const shown = { ...rowOf('claude-new-1', '12T14'), account: 'home' };
    expect(isNewHiding(rowOf('claude-new-1', '12T14'))).toBe(false);
    expect(isNewHiding(shown)).toBe(true);
    expect(isNewHiding(rowOf('claude-new-1', '10T09'), shown)).toBe(false);
  });
});

describe('pricing', () => {
  const rate = { input: 0.000003, output: 0.000015, cacheRead: 0.0000003, cacheWrite: 0.00000375 };
  const counts = { input: 1_000_000, cacheRead: 10_000_000, cacheWrite: 1_000_000, output: 100_000 };

  it('prices each type at its own rate', () => {
    const costs = typeCostsOf(counts, rate);
    expect(costs.input).toBeCloseTo(3);
    expect(costs.cacheRead).toBeCloseTo(3);
    expect(costs.cacheWrite).toBeCloseTo(3.75);
    expect(costs.output).toBeCloseTo(1.5);
  });
  it('says what the cache saved against the input rate', () => {
    expect(cacheSavingsOf(counts, rate)).toBeCloseTo(27);
    expect(cacheSavingsOf(counts, { ...rate, cacheRead: 1 })).toBe(0);
  });
});
