import { addTokenEntry, createTokenLedger, type TokenReading } from '#domain/usage/token-usage';

export function ledgerOf(account: string, { entries, skipped }: TokenReading) {
  const ledger = createTokenLedger(account);
  for (const entry of entries) addTokenEntry(ledger, entry);
  ledger.skipped = skipped;
  return ledger;
}
