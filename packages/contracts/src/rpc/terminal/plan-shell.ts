import { TerminalPlan } from '@favo/domain/terminal/terminal-plan';
import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const PlanShellParams = z.strictObject({
  machineId: z.string().optional(),
});
export type PlanShellParams = z.infer<typeof PlanShellParams>;

export const planShell = defineMethod({
  name: 'terminal.planShell',
  routing: MethodRouting.hub,
  params: PlanShellParams,
  result: TerminalPlan,
});
