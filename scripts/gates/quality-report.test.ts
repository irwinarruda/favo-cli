import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Budget, type GateReport, judge, Unit } from './gate';
import {
  BinaryGatesFile,
  Checks,
  type ReportInput,
  ReportMarker,
  renderReport,
  SourceGatesFile,
} from './quality-report';
import { recordOf } from './record-checks';

const Commit = '0123456789abcdef0123456789abcdef01234567';
const RepositoryUrl = 'https://github.com/irwinarruda/favo-cli';
const RunUrl = `${RepositoryUrl}/actions/runs/1`;
const Startup: Budget = {
  id: 'startup-code',
  name: 'Startup code',
  unit: Unit.bytes,
  baseline: 1_000_000,
  measuredAt: 'v0.23.0',
  headroom: 0.15,
  protects: 'the start time.',
  investigate: 'look for a static import.',
};
const Copies: Budget = { ...Startup, id: 'copies', name: 'Copies | of', unit: Unit.count, baseline: 0, headroom: 0 };
const Tests = { total: 1_210, failed: 0, skipped: 10 };
const AllJobs = ['lint', 'test', 'build', 'start', 'secrets'];

function gatesAt(startup: number, copies = 0): GateReport {
  return {
    gates: judge(
      [Startup, Copies],
      [
        { id: 'startup-code', measured: startup },
        { id: 'copies', measured: copies, details: ['react: a and b'].slice(0, copies) },
      ]
    ),
  };
}

function inputWith(changes: Partial<ReportInput> = {}): ReportInput {
  const records = Checks.flatMap(({ record }) => (record ? [record] : []));
  const steps = {
    lint: 'success',
    typecheck: 'success',
    audit: 'success',
    web: 'success',
    tests: 'success',
    build: 'success',
  };
  return {
    commit: Commit,
    repositoryUrl: RepositoryUrl,
    runUrl: RunUrl,
    jobs: Object.fromEntries(AllJobs.map((job) => [job, { result: 'success' }])),
    records: Object.fromEntries(
      records.map((record) => [record, { steps, tests: record.includes('test') ? Tests : undefined }])
    ),
    gateReports: [{ name: 'Startup gates', report: gatesAt(1_010_000) }],
    ...changes,
  };
}

describe('the quality report', () => {
  it('starts with the marker the next push looks for, and says everything passed', () => {
    const report = renderReport(inputWith());
    expect(report).toStartWith(`${ReportMarker}\n## ✅ Quality report: all good\n`);
    expect(report).toContain('**2 of 2 gates and 10 of 10 checks passed**');
    expect(report).toContain(`[\`0123456\`](${RepositoryUrl}/commit/${Commit})`);
    expect(report).toContain(`[See the full run](${RunUrl})`);
    expect(report).not.toContain('❌');
  });
  it('shows each gate with its measure, limit, room and change', () => {
    const report = renderReport(inputWith());
    expect(report).toContain('| ✅ | Startup code | 1.01 MB | 1.15 MB | 140.0 KB left (12.2%) | +1.0% (v0.23.0) |');
    expect(report).toContain('| ✅ | Copies \\| of | 0 | 0 | 0 left | same (v0.23.0) |');
  });
  it('shows every check, and how many tests ran on each system', () => {
    const report = renderReport(inputWith());
    for (const { name } of Checks) expect(report).toContain(`| ✅ | ${name} | success`);
    expect(report).toContain('| ✅ | Tests on Windows | success: 1200 passed, 0 failed, 10 skipped |');
  });
  it('explains a gate that failed under the table', () => {
    const report = renderReport(inputWith({ gateReports: [{ name: 'Gates', report: gatesAt(1_400_000, 1) }] }));
    expect(report).toContain('## ❌ Quality report: needs attention');
    expect(report).toContain('**0 of 2 gates');
    expect(report).toContain('| ❌ | Startup code | 1.40 MB | 1.15 MB | 250.0 KB over (21.7%) | +40.0% (v0.23.0) |');
    expect(report).toContain('#### ❌ Startup code\n\n- measured 1.40 MB, limit 1.15 MB');
    expect(report).toContain('- Investigate: look for a static import.');
    expect(report).toContain('  - react: a and b');
  });
  it.each<[GateReport | undefined]>([[undefined], [{ gates: [] }]])(
    'never calls gates good when they were not measured (%j)',
    (missing) => {
      const gateReports = [
        { name: 'Startup gates', report: gatesAt(1_010_000) },
        { name: 'Binary gates', report: missing },
      ];
      const report = renderReport(inputWith({ gateReports }));
      expect(report).toContain('## ❌');
      expect(report).toContain('**2 of 2 gates and 10 of 10 checks passed, with 1 of 2 gate groups not measured** for');
      expect(report).toContain('❌ **Binary gates** were not measured.');
    }
  );
  it('tells the check that failed from the others of its job', () => {
    const input = inputWith();
    input.jobs.lint = { result: 'failure' };
    input.records['checks-lint.json'] = {
      steps: { lint: 'success', typecheck: 'failure', audit: 'success', web: 'success' },
    };
    const report = renderReport(input);
    expect(report).toContain('## ❌');
    expect(report).toContain('| ✅ | Lint | success |');
    expect(report).toContain('| ❌ | Typecheck | failure |');
  });
  it('falls back to the result of the job when a runner died before it recorded anything', () => {
    const input = inputWith({ records: {} });
    input.jobs.test = { result: 'failure' };
    input.jobs.start = { result: 'skipped' };
    const report = renderReport(input);
    expect(report).toContain('| ❌ | Tests on macOS | failure |');
    expect(report).toContain('| ⚪ | Start all 5 binaries on their own system | skipped |');
    expect(report).toContain('| ✅ | Lint | success |');
  });
  it('is not good when a job failed in a step no row shows', () => {
    const input = inputWith();
    input.jobs.lint = { result: 'failure' };
    expect(renderReport(input)).toContain('## ❌');
  });
});

