import { defineMethod, MethodRouting } from '#contracts/rpc/method';
import { SeatRepair } from '#contracts/rpc/views';
import { SeatParams } from './seat-params';

export const provisionSeat = defineMethod({
  name: 'seats.provision',
  routing: MethodRouting.machine,
  params: SeatParams,
  result: SeatRepair,
});
