import type { TerminalAction, TerminalPlan } from '@favo/domain/terminal/terminal-plan';
import type { Machine } from '@/modules/comb/app/entities/Machine';
import type { Seat } from '@/modules/comb/app/entities/Seat';

export type ITerminalRepository = {
  plan(seat: Seat, action: TerminalAction, directory?: string, thread?: string): Promise<TerminalPlan>;
  planShell(machine: Machine): Promise<TerminalPlan>;
};
