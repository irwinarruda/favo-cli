import { toggleHiddenProvider } from '@favo/domain/accounts/account';
import type { ProviderId } from '@favo/domain/providers/provider';
import { compute } from '@/libs/zustand';
import type { Account } from '@/modules/comb/app/entities/Account';
import type { Machine } from '@/modules/comb/app/entities/Machine';
import type { Seat } from '@/modules/comb/app/entities/Seat';
import { container } from '@/shared/container';
import type { ServiceCreator } from '@/shared/stores/app';

export type HiddenProviderRow = { index: number; account: Account; seat: Seat; isHidden: boolean };
export type HiddenProviderGroup = { account: Account; rows: HiddenProviderRow[] };

export type ProviderVisibilityService = {
  isHiddenProvidersOpen: boolean;
  hiddenProvidersMachineId?: string;
  hiddenProvidersCursor: number;
  canHideProviders: boolean;
  hiddenProviderMachine?: Machine;
  hiddenProviderGroups: HiddenProviderGroup[];
  hiddenProviderRows: HiddenProviderRow[];
  openHiddenProviders(focusAccount?: Account): void;
  closeHiddenProviders(): void;
  moveHiddenProvidersCursor(delta: number): void;
  toggleHiddenProviderAt(index?: number): Promise<void>;
  showAllProvidersOnModalMachine(): Promise<void>;
  hideSelectedSeat(): Promise<void>;
};

export const createProviderVisibilityService: ServiceCreator<ProviderVisibilityService> = (set, get) => {
  const saveQueues = new Map<string, Promise<void>>();
  const confirmed = new Map<string, ProviderId[]>();
  const generations = new Map<string, number>();

  function saveHiddenProviders(account: Account, next: ProviderId[]) {
    const key = account.key;
    if (!confirmed.has(key)) confirmed.set(key, account.hiddenProviders);
    const generation = (generations.get(key) ?? 0) + 1;
    generations.set(key, generation);
    get().updateAccount(key, (current) => current.withHiddenProviders(next));
    const previous = saveQueues.get(key) ?? Promise.resolve();
    const run = previous
      .then(async () => {
        const fleetRepository = container.get('IFleetRepository');
        const saved = await fleetRepository.setHiddenProviders(account, next);
        confirmed.set(key, saved);
        if (generations.get(key) === generation) {
          get().updateAccount(key, (current) => current.withHiddenProviders(saved));
          confirmed.delete(key);
        }
      })
      .catch((error) => {
        if (generations.get(key) === generation) {
          const fallback = confirmed.get(key) ?? [];
          get().updateAccount(key, (current) => current.withHiddenProviders(fallback));
          confirmed.delete(key);
        }
        throw error;
      });
    const tracked = run
      .then(
        () => undefined,
        () => undefined
      )
      .then(() => {
        if (saveQueues.get(key) === tracked) saveQueues.delete(key);
      });
    saveQueues.set(key, tracked);
    return run;
  }

  return {
    ...compute(get, (state) => {
      const { machines, accounts, machinesWithoutHiddenProviders, selectedMachine, hiddenProvidersMachineId } = state;
      const selectedHasProviders =
        !!selectedMachine?.isOnline &&
        !machinesWithoutHiddenProviders.includes(selectedMachine.id) &&
        accounts.some((account) => account.machineId === selectedMachine.id && account.installedSeats.length > 0);
      const hiddenProviderGroups = hiddenProvidersMachineId ? _groupsOf(accounts, hiddenProvidersMachineId) : [];
      return {
        canHideProviders: selectedHasProviders,
        hiddenProviderMachine: machines.find((machine) => machine.id === hiddenProvidersMachineId),
        hiddenProviderGroups,
        hiddenProviderRows: hiddenProviderGroups.flatMap((group) => group.rows),
      };
    }),
    isHiddenProvidersOpen: false,
    hiddenProvidersMachineId: undefined,
    hiddenProvidersCursor: 0,
    openHiddenProviders(focusAccount) {
      const { machines, accounts, machinesWithoutHiddenProviders, selectedMachine, selectedAccount, selectedSeat } =
        get();
      const machineId = focusAccount?.machineId ?? selectedMachine?.id;
      const machine = machines.find((candidate) => candidate.id === machineId);
      if (!machine?.isOnline || machinesWithoutHiddenProviders.includes(machine.id)) return;
      const rows = _groupsOf(accounts, machine.id).flatMap((group) => group.rows);
      if (rows.length === 0) return;
      const cursor = _initialCursor(rows, focusAccount, selectedAccount, selectedSeat);
      set({ isHiddenProvidersOpen: true, hiddenProvidersMachineId: machine.id, hiddenProvidersCursor: cursor });
    },
    closeHiddenProviders() {
      set({ isHiddenProvidersOpen: false, hiddenProvidersMachineId: undefined });
    },
    moveHiddenProvidersCursor(delta) {
      const last = get().hiddenProviderRows.length - 1;
      if (last < 0) return;
      set((state) => ({ hiddenProvidersCursor: Math.max(0, Math.min(last, state.hiddenProvidersCursor + delta)) }));
    },
    async toggleHiddenProviderAt(index) {
      let previousRowKey: string | undefined;
      let nextRowKey: string | undefined;
      let restoredSeat: Seat | undefined;
      try {
        const { hiddenProviderRows, hiddenProvidersCursor, selectedRow, selectedSeat, selectRow } = get();
        const last = hiddenProviderRows.length - 1;
        if (last < 0) return;
        const cursor = Math.max(0, Math.min(last, index ?? hiddenProvidersCursor));
        const row = hiddenProviderRows[cursor];
        if (!row) return;
        set({ hiddenProvidersCursor: cursor });
        const account = get().accounts.find((candidate) => candidate.key === row.account.key);
        if (!account) return;
        const wasHidden = account.isProviderHidden(row.seat.provider);
        const nextHidden = toggleHiddenProvider(account.hiddenProviders, row.seat.provider);
        if (!wasHidden && selectedSeat?.key === row.seat.key) {
          previousRowKey = selectedSeat.key;
          nextRowKey = _nextRowAfterHiding(account, row.seat);
          selectRow(nextRowKey);
        } else if (wasHidden && selectedRow?.key === account.emptyRowKey) {
          previousRowKey = account.emptyRowKey;
          nextRowKey = row.seat.key;
          selectRow(nextRowKey);
        }
        await saveHiddenProviders(account, nextHidden);
        if (wasHidden) restoredSeat = row.seat;
      } catch (error) {
        if (previousRowKey && get().selectedRowKey === nextRowKey) get().selectRow(previousRowKey);
        throw error;
      }
      if (restoredSeat) await _refreshQuietly(get().refreshSeat, restoredSeat);
    },
    async showAllProvidersOnModalMachine() {
      let previousRowKey: string | undefined;
      let nextRowKey: string | undefined;
      let restored: Seat[] = [];
      try {
        const { hiddenProviderGroups, selectedRow, selectRow } = get();
        const targets = hiddenProviderGroups
          .map(({ account }) => account)
          .filter((account) => account.hiddenProviders.length > 0);
        if (targets.length === 0) return;
        restored = targets.flatMap((account) => account.hiddenSeats);
        for (const account of targets) {
          if (selectedRow?.key === account.emptyRowKey && account.hiddenSeats[0]) {
            previousRowKey = account.emptyRowKey;
            nextRowKey = account.hiddenSeats[0].key;
            selectRow(nextRowKey);
          }
        }
        await Promise.all(targets.map((account) => saveHiddenProviders(account, [])));
      } catch (error) {
        if (previousRowKey && get().selectedRowKey === nextRowKey) get().selectRow(previousRowKey);
        throw error;
      }
      await Promise.all(restored.map((seat) => _refreshQuietly(get().refreshSeat, seat)));
    },
    async hideSelectedSeat() {
      let previousRowKey: string | undefined;
      let nextRowKey: string | undefined;
      try {
        const { selectedSeat, selectedAccount, canHideProviders, selectRow, showToast } = get();
        if (!selectedSeat || !selectedAccount || !canHideProviders) return;
        if (selectedAccount.isProviderHidden(selectedSeat.provider)) return;
        previousRowKey = selectedSeat.key;
        nextRowKey = _nextRowAfterHiding(selectedAccount, selectedSeat);
        const nextHidden = toggleHiddenProvider(selectedAccount.hiddenProviders, selectedSeat.provider);
        selectRow(nextRowKey);
        await saveHiddenProviders(selectedAccount, nextHidden);
        showToast(`Hid ${selectedSeat.label} in ${selectedAccount.displayName}. Press f to bring it back.`);
      } catch (error) {
        if (previousRowKey && get().selectedRowKey === nextRowKey) get().selectRow(previousRowKey);
        throw error;
      }
    },
  };
};

