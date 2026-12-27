import { parseArgs } from 'node:util';
import { HostTarget, Targets } from '@/build-settings';
import { binaryBudgetsOf, SourceBudgets } from './budgets';
import { type GateReport, judge, renderText } from './gate';
import { measureBinaries } from './measure-binaries';
import { measureSource } from './measure-source';

const Usage = 'Usage: bun scripts/gates/check-gates.ts source|binaries [--all] [--json <file>]';
const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: { all: { type: 'boolean' }, json: { type: 'string' } },
});
const [group, ...unexpected] = positionals;
if (unexpected.length > 0 || values.json === '') throw new Error(Usage);

const report: GateReport = { gates: await check() };
if (values.json) await Bun.write(values.json, `${JSON.stringify(report, undefined, 2)}\n`);
console.log(renderText(report.gates));
process.exit(report.gates.every(({ isPassing }) => isPassing) ? 0 : 1);

async function check() {
  if (group === 'source') return judge(SourceBudgets, await measureSource());
  if (group !== 'binaries') throw new Error(Usage);
  const targets = values.all ? Targets : [HostTarget];
  return judge(binaryBudgetsOf(targets), await measureBinaries('dist', targets));
}
