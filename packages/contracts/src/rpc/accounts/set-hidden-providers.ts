import { ProviderId } from '@favo/domain/providers/provider';
import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const setHiddenProviders = defineMethod({
  name: 'accounts.setHiddenProviders',
  routing: MethodRouting.machine,
  params: z.strictObject({
    account: z.string(),
    providers: z.array(z.enum(ProviderId)),
  }),
  result: z.array(z.enum(ProviderId)),
});