async function _refreshQuietly(refreshSeat: (seat: Seat) => Promise<void>, seat: Seat) {
  try {
    await refreshSeat(seat);
  } catch {
    return undefined;
  }
}

function _groupsOf(accounts: Account[], machineId: string): HiddenProviderGroup[] {
  let index = 0;
  return accounts
    .filter((account) => account.machineId === machineId && account.installedSeats.length > 0)
    .map((account) => ({
      account,
      rows: account.installedSeats.map((seat) => ({
        index: index++,
        account,
        seat,
        isHidden: account.isProviderHidden(seat.provider),
      })),
    }));
}

function _initialCursor(
  rows: HiddenProviderRow[],
  focusAccount?: Account,
  selectedAccount?: Account,
  selectedSeat?: Seat
) {
  if (focusAccount) {
    const firstHidden = rows.findIndex((row) => row.account.key === focusAccount.key && row.isHidden);
    if (firstHidden >= 0) return firstHidden;
    const firstSeat = rows.findIndex((row) => row.account.key === focusAccount.key);
    return Math.max(0, firstSeat);
  }
  if (selectedSeat) {
    const exact = rows.findIndex((row) => row.seat.key === selectedSeat.key);
    if (exact >= 0) return exact;
  }
  if (selectedAccount) {
    const firstHidden = rows.findIndex((row) => row.account.key === selectedAccount.key && row.isHidden);
    if (firstHidden >= 0) return firstHidden;
    const firstSeat = rows.findIndex((row) => row.account.key === selectedAccount.key);
    if (firstSeat >= 0) return firstSeat;
  }
  return 0;
}

function _nextRowAfterHiding(account: Account, seat: Seat) {
  const visible = account.visibleSeats;
  const index = visible.findIndex((candidate) => candidate.key === seat.key);
  const remaining = visible.filter((candidate) => candidate.key !== seat.key);
  return remaining[Math.min(Math.max(index, 0), remaining.length - 1)]?.key ?? account.emptyRowKey;
}
