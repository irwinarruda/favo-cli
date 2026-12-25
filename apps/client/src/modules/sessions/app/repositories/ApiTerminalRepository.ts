import type { RpcClient } from '@favo/contracts/rpc/client';
import { planShell } from '@favo/contracts/rpc/terminal/plan-shell';
import { planTerminal } from '@favo/contracts/rpc/terminal/plan-terminal';
import type { TerminalAction } from '@favo/domain/terminal/terminal-plan';
import type { Machine } from '@/modules/comb/app/entities/Machine';
import type { Seat } from '@/modules/comb/app/entities/Seat';
import type { ITerminalRepository } from '@/modules/sessions/app/repositories/ITerminalRepository';

export class ApiTerminalRepository implements ITerminalRepository {
  constructor(private readonly client: RpcClient) {}

  plan(seat: Seat, action: TerminalAction, directory?: string, thread?: string) {
    return this.client.call(planTerminal, {
      machineId: seat.machineId,
      action,
      account: seat.account,
      provider: seat.provider,
      args: [],
      directory,
      thread,
    });
  }

  planShell(machine: Machine) {
    return this.client.call(planShell, { machineId: machine.id });
  }
}
