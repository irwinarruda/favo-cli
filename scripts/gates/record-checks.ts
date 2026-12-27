export type TestCounts = { total: number; failed: number; skipped: number };
export type JobRecord = { steps: Record<string, string>; tests?: TestCounts };
type StepsContext = Record<string, { outcome: string }>;

export function recordOf(steps: StepsContext, junit?: string): JobRecord {
  const outcomes = Object.entries(steps).map(([id, { outcome }]) => [id, outcome]);
  return { steps: Object.fromEntries(outcomes), tests: junit === undefined ? undefined : countsOf(junit) };
}

function countsOf(junit: string): TestCounts | undefined {
  const [suites] = /<testsuites\s[^>]*>/.exec(junit) ?? [];
  if (!suites) return undefined;
  return {
    total: numberOf(suites, 'tests'),
    failed: numberOf(suites, 'failures'),
    skipped: numberOf(suites, 'skipped'),
  };
}

if (import.meta.main) {
  const [output, junitFile] = process.argv.slice(2);
  if (!output || !process.env.STEPS)
    throw new Error('Usage: STEPS=<json> bun record-checks.ts <output> [<junit file>]');
  const junit = junitFile ? Bun.file(junitFile) : undefined;
  const text = (await junit?.exists()) ? await junit?.text() : undefined;
  await Bun.write(output, JSON.stringify(recordOf(JSON.parse(process.env.STEPS), text)));
}

function numberOf(suites: string, name: string) {
  return Number(new RegExp(`\\s${name}="(\\d+)"`).exec(suites)?.[1] ?? 0);
}
