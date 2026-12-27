export const Unit = {
  bytes: 'bytes',
  count: 'count',
} as const;
export type Unit = (typeof Unit)[keyof typeof Unit];

export type Budget = {
  id: string;
  name: string;
  unit: Unit;
  baseline: number;
  measuredAt: string;
  headroom: number;
  protects: string;
  investigate: string;
};

export type Measurement = { id: string; measured: number; details?: string[] };

export type GateResult = Budget & {
  measured: number;
  limit: number;
  isPassing: boolean;
  details: string[];
};

export type GateReport = { gates: GateResult[] };

const BudgetsFile = 'scripts/gates/budgets.ts';
const MaximumDetails = 20;

export function limitOf({ baseline, headroom }: Budget) {
  return Math.floor(baseline * (1 + headroom));
}

export function judge(budgets: Budget[], measurements: Measurement[]): GateResult[] {
  const unknown = measurements.find(({ id }) => !budgets.some((budget) => budget.id === id));
  if (unknown) throw new Error(`${unknown.id} was measured but has no budget in ${BudgetsFile}`);
  return budgets.map((budget) => {
    const measurement = measurements.find(({ id }) => id === budget.id);
    if (!measurement) throw new Error(`${budget.id} has a budget in ${BudgetsFile} but was not measured`);
    const { measured, details = [] } = measurement;
    if (!Number.isFinite(measured) || measured < 0) throw new Error(`${budget.id} measured ${measured}`);
    const limit = limitOf(budget);
    return { ...budget, measured, limit, isPassing: measured <= limit, details };
  });
}

export function formatAmount(value: number, unit: Unit) {
  if (unit === Unit.count) return String(value);
  const isUnderOneMegabyte = Math.abs(value) < 1_000_000;
  return isUnderOneMegabyte ? `${(value / 1_000).toFixed(1)} KB` : `${(value / 1_000_000).toFixed(2)} MB`;
}

export function roomOf({ limit, measured, unit }: GateResult) {
  const room = limit - measured;
  const amount = `${formatAmount(Math.abs(room), unit)} ${room < 0 ? 'over' : 'left'}`;
  return limit === 0 ? amount : `${amount} (${Math.abs((room / limit) * 100).toFixed(1)}%)`;
}

export function changeOf({ baseline, measured }: GateResult) {
  if (measured === baseline) return 'same';
  if (baseline === 0) return `+${measured}`;
  const percent = ((measured - baseline) / baseline) * 100;
  return `${percent < 0 ? '' : '+'}${percent.toFixed(1)}%`;
}

export function explainFailure(gate: GateResult) {
  const { baseline, details, headroom, id, investigate, limit, measured, measuredAt, protects, unit } = gate;
  const exact = unit === Unit.bytes ? ` (${measured} bytes, limit ${limit} bytes)` : '';
  const onPurpose =
    headroom === 0
      ? []
      : [
          `If you meant to: in ${BudgetsFile}, give ${id} the baseline ${measured} and the current version as measuredAt, and say why in the pull request.`,
        ];
  return [
    `measured ${formatAmount(measured, unit)}, limit ${formatAmount(limit, unit)}, ${roomOf(gate)}${exact}`,
    `baseline ${formatAmount(baseline, unit)} at ${measuredAt}, ${changeOf(gate)}`,
    `Protects: ${protects}`,
    `Investigate: ${investigate}`,
    ...onPurpose,
    ...details.slice(0, MaximumDetails).map((detail) => `- ${detail}`),
    ...(details.length > MaximumDetails ? [`- and ${details.length - MaximumDetails} more`] : []),
  ];
}

export function renderText(gates: GateResult[]) {
  const width = Math.max(...gates.map(({ name }) => name.length));
  const lines = gates.flatMap((gate) => {
    const amounts = `${formatAmount(gate.measured, gate.unit)} of ${formatAmount(gate.limit, gate.unit)}`;
    const line = `${gate.isPassing ? 'pass' : 'FAIL'}  ${gate.name.padEnd(width)}  ${amounts}, ${roomOf(gate)}`;
    return gate.isPassing ? [line] : [line, ...explainFailure(gate).map((detail) => `      ${detail}`)];
  });
  const failed = gates.filter(({ isPassing }) => !isPassing).length;
  const summary = failed === 0 ? `All ${gates.length} gates passed.` : `${failed} of ${gates.length} gates failed.`;
  return [...lines, '', summary].join('\n');
}
