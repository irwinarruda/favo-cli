import { changeOf, explainFailure, formatAmount, type GateReport, type GateResult, roomOf } from './gate';
import type { JobRecord, TestCounts } from './record-checks';

export const ReportMarker = '<!-- favo-quality-report -->';
export const SourceGatesFile = 'gates-source.json';
export const BinaryGatesFile = 'gates-binaries.json';

export type Check = { name: string; job: string; record?: string; step?: string };

export const Checks: Check[] = [
  { name: 'Lint', job: 'lint', record: 'checks-lint.json', step: 'lint' },
  { name: 'Pull request commit', job: 'lint', record: 'checks-lint.json', step: 'pull-request' },
  { name: 'Typecheck', job: 'lint', record: 'checks-lint.json', step: 'typecheck' },
  { name: 'Dependency audit', job: 'lint', record: 'checks-lint.json', step: 'audit' },
  { name: 'Website build', job: 'lint', record: 'checks-lint.json', step: 'web' },
  { name: 'Tests on Ubuntu', job: 'test', record: 'checks-test-ubuntu-latest.json', step: 'tests' },
  { name: 'Tests on macOS', job: 'test', record: 'checks-test-macos-latest.json', step: 'tests' },
  { name: 'Tests on Windows', job: 'test', record: 'checks-test-windows-latest.json', step: 'tests' },
  { name: 'Build all 5 binaries', job: 'build', record: 'checks-build.json', step: 'build' },
  { name: 'Start all 5 binaries on their own system', job: 'start' },
  { name: 'Secret scan', job: 'secrets' },
];

export type ReportInput = {
  commit: string;
  repositoryUrl: string;
  runUrl: string;
  jobs: Record<string, { result: string }>;
  records: Record<string, JobRecord | undefined>;
  gateReports: { name: string; report: GateReport | undefined }[];
};

const Success = 'success';
const Icons: Record<string, string> = { success: '✅', failure: '❌', cancelled: '⚪', skipped: '⚪' };

export function renderReport({ commit, repositoryUrl, runUrl, jobs, records, gateReports }: ReportInput) {
  const gates = gateReports.flatMap(({ report }) => report?.gates ?? []);
  const unmeasured = gateReports.filter(({ report }) => !report?.gates.length).map(({ name }) => name);
  const failedGates = gates.filter(({ isPassing }) => !isPassing);
  const checks = Checks.map((check) => ({ ...check, ...resultOf(check, jobs, records) }));
  const badChecks = checks.filter(({ outcome }) => outcome !== Success);
  const badJobs = Object.entries(jobs).filter(([, { result }]) => result !== Success);
  const isPassing = [failedGates, unmeasured, badChecks, badJobs].every(({ length }) => length === 0);
  const missing =
    unmeasured.length === 0 ? '' : `, with ${unmeasured.length} of ${gateReports.length} gate groups not measured`;
  const passed = `${gates.length - failedGates.length} of ${gates.length} gates and ${checks.length - badChecks.length} of ${checks.length} checks passed${missing}`;
  return [
    ReportMarker,
    `## ${isPassing ? '✅ Quality report: all good' : '❌ Quality report: needs attention'}`,
    '',
    `**${passed}** for [\`${commit.slice(0, 7)}\`](${repositoryUrl}/commit/${commit}). [See the full run](${runUrl}).`,
    '',
    '### Quality and performance gates',
    '',
    ...(gates.length > 0 ? gateTable(gates) : []),
    ...unmeasured.map((name) => `\n❌ **${name}** were not measured. The run says why.`),
    ...failedGates.flatMap((gate) => ['', `#### ❌ ${gate.name}`, '', ...explainFailure(gate).map(asListItem)]),
    '',
    '### Tests, lint, typecheck, audit and build',
    '',
    '| | Check | Result |',
    '| --- | --- | --- |',
    ...checks.map(({ name, outcome, tests }) => row([iconOf(outcome), name, `${outcome}${countsText(tests)}`])),
    '',
    '<sub>This comment is updated on every push. [What each gate protects](' +
      `${repositoryUrl}/blob/${commit}/scripts/gates/budgets.ts).</sub>`,
    '',
  ].join('\n');
}

function resultOf({ job, record, step }: Check, jobs: ReportInput['jobs'], records: ReportInput['records']) {
  const recorded = record ? records[record] : undefined;
  const outcome = recorded?.steps[step ?? ''] ?? jobs[job]?.result ?? 'no result';
  return { outcome, tests: recorded?.tests };
}

function gateTable(gates: GateResult[]) {
  return [
    '| | Gate | Measured | Limit | Room | Since baseline |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
    ...gates.map((gate) =>
      row([
        iconOf(gate.isPassing ? Success : 'failure'),
        gate.name,
        formatAmount(gate.measured, gate.unit),
        formatAmount(gate.limit, gate.unit),
        roomOf(gate),
        `${changeOf(gate)} (${gate.measuredAt})`,
      ])
    ),
  ];
}

function countsText(tests: TestCounts | undefined) {
  if (!tests) return '';
  const { total, failed, skipped } = tests;
  return `: ${total - failed - skipped} passed, ${failed} failed, ${skipped} skipped`;
}

function iconOf(outcome: string) {
  return Icons[outcome] ?? '❔';
}

function row(cells: string[]) {
  return `| ${cells.map((cell) => cell.replaceAll('|', '\\|').replaceAll(/[\r\n]+/g, ' ')).join(' | ')} |`;
}

function asListItem(line: string) {
  return line.startsWith('- ') ? `  ${line}` : `- ${line}`;
}
