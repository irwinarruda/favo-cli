import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { BinaryGatesFile, Checks, SourceGatesFile } from './quality-report';

type Step = {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  uses?: string;
  with?: Record<string, string | number | boolean>;
};
type Job = {
  needs?: string[];
  if?: string;
  permissions?: Record<string, string>;
  strategy?: { matrix: { os?: string[] } };
  steps: Step[];
};

const Workflow = join(import.meta.dir, '../../.github/workflows/ci.yml');
const { jobs, permissions } = Bun.YAML.parse(await Bun.file(Workflow).text()) as {
  jobs: Record<string, Job>;
  permissions: Record<string, string>;
};
const { 'pr-report': reportJob, ...checkJobs } = jobs;
const RanFarEnough = `\${{ !cancelled() && steps.bun.outcome == 'success' }}`;

describe('the CI workflow', () => {
  it('waits for every other job before it reports, and reports when one failed but not when the run was cancelled', () => {
    expect(reportJob!.needs!.toSorted()).toEqual(Object.keys(checkJobs).sort());
    expect(reportJob!.if).toBe(`\${{ !cancelled() && github.event_name == 'pull_request' }}`);
  });
  it('shows a check from every job', () => {
    expect([...new Set(Checks.map(({ job }) => job))].sort()).toEqual(Object.keys(checkJobs).sort());
  });
  it('gives the right to write to a pull request to the report alone', () => {
    expect(permissions).toEqual({ contents: 'read' });
    expect(reportJob!.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
    expect(Object.values(checkJobs).filter((job) => job.permissions)).toEqual([]);
  });
  it('hands the token only to the step that posts, which a fork skips', () => {
    const holders = reportJob!.steps.filter((step) => JSON.stringify(step).includes('github.token'));
    expect(holders.map(({ name }) => name)).toEqual(['Comment on the pull request']);
    expect(holders[0]!.if).toBe('github.event.pull_request.head.repo.full_name == github.repository');
  });
  it.each(Checks.filter(({ record }) => record))(
    'records $name where the report looks for it',
    ({ job, record, step }) => {
      const { steps, strategy } = checkJobs[job]!;
      const recording = steps.find(({ run }) => run?.includes('record-checks.ts'));
      const systems = strategy?.matrix.os ?? [''];
      const written = systems.map((os) => recording!.run!.replace(/\$\{\{ matrix\.os \}\}/, os));
      expect(steps.map(({ id }) => id)).toContain(step);
      expect(recording!.if).toBe(RanFarEnough);
      expect(steps.find(({ id }) => id === 'bun')!.uses).toStartWith('oven-sh/setup-bun@');
      expect(written.some((run) => run.includes(`"dist/quality/${record}"`))).toBe(true);
    }
  );
  it('uploads what a job recorded even when one of its steps failed, and again when the job is run again', () => {
    const uploads = Object.values(checkJobs).flatMap(({ steps }) =>
      steps.filter(({ uses }) => uses?.startsWith('actions/upload-artifact@'))
    );
    const results = uploads.filter((step) => String(step.with!.name).startsWith('quality-'));
    expect(results.map((step) => step.if)).toEqual([RanFarEnough, RanFarEnough, RanFarEnough]);
    expect(uploads.filter((step) => step.with!.overwrite !== true)).toEqual([]);
  });
  it('writes both gate reports where the report looks for them, the binaries of every system included', () => {
    const runs = (job: string) => checkJobs[job]!.steps.map(({ run }) => run);
    expect(runs('lint')).toContain(`bun run gates --json dist/quality/${SourceGatesFile}`);
    expect(runs('build')).toContain(`bun run gates:binaries --all --json dist/quality/${BinaryGatesFile}`);
  });
});
