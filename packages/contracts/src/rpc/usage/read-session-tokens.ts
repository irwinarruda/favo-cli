import { MachineTokenUsage } from '@favo/domain/usage/token-usage';
import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const readSessionTokens = defineMethod({
  name: 'usage.sessionTokens',
  routing: MethodRouting.machine,
  params: z.strictObject({ isFresh: z.boolean() }),
  result: MachineTokenUsage,
});
