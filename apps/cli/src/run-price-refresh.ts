import { createRpcClient } from '@favo/contracts/rpc/client';
import { readTokenPrices } from '@favo/contracts/rpc/usage/read-token-prices';
import { createProductionServer } from '@favo/server/production';

export async function runPriceRefresh(env: Record<string, string | undefined>) {
  try {
    const server = createProductionServer(env);
    await createRpcClient(server.router).call(readTokenPrices, { models: [], isFresh: true });
    server.close();
  } catch {}
  return 0;
}
