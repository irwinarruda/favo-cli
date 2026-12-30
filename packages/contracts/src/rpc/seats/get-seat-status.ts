import { defineMethod, MethodRouting } from '#contracts/rpc/method';
import { SeatStatus } from '#contracts/rpc/views';
import { SeatParams } from './seat-params';

export const getSeatStatus = defineMethod({
  name: 'seats.status',
  routing: MethodRouting.machine,
  params: SeatParams,
  result: SeatStatus,
});
