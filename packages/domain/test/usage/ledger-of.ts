import type { ProviderId } from '#domain/providers/provider';
import {
  addTokenEntry,
  countedRowsOf,
  createTokenLedger,
  hourlyRowsOf,
  type TokenLedger,
  type TokenReading,
  tokenRowsOf,
} from '#domain/usage/token-usage';

export function hoursOf(ledger: TokenLedger, provider: ProviderId) {
  return hourlyRowsOf(countedRowsOf(tokenRowsOf(ledger, provider)));
}

export function ledgerOf(account: string, { entries, skipped }: TokenReading) {
  const ledger = createTokenLedger(account);
  for (const entry of entries) addTokenEntry(ledger, entry);
  ledger.skipped = skipped;
  return ledger;
}
