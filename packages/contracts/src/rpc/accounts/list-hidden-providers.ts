import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';
import { AccountHiddenProviders } from '#contracts/rpc/views';

export const listHiddenProviders = defineMethod({
  name: 'accounts.listHiddenProviders',
  routing: MethodRouting.machine,
  params: z.strictObject({}),
  result: z.array(AccountHiddenProviders),
});
