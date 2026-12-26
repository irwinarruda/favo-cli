import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const replaceFavo = defineMethod({
  name: 'updates.replaceFavo',
  routing: MethodRouting.hub,
  params: z.strictObject({}),
  result: z.strictObject({ version: z.string() }),
});
