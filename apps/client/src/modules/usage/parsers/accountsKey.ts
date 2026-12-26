import type { Account } from '@/modules/comb/app/entities/Account';

export function accountsKeyOf(accounts: Account[]) {
  return JSON.stringify(
    accounts.map(({ name, displayName, installedSeats }) => [
      name,
      displayName,
      installedSeats.map(({ provider }) => provider),
    ])
  );
}
