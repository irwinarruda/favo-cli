import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const refreshTokenPrices = defineMethod({
  name: 'usage.refreshPrices',
  routing: MethodRouting.hub,
  params: z.strictObject({}),
  result: z.strictObject({}),
});
