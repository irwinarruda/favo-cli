import { defineMethod, MethodRouting } from '#contracts/rpc/method';
import { SeatInspection } from '#contracts/rpc/views';
import { SeatParams } from './seat-params';

export const inspectSeat = defineMethod({
  name: 'seats.inspect',
  routing: MethodRouting.machine,
  params: SeatParams,
  result: SeatInspection,
});
