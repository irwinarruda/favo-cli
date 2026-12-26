import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { Targets } from '@/build-settings';
import { binaryBudgetsOf, SourceBudgets } from './budgets';
import { type Budget, changeOf, explainFailure, formatAmount, judge, limitOf, renderText, roomOf, Unit } from './gate';

const Size: Budget = {
  id: 'startup-code',
  name: 'Startup code',
  unit: Unit.bytes,
  baseline: 1_000_000,
  measuredAt: 'v1.0.0',
  headroom: 0.15,
  protects: 'the start time.',
  investigate: 'look for a static import.',
};
const Never: Budget = { ...Size, id: 'copies', name: 'Copies', unit: Unit.count, baseline: 0, headroom: 0 };

function gateAt(measured: number, details?: string[], budget = Size) {
  return judge([budget], [{ id: budget.id, measured, details }])[0]!;
}

describe('a gate', () => {
  it('passes up to its limit, and fails one byte past it', () => {
    expect(limitOf(Size)).toBe(1_150_000);
    expect(gateAt(1_150_000).isPassing).toBe(true);
    expect(gateAt(1_150_001).isPassing).toBe(false);
  });
  it('allows nothing when its baseline is zero', () => {
    expect(gateAt(0, [], Never)).toMatchObject({ limit: 0, isPassing: true });
    expect(gateAt(1, [], Never).isPassing).toBe(false);
  });
  it('cannot be skipped: a budget nobody measured is an error', () => {
    expect(() => judge([Size, Never], [{ id: Size.id, measured: 1 }])).toThrow('copies has a budget');
  });
  it('cannot be forgotten: a measurement without a budget is an error', () => {
    expect(() => judge([Size], [{ id: 'other', measured: 1 }])).toThrow('other was measured but has no budget');
  });
  it('refuses a measurement that is no size', () => {
    expect(() => gateAt(Number.NaN)).toThrow('startup-code measured NaN');
  });
});

describe('what a gate says', () => {
  it('explains a size that grew, with the numbers, the reason and how to accept it', () => {
    expect(explainFailure(gateAt(1_400_000))).toEqual([
      'measured 1.40 MB, limit 1.15 MB, 250.0 KB over (21.7%) (1400000 bytes, limit 1150000 bytes)',
      'baseline 1.00 MB at v1.0.0, +40.0%',
      'Protects: the start time.',
      'Investigate: look for a static import.',
      'If you meant to: in scripts/gates/budgets.ts, give startup-code the baseline 1400000, update docs/quality-gates.md, and say why in the pull request.',
    ]);
  });
  it('names each offender of a rule that allows none, and offers no new baseline', () => {
    expect(explainFailure(gateAt(1, ['react: a and b'], Never))).toEqual([
      'measured 1, limit 0, 1 over',
      'baseline 0 at v1.0.0, +1',
      'Protects: the start time.',
      'Investigate: look for a static import.',
      '- react: a and b',
    ]);
  });
  it('cuts a long list of offenders, and says how many it left out', () => {
    const offenders = Array.from({ length: 23 }, (_, index) => `package ${index}`);
    expect(explainFailure(gateAt(23, offenders, Never)).slice(-2)).toEqual(['- package 19', '- and 3 more']);
  });
  it('prints one line for each gate that passes, and the reasons under one that fails', () => {
    const text = renderText([gateAt(1_000_000), gateAt(2, ['zod: a and b'], Never)]);
    expect(text).toContain('pass  Startup code  1.00 MB of 1.15 MB, 150.0 KB left (13.0%)');
    expect(text).toContain('FAIL  Copies        2 of 0, 2 over');
    expect(text).toContain('      - zod: a and b');
    expect(text).toEndWith('1 of 2 gates failed.');
    expect(renderText([gateAt(1)])).toEndWith('All 1 gates passed.');
  });
  it('compares with the baseline in both directions', () => {
    expect([1_000_000, 900_000, 1_100_000].map((size) => changeOf(gateAt(size)))).toEqual(['same', '-10.0%', '+10.0%']);
    expect(roomOf(gateAt(1_150_000))).toBe('0.0 KB left (0.0%)');
    expect(formatAmount(999_999, Unit.bytes)).toBe('1000.0 KB');
  });
});

describe('the budgets', () => {
  const budgets = [...SourceBudgets, ...binaryBudgetsOf(Targets)];

  it('have one id and one name each', () => {
    for (const key of ['id', 'name'] as const) {
      expect(new Set(budgets.map((budget) => budget[key])).size).toBe(budgets.length);
    }
  });
  it('cover the download and the file on disk of every binary that ships', () => {
    const ids = budgets.map(({ id }) => id);
    expect(
      Targets.flatMap((target) => [`${target}-download`, `${target}-binary`]).filter((id) => !ids.includes(id))
    ).toEqual([]);
    expect(() => binaryBudgetsOf(['plan9-x64'])).toThrow('plan9-x64 has no sizes');
  });
  it('have the same numbers in docs/quality-gates.md', async () => {
    const text = await Bun.file(join(import.meta.dir, '../../docs/quality-gates.md')).text();
    const page = text.replaceAll(/ +/g, ' ');
    const rows = budgets.map((budget) => {
      const [baseline, limit] = [budget.baseline, limitOf(budget)].map((size) => formatAmount(size, budget.unit));
      return `| ${budget.name} | ${baseline} | ${limit} |`;
    });
    expect(rows.filter((row) => !page.includes(row))).toEqual([]);
  });
  it('would catch the comb loading with every command, and code that is not minified', () => {
    const startup = SourceBudgets.find(({ id }) => id === 'startup-code')!;
    expect(limitOf(startup)).toBeLessThan(1_149_328);
  });
});
