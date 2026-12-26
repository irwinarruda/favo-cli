import { normalizeHiddenProviders } from '@favo/domain/accounts/account';
import type { ProviderId } from '@favo/domain/providers/provider';
import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { ownValue } from '@favo/domain/shared/own-value';
import { mockDb } from '@/__tests__/db';
import { Account } from '@/modules/comb/app/entities/Account';
import { Machine } from '@/modules/comb/app/entities/Machine';
import type { Seat } from '@/modules/comb/app/entities/Seat';
import type { IFleetRepository } from '@/modules/comb/app/repositories/IFleetRepository';

export class TestFleetRepository implements IFleetRepository {
  async getMachines() {
    return mockDb.machines.map((machine) => Machine.fromJSON(machine));
  }

  async getMachineStatus(machine: Machine) {
    return mockDb.machineStatuses[machine.id] ?? { state: 'offline' as const };
  }

  async getAccounts(machine: Machine) {
    const accounts = mockDb.accounts[machine.id] ?? [];
    return accounts.map((account) => Account.fromJSON(machine.id, account));
  }

  async getHiddenProviders(machineId: string) {
    const failure = ownValue(mockDb.hiddenProviderFailures, machineId);
    if (failure) throw failure;
    const accounts = mockDb.accounts[machineId] ?? [];
    const stored = ownValue(mockDb.hiddenProviders, machineId) ?? {};
    return accounts.flatMap(({ name }) => {
      const providers = normalizeHiddenProviders(ownValue(stored, name) ?? []);
      return providers.length > 0 ? [{ account: name, providers }] : [];
    });
  }

  async setHiddenProviders(account: Account, providers: ProviderId[]) {
    await mockDb.hiddenProviderSaveHold;
    const failure = ownValue(mockDb.hiddenProviderFailures, account.machineId);
    if (failure) throw failure;
    const accounts = mockDb.accounts[account.machineId] ?? [];
    if (!accounts.some((candidate) => candidate.name === account.name)) {
      throw new DomainError(DomainErrorCode.accountNotFound, `No account named "${account.name}".`);
    }
    const normalized = normalizeHiddenProviders(providers);
    const current = ownValue(mockDb.hiddenProviders, account.machineId) ?? {};
    const entries = Object.entries(current).filter(([name]) => name !== account.name);
    if (normalized.length > 0) entries.push([account.name, normalized]);
    if (entries.length > 0) mockDb.hiddenProviders[account.machineId] = Object.fromEntries(entries);
    else delete mockDb.hiddenProviders[account.machineId];
    return normalized;
  }

  async getSeatStatus(seat: Seat) {
    await mockDb.seatStatusHold;
    return mockDb.seatStatuses[seat.key] ?? { login: 'signedOut' as const, problems: 0 };
  }

  async inspectSeat() {
    return mockDb.inspection;
  }

  async provisionSeat(seat: Seat) {
    mockDb.provisioned.push(seat.key);
  }

  async repairMachine(machineId: string) {
    mockDb.repaired.push(machineId);
    return mockDb.repairedLinks;
  }

  async createAccount(machineId: string, name: string) {
    const accounts = mockDb.accounts[machineId] ?? [];
    if (accounts.some((account) => account.name === name)) {
      throw new DomainError(DomainErrorCode.accountExists, `"${name}" already exists.`);
    }
    const [template] = accounts;
    const seats = (template?.seats ?? []).map((seat) => ({ ...seat, account: name, isProvisioned: false }));
    accounts.push({ name, displayName: name, isPersonal: false, seats });
    mockDb.accounts[machineId] = accounts;
  }

  async renameAccount(account: Account, newName: string) {
    const accounts = mockDb.accounts[account.machineId] ?? [];
    if (accounts.some((candidate) => candidate.displayName === newName && candidate.name !== account.name)) {
      throw new DomainError(DomainErrorCode.accountExists, `"${newName}" already exists.`);
    }
    mockDb.accounts[account.machineId] = accounts.map((candidate) =>
      candidate.name === account.name ? { ...candidate, displayName: newName } : candidate
    );
  }

  async removeAccount(account: Account) {
    const accounts = mockDb.accounts[account.machineId] ?? [];
    mockDb.accounts[account.machineId] = accounts.filter((candidate) => candidate.name !== account.name);
    const hidden = ownValue(mockDb.hiddenProviders, account.machineId);
    if (hidden) {
      const entries = Object.entries(hidden).filter(([name]) => name !== account.name);
      if (entries.length > 0) mockDb.hiddenProviders[account.machineId] = Object.fromEntries(entries);
      else delete mockDb.hiddenProviders[account.machineId];
    }
    return `/trash/${account.name}`;
  }
}