describe('the record of a job', () => {
  const steps = { tests: { outcome: 'failure', conclusion: 'failure', outputs: {} } };

  it('keeps only how each step ended, and the counts of the tests', () => {
    const junit =
      '<?xml version="1.0"?>\n<testsuites name="bun test" tests="12" assertions="9" failures="2" skipped="3" time="0.1">\n<testsuite tests="1" failures="0">';
    expect(recordOf(steps, junit)).toEqual({
      steps: { tests: 'failure' },
      tests: { total: 12, failed: 2, skipped: 3 },
    });
  });
  it('has no counts when the tests never got to write them', () => {
    expect(recordOf(steps).tests).toBeUndefined();
    expect(recordOf(steps, '').tests).toBeUndefined();
  });
  it('reads the counts this version of bun writes', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'favo-junit-'));
    try {
      const suite = `import { it } from 'bun:test'; it('a', () => {}); it.skip('b', () => {}); it('c', () => { throw 1; });`;
      await Bun.write(join(folder, 'a.test.ts'), suite);
      const command = [process.execPath, 'test', '--reporter=junit', '--reporter-outfile=junit.xml'];
      await Bun.spawn(command, { cwd: folder, stdout: 'ignore', stderr: 'ignore' }).exited;
      const { tests } = recordOf({}, await Bun.file(join(folder, 'junit.xml')).text());
      expect(tests).toEqual({ total: 3, failed: 1, skipped: 1 });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('writing the report in CI', () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'favo-report-'));
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  async function write(results: string) {
    const output = join(folder, `${results}.md`);
    const child = Bun.spawn(
      [process.execPath, join(import.meta.dir, 'pr-report.ts'), 'write', output, join(folder, results)],
      {
        env: {
          ...process.env,
          COMMIT: Commit,
          REPOSITORY_URL: RepositoryUrl,
          RUN_URL: RunUrl,
          JOBS: JSON.stringify(inputWith().jobs),
        },
      }
    );
    expect(await child.exited).toBe(0);
    return Bun.file(output).text();
  }

  it('puts together the files the jobs left', async () => {
    const { records } = inputWith();
    const files = { ...records, [SourceGatesFile]: gatesAt(1_000_000), [BinaryGatesFile]: gatesAt(1_000_000) };
    for (const [name, content] of Object.entries(files)) {
      await Bun.write(join(folder, 'results', name), JSON.stringify(content));
    }
    const report = await write('results');
    expect(report).toContain('## ✅ Quality report: all good');
    expect(report).toContain('1200 passed');
  });
  it('still writes one when a file was cut off, and counts what it held as missing', async () => {
    await Bun.write(join(folder, 'cut', SourceGatesFile), JSON.stringify(gatesAt(1_000_000)));
    await Bun.write(join(folder, 'cut', BinaryGatesFile), '{ "gates": [');
    await Bun.write(join(folder, 'cut', 'checks-lint.json'), '');
    const report = await write('cut');
    expect(report).toContain('**2 of 2 gates and 10 of 10 checks passed, with 1 of 2 gate groups not measured**');
    expect(report).toContain('❌ **Binary gates** were not measured.');
  });
  it('still writes one when no job left anything', async () => {
    const report = await write('nothing');
    expect(report).toContain('❌ **Startup, bundle and website gates** were not measured.');
    expect(report).toContain('❌ **Binary gates** were not measured.');
  });
});
