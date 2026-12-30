import type { AccountHiddenProviders } from '@favo/contracts/rpc/views';
import { isOlderFavoError, orderMachines } from '@favo/domain/machines/machine';
import { computeFrom } from '@/libs/zustand';
import type { Account } from '@/modules/comb/app/entities/Account';
import type { Machine } from '@/modules/comb/app/entities/Machine';
import type { Seat } from '@/modules/comb/app/entities/Seat';
import { MachinePresence } from '@/modules/comb/app/enums/MachinePresence';
import type { IFleetRepository } from '@/modules/comb/app/repositories/IFleetRepository';
import { container } from '@/shared/container';
import type { AppService, ServiceCreator, SetOwn } from '@/shared/stores/app';

export type CombRow = { key: string; machineId: string; seat?: Seat; account?: Account };
export type FleetSummary = { machines: number; accounts: number; signedIn: number };

export type FleetService = {
  machines: Machine[];
  accounts: Account[];
  machinesWithoutHiddenProviders: string[];
  isFleetLoading: boolean;
  combRows: CombRow[];
  fleetSummary: FleetSummary;
  hasMachinesBehind: boolean;
  loadFleet(): Promise<void>;
  refreshMachine(machineId: string): Promise<void>;
  loadMachine(machine: Machine): Promise<void>;
  refreshSeat(seat: Seat): Promise<void>;
  updateSeat(key: string, change: (seat: Seat) => Seat): void;
  updateAccount(key: string, change: (account: Account) => Account): void;
  setMachinePresence(machineId: string, presence: MachinePresence, message?: string): void;
  arrangeMachines(ids: string[]): void;
};

export const createFleetService: ServiceCreator<FleetService> = (set, get) => ({
  ...computeFrom(
    get,
    (state) => [state.machines, state.accounts] as const,
    (state) => ({
      combRows: _rowsOf(state.machines, state.accounts),
      fleetSummary: _summaryOf(state.machines, state.accounts),
      hasMachinesBehind: state.machines.some((machine) => machine.canUpdate),
    })
  ),
  machines: [],
  accounts: [],
  machinesWithoutHiddenProviders: [],
  isFleetLoading: false,
  async loadFleet() {
    try {
      set({ isFleetLoading: true });
      const fleetRepository = container.get('IFleetRepository');
      const machines = await fleetRepository.getMachines();
      const { machineMove, cancelMachineMove } = get();
      if (!machines.some(({ id }) => id === machineMove?.machineId)) cancelMachineMove();
      set((state) => ({
        machines: state.machineMove ? orderMachines(machines, _idsOf(state.machines)) : machines,
      }));
      const { loadUsageView, refreshMachine, preloadLimits, preloadTokens, preloadProviderClis } = get();
      void loadUsageView().catch(() => undefined);
      await Promise.all(
        machines.map(async (machine) => {
          await refreshMachine(machine.id);
          void preloadLimits(machine.id);
          void preloadTokens(machine.id).catch(() => undefined);
          void preloadProviderClis(machine.id);
        })
      );
    } finally {
      set({ isFleetLoading: false });
    }
  },
  async refreshMachine(machineId) {
    const { machines, loadMachine } = get();
    const machine = machines.find((candidate) => candidate.id === machineId);
    if (machine) await loadMachine(machine);
  },
  async loadMachine(machine) {
    const { setMachinePresence, loadDesktopApps } = get();
    const machineId = machine.id;
    setMachinePresence(machineId, MachinePresence.connecting);
    const fleetRepository = container.get('IFleetRepository');
    const status = await fleetRepository.getMachineStatus(machine);
    const refreshed = machine.withStatus(status);
    set((state) => ({ machines: state.machines.map((item) => (item.id === machineId ? refreshed : item)) }));
    await Promise.all([_loadSeats(set, get, refreshed), refreshed.isOnline ? loadDesktopApps(machineId) : undefined]);
  },
  async refreshSeat(seat) {
    const { updateSeat, loadAppLogin } = get();
    const fleetRepository = container.get('IFleetRepository');
    const status = await fleetRepository.getSeatStatus(seat);
    updateSeat(seat.key, (current) => current.withStatus(status));
    await loadAppLogin(seat);
  },
  updateSeat(key, change) {
    set((state) => ({ accounts: state.accounts.map((account) => account.withSeat(key, change)) }));
  },
  updateAccount(key, change) {
    set((state) => ({ accounts: state.accounts.map((account) => (account.key === key ? change(account) : account)) }));
  },
  setMachinePresence(machineId, presence, message) {
    set((state) => ({
      machines: state.machines.map((machine) =>
        machine.id === machineId ? machine.withPresence(presence, message) : machine
      ),
    }));
  },
  arrangeMachines(ids) {
    set((state) => {
      const machines = orderMachines(state.machines, ids);
      return { machines, accounts: _inMachineOrder(machines, state.accounts) };
    });
  },
});

