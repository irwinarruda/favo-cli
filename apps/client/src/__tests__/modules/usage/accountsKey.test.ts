import { describe, expect, test } from 'bun:test';
import type { AccountView } from '@favo/contracts/rpc/views';
import { accountOf } from '@/__tests__/db';
import { Account } from '@/modules/comb/app/entities/Account';
import { accountsKeyOf } from '@/modules/usage/parsers/accountsKey';

function cellOf(machineId: string, overrides: Partial<AccountView> = {}) {
  return Account.fromJSON(machineId, { ...accountOf('/home/bee', 'work'), ...overrides });
}

describe('the key of the accounts', () => {
  test('stays the same through a login and a hidden provider', () => {
    const cell = cellOf('local');
    const answered = cell
      .withSeat('seat:local/work/claude', (seat) => seat.withStatus({ login: 'signedIn', problems: 0 }))
      .withHiddenProviders(['codex']);
    expect(accountsKeyOf([answered])).toBe(accountsKeyOf([cell]));
  });
  test('changes with the name, the shown name and the installed providers', () => {
    const { seats } = accountOf('/home/bee', 'work', { codex: { isInstalled: false } });
    const keys = [{}, { name: 'side' }, { displayName: 'side' }, { seats }].map((overrides) =>
      accountsKeyOf([cellOf('local', overrides)])
    );
    expect(new Set(keys).size).toBe(4);
  });
  test('changes with the order, because the last machine names a shared account', () => {
    const first = cellOf('local', { displayName: 'bee' });
    const last = cellOf('devbox', { displayName: 'wasp' });
    expect(accountsKeyOf([first, last])).not.toBe(accountsKeyOf([last, first]));
  });
  test('never mixes up two lists, whatever the shown names contain', () => {
    const cells = (...names: string[]) => accountsKeyOf(names.map((displayName) => cellOf('local', { displayName })));
    expect(cells('a\nwork', 'b')).not.toBe(cells('a', 'work\nb'));
    expect(cells('a","work', 'b')).not.toBe(cells('a', 'work","b'));
  });
});
