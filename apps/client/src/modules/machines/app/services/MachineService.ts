import type { DiscoveredMachine } from '@favo/contracts/rpc/machines/discover-machines';
import type { Machine } from '@/modules/comb/app/entities/Machine';
import { MachinePresence } from '@/modules/comb/app/enums/MachinePresence';
import { ToastKind } from '@/shared/app/services/ToastService';
import { container } from '@/shared/container';
import type { AppService, ServiceCreator } from '@/shared/stores/app';

export type MachineMove = { machineId: string; orderBefore: string[] };

export type MachineService = {
  isAddMachineOpen: boolean;
  isJoiningMachine: boolean;
  discoveredMachines: DiscoveredMachine[];
  addMachineError?: string;
  machineMove?: MachineMove;
  isSavingMachineOrder: boolean;
  openAddMachine(): Promise<void>;
  closeAddMachine(): void;
  submitAddMachine(target: string): Promise<void>;
  installSelectedMachine(): Promise<void>;
  updateAllMachines(): Promise<void>;
  forgetSelectedMachine(): Promise<void>;
  startMachineMove(): void;
  shiftMovingMachine(delta: number): void;
  saveMachineMove(): Promise<void>;
  cancelMachineMove(): void;
};

export const createMachineService: ServiceCreator<MachineService> = (set, get) => ({
  isAddMachineOpen: false,
  isJoiningMachine: false,
  discoveredMachines: [],
  addMachineError: undefined,
  machineMove: undefined,
  isSavingMachineOrder: false,
  async openAddMachine() {
    set({ isAddMachineOpen: true, addMachineError: undefined, discoveredMachines: [] });
    const machineRepository = container.get('IMachineRepository');
    set({ discoveredMachines: await machineRepository.discover() });
  },
  closeAddMachine() {
    set({ isAddMachineOpen: false, addMachineError: undefined });
  },
  async submitAddMachine(target) {
    try {
      const { loadFleet, closeAddMachine, showToast } = get();
      set({ isJoiningMachine: true, addMachineError: undefined });
      const machineRepository = container.get('IMachineRepository');
      const machine = await machineRepository.add(target);
      await machineRepository.install(machine.id);
      await loadFleet();
      closeAddMachine();
      showToast(`${machine.name} joined the comb.`);
    } catch (error) {
      set({ addMachineError: _messageOf(error) });
    } finally {
      set({ isJoiningMachine: false });
    }
  },
  async installSelectedMachine() {
    const { selectedMachine, showToast } = get();
    if (!selectedMachine?.canInstall) return;
    try {
      const version = await _installMachine(get, selectedMachine);
      showToast(`favo ${version} is running on ${selectedMachine.name}.`);
    } catch (error) {
      showToast(_messageOf(error), ToastKind.error);
    }
  },
  async updateAllMachines() {
    const { machines, showToast } = get();
    const behind = machines.filter((machine) => machine.canUpdate);
    if (behind.length === 0) return;
    const results = await Promise.allSettled(behind.map((machine) => _installMachine(get, machine)));
    const failure = results.find((result) => result.status === 'rejected');
    const installed = results.flatMap((result, index) =>
      result.status === 'fulfilled' ? [{ version: result.value, name: behind[index]!.name }] : []
    );
    if (failure) showToast(_messageOf(failure.reason), ToastKind.error);
    else showToast(`favo ${installed[0]!.version} is running on ${installed.map(({ name }) => name).join(', ')}.`);
  },
  async forgetSelectedMachine() {
    const { selectedMachine, loadFleet, showToast } = get();
    if (!selectedMachine || selectedMachine.isLocal) return;
    const machineRepository = container.get('IMachineRepository');
    await machineRepository.remove(selectedMachine.id);
    await loadFleet();
    showToast(`Forgot ${selectedMachine.name}. favo stays installed there.`);
  },
  startMachineMove() {
    const { machines, selectedMachine, selectedRow, isDesktopAppBusy, selectRow } = get();
    if (!selectedMachine || !selectedRow || isDesktopAppBusy || machines.length < 2) return;
    selectRow(selectedRow.key);
    set({ machineMove: { machineId: selectedMachine.id, orderBefore: machines.map(({ id }) => id) } });
  },
  shiftMovingMachine(delta) {
    const { machines, machineMove, isSavingMachineOrder, arrangeMachines } = get();
    if (!machineMove || isSavingMachineOrder) return;
    const { machineId } = machineMove;
    const ids = machines.map(({ id }) => id);
    const index = ids.indexOf(machineId);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= ids.length) return;
    arrangeMachines(ids.toSpliced(index, 1).toSpliced(target, 0, machineId));
  },
  async saveMachineMove() {
    const { machines, machineMove, isSavingMachineOrder, showToast } = get();
    if (!machineMove || isSavingMachineOrder) return;
    try {
      set({ isSavingMachineOrder: true });
      const machineRepository = container.get('IMachineRepository');
      await machineRepository.reorder(machines.map(({ id }) => id));
      set({ machineMove: undefined });
      showToast('Saved the order of your machines.');
    } finally {
      set({ isSavingMachineOrder: false });
    }
  },
  cancelMachineMove() {
    const { machineMove, isSavingMachineOrder, arrangeMachines } = get();
    if (!machineMove || isSavingMachineOrder) return;
    arrangeMachines(machineMove.orderBefore);
    set({ machineMove: undefined });
  },
});

async function _installMachine(get: () => AppService, machine: Machine) {
  const { setMachinePresence, refreshMachine } = get();
  try {
    setMachinePresence(machine.id, MachinePresence.installing);
    const machineRepository = container.get('IMachineRepository');
    return await machineRepository.install(machine.id);
  } finally {
    await refreshMachine(machine.id);
  }
}

function _messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