async function _loadSeats(set: SetOwn<FleetService>, get: () => AppService, machine: Machine) {
  const machineId = machine.id;
  if (!machine.isOnline) {
    set((state) => ({ accounts: _mergeAccounts(state.machines, state.accounts, machineId, []) }));
    return;
  }
  const fleetRepository = container.get('IFleetRepository');
  const [loaded, hidden] = await Promise.all([
    fleetRepository.getAccounts(machine),
    _hiddenProvidersOn(fleetRepository, machineId),
  ]);
  const accounts = _withHiddenProviders(loaded, hidden.entries);
  set((state) => ({
    accounts: _mergeAccounts(state.machines, state.accounts, machineId, accounts),
    machinesWithoutHiddenProviders: _withoutSupport(
      state.machinesWithoutHiddenProviders,
      machineId,
      hidden.isSupported
    ),
  }));
  const { refreshSeat } = get();
  const seats = accounts.flatMap((account) => account.visibleSeats);
  await Promise.all(seats.map((seat) => refreshSeat(seat)));
}

function _idsOf(machines: Machine[]) {
  return machines.map((machine) => machine.id);
}

async function _hiddenProvidersOn(fleetRepository: IFleetRepository, machineId: string) {
  try {
    return { entries: await fleetRepository.getHiddenProviders(machineId), isSupported: true };
  } catch (error) {
    if (isOlderFavoError(error)) return { entries: [], isSupported: false };
    throw error;
  }
}

function _withHiddenProviders(accounts: Account[], hidden: AccountHiddenProviders[]) {
  const byAccount = new Map(hidden.map(({ account, providers }) => [account, providers]));
  return accounts.map((account) => account.withHiddenProviders(byAccount.get(account.name) ?? []));
}

function _withoutSupport(machinesWithout: string[], machineId: string, isSupported: boolean) {
  if (isSupported) return machinesWithout.filter((id) => id !== machineId);
  return [...new Set([...machinesWithout, machineId])];
}

function _rowsOf(machines: Machine[], accounts: Account[]) {
  return machines.flatMap<CombRow>((machine) => {
    const rows = accounts
      .filter((account) => account.machineId === machine.id)
      .flatMap<CombRow>((account) => {
        const visible = account.visibleSeats;
        if (visible.length > 0) {
          return visible.map((seat) => ({ key: seat.key, machineId: machine.id, seat, account }));
        }
        if (account.hiddenSeats.length > 0) return [{ key: account.emptyRowKey, machineId: machine.id, account }];
        return [];
      });
    if (rows.length === 0) return [{ key: `machine:${machine.id}`, machineId: machine.id }];
    return rows;
  });
}

function _summaryOf(machines: Machine[], accounts: Account[]): FleetSummary {
  const signedIn = accounts.reduce((total, account) => total + account.signedInCount, 0);
  return { machines: machines.length, accounts: accounts.length, signedIn };
}

function _mergeAccounts(machines: Machine[], current: Account[], machineId: string, next: Account[]) {
  const others = current.filter((account) => account.machineId !== machineId);
  return _inMachineOrder(machines, [...others, ...next]);
}

function _inMachineOrder(machines: Machine[], accounts: Account[]) {
  const order = _idsOf(machines);
  return accounts.toSorted((left, right) => order.indexOf(left.machineId) - order.indexOf(right.machineId));
}
