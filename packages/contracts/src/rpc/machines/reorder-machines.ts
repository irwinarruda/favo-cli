import { z } from 'zod';
import { defineMethod, MethodRouting } from '#contracts/rpc/method';

export const reorderMachines = defineMethod({
  name: 'machines.reorder',
  routing: MethodRouting.hub,
  params: z.strictObject({ ids: z.array(z.string()) }),
  result: z.strictObject({}),
});
