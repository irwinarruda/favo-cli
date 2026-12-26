import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const resolveAccount = defineMethod({
  name: 'accounts.resolve',
  routing: MethodRouting.machine,
  params: z.strictObject({ displayName: z.string() }),
  result: z.object({ account: z.string() }),
});
