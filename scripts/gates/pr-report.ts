import { join } from 'node:path';
import { BinaryGatesFile, Checks, renderReport, SourceGatesFile } from './quality-report';
import { type PostOutcome, postReport } from './report-comment';

const Messages: Record<PostOutcome, string> = {
  created: 'Added the quality report to the pull request.',
  updated: 'Updated the quality report on the pull request.',
  superseded: 'A newer push replaced this one, so its own run will report.',
  notAllowed:
    '::notice::This run may not comment on the pull request, as on one from a fork. The report is in the run summary.',
  unavailable: '::warning::GitHub did not take the comment. The report is in the run summary.',
};
const [action, file, folder = ''] = process.argv.slice(2);
if (!file || (action !== 'write' && action !== 'post')) {
  throw new Error('Usage: bun scripts/gates/pr-report.ts write <report file> <results folder> | post <report file>');
}
if (action === 'write') await Bun.write(file, await writtenReport());
else console.log(Messages[await postReport({ ...commentSettings(), body: await Bun.file(file).text() })]);

async function writtenReport() {
  const recordFiles = [...new Set(Checks.flatMap(({ record }) => record ?? []))];
  const records = await Promise.all(recordFiles.map(async (name) => [name, await readResult(name)]));
  return renderReport({
    commit: variable('COMMIT'),
    repositoryUrl: variable('REPOSITORY_URL'),
    runUrl: variable('RUN_URL'),
    jobs: JSON.parse(variable('JOBS')),
    records: Object.fromEntries(records),
    gateReports: [
      { name: 'Startup, bundle and website gates', report: await readResult(SourceGatesFile) },
      { name: 'Binary gates', report: await readResult(BinaryGatesFile) },
    ],
  });
}

function commentSettings() {
  return {
    apiUrl: variable('GITHUB_API_URL'),
    repository: variable('GITHUB_REPOSITORY'),
    pullRequest: variable('PULL_REQUEST'),
    commit: variable('COMMIT'),
    token: variable('GH_TOKEN'),
  };
}

async function readResult(name: string) {
  try {
    const result = Bun.file(join(folder, name));
    return (await result.exists()) ? await result.json() : undefined;
  } catch (error) {
    console.log(`::warning::${name} could not be read, so it counts as missing: ${(error as Error).message}`);
    return undefined;
  }
}

function variable(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
