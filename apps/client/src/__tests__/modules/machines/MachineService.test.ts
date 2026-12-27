import { describe, expect, test } from 'bun:test';
import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { mockDb } from '@/__tests__/db';
import { getApp } from '@/__tests__/utils/getApp';

describe('MachineService', () => {
  test('discovers what it can reach when opened', async () => {
    const app = await getApp();
    await app.state.openAddMachine();
    expect(app.state.discoveredMachines.map((machine) => machine.name)).toEqual(['pi', 'buildbox']);
  });
  test('joins a machine and installs favo on it in one step', async () => {
    const app = await getApp();
    await app.state.openAddMachine();
    await app.state.submitAddMachine('bee@pi');
    expect(mockDb.installed).toEqual(['pi']);
    expect(app.state.machines.find((machine) => machine.id === 'pi')?.isOnline).toBe(true);
    expect(app.state.isAddMachineOpen).toBe(false);
    expect(app.state.toast?.message).toBe('pi joined the comb.');
  });
  test('keeps the dialog open when the machine cannot be reached', async () => {
    const app = await getApp();
    await app.state.openAddMachine();
    await app.state.submitAddMachine('down@host');
    expect(app.state.addMachineError).toBe('down@host: connection refused');
    expect(app.state.isAddMachineOpen).toBe(true);
    expect(app.state.isJoiningMachine).toBe(false);
  });
  test('installs favo on a machine that needs it', async () => {
    const app = await getApp();
    mockDb.machineStatuses.studio = { state: 'needsInstall' };
    await app.state.refreshMachine('studio');
    app.state.selectRow('machine:studio');
    await app.state.installSelectedMachine();
    expect(mockDb.installed).toEqual(['studio']);
    expect(app.state.selectedMachine?.isOnline).toBe(true);
  });
  test('updates a machine that runs an older favo', async () => {
    const app = await getApp();
    mockDb.machineStatuses.devbox = { state: 'online', version: '0.0.1', isBehind: true };
    await app.state.refreshMachine('devbox');
    expect(app.state.hasMachinesBehind).toBe(true);
    app.state.selectRow('seat:devbox/personal/antigravity');
    await app.state.installSelectedMachine();
    expect(mockDb.installed).toEqual(['devbox']);
    expect(app.state.hasMachinesBehind).toBe(false);
  });
  test('updates every machine that is behind, and leaves the rest alone', async () => {
    const app = await getApp();
    mockDb.machineStatuses.devbox = { state: 'online', version: '0.0.1', isBehind: true };
    mockDb.machineStatuses.studio = { state: 'outdated' };
    await app.state.loadFleet();
    await app.state.updateAllMachines();
    expect(mockDb.installed.toSorted()).toEqual(['devbox', 'studio']);
    expect(app.state.toast?.message).toBe('favo 0.1.0 is running on devbox, studio.');
    expect(app.state.hasMachinesBehind).toBe(false);
  });
  test('finishes every other machine when one fails, then says which failed', async () => {
    const app = await getApp();
    mockDb.machineStatuses.devbox = { state: 'online', version: '0.0.1', isBehind: true };
    mockDb.machineStatuses.studio = { state: 'outdated' };
    mockDb.installFailures.devbox = new DomainError(DomainErrorCode.machineUnreachable, 'devbox: gone');
    await app.state.loadFleet();
    await app.state.updateAllMachines();
    expect(mockDb.installed).toEqual(['studio']);
    expect(app.state.machines.find(({ id }) => id === 'studio')?.isOnline).toBe(true);
    expect(app.state.toast).toMatchObject({ message: 'devbox: gone', kind: 'error' });
  });
  test('does not install where it is not needed', async () => {
    const app = await getApp();
    await app.state.installSelectedMachine();
    expect(mockDb.installed).toHaveLength(0);
  });
  test('forgets a remote machine and never this one', async () => {
    const app = await getApp();
    await app.state.forgetSelectedMachine();
    expect(app.state.machines).toHaveLength(3);
    app.state.selectRow('machine:studio');
    await app.state.forgetSelectedMachine();
    expect(app.state.machines.map((machine) => machine.id)).toEqual(['local', 'devbox']);
  });
});

describe('moving a machine in the list', () => {
  async function startOn(rowKey: string) {
    const app = await getApp();
    app.state.selectRow(rowKey);
    app.state.startMachineMove();
    function shown() {
      return app.state.machines.map(({ id }) => id);
    }
    function saved() {
      return mockDb.machines.map(({ id }) => id);
    }
    return { app, shown, saved };
  }
  const seeded = ['local', 'devbox', 'studio'];

  test('moves it up and down, and saves only when told to', async () => {
    const { app, shown, saved } = await startOn('machine:studio');
    app.state.shiftMovingMachine(-1);
    app.state.shiftMovingMachine(-1);
    expect(shown()).toEqual(['studio', 'local', 'devbox']);
    app.state.shiftMovingMachine(1);
    expect(shown()).toEqual(['local', 'studio', 'devbox']);
    expect(saved()).toEqual(seeded);
    await app.state.saveMachineMove();
    expect(saved()).toEqual(['local', 'studio', 'devbox']);
    expect(app.state.machineMove).toBeUndefined();
    expect(app.state.toast?.message).toBe('Saved the order of your machines.');
    await app.state.loadFleet();
    expect(shown()).toEqual(['local', 'studio', 'devbox']);
  });
  test('stops at the top and at the bottom', async () => {
    const { app, shown } = await startOn('seat:local/work/claude');
    app.state.shiftMovingMachine(-1);
    expect(shown()).toEqual(seeded);
    for (let step = 0; step < 4; step++) app.state.shiftMovingMachine(1);
    expect(shown()).toEqual(['devbox', 'studio', 'local']);
  });
  test('takes its accounts and rows along, and keeps the selected seat', async () => {
    const { app } = await startOn('seat:local/work/claude');
    app.state.shiftMovingMachine(1);
    expect(app.state.accounts.map(({ key }) => key)).toEqual(['devbox/personal', 'local/personal', 'local/work']);
    expect(app.state.combRows[0]?.machineId).toBe('devbox');
    expect(app.state.selectedSeat?.key).toBe('seat:local/work/claude');
  });
  test('stays on the machine it opened with, before any row was picked', async () => {
    const app = await getApp();
    await app.state.inspectSelectedSeat();
    app.state.startMachineMove();
    app.state.shiftMovingMachine(1);
    expect(app.state.selectedMachine?.id).toBe('local');
    expect(app.state.inspection?.items).toHaveLength(5);
  });
  test('puts everything back when cancelled', async () => {
    const { app, shown, saved } = await startOn('machine:studio');
    app.state.shiftMovingMachine(-1);
    app.state.cancelMachineMove();
    expect(shown()).toEqual(seeded);
    expect(saved()).toEqual(seeded);
    expect(app.state.machineMove).toBeUndefined();
    app.state.shiftMovingMachine(-1);
    expect(shown()).toEqual(seeded);
  });
  test('has nothing to move with one machine', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.machines = [mockDb.machines[0]!];
    await app.state.loadFleet();
    app.state.startMachineMove();
    expect(app.state.machineMove).toBeUndefined();
  });
  test('keeps the move open when saving fails', async () => {
    const { app, shown } = await startOn('machine:studio');
    app.state.shiftMovingMachine(-1);
    mockDb.machineOrderFailure = new Error('disk full');
    await expect(app.state.saveMachineMove()).rejects.toThrow('disk full');
    expect(app.state.machineMove?.machineId).toBe('studio');
    app.state.cancelMachineMove();
    expect(shown()).toEqual(seeded);
  });
  test('holds still while it saves', async () => {
    const { app, shown, saved } = await startOn('machine:studio');
    const { promise, resolve } = Promise.withResolvers<void>();
    mockDb.machineOrderHold = promise;
    app.state.shiftMovingMachine(-1);
    const saving = app.state.saveMachineMove();
    app.state.shiftMovingMachine(-1);
    app.state.cancelMachineMove();
    resolve();
    await saving;
    expect(shown()).toEqual(['local', 'studio', 'devbox']);
    expect(saved()).toEqual(shown());
  });
  test('ends when the machine goes away', async () => {
    const { app, shown } = await startOn('machine:studio');
    app.state.shiftMovingMachine(-1);
    await app.state.forgetSelectedMachine();
    expect(app.state.machineMove).toBeUndefined();
    expect(shown()).toEqual(['local', 'devbox']);
  });
  test('survives the fleet loading again halfway', async () => {
    const { app, shown } = await startOn('machine:studio');
    app.state.shiftMovingMachine(-1);
    await app.state.loadFleet();
    expect(shown()).toEqual(['local', 'studio', 'devbox']);
    app.state.cancelMachineMove();
    expect(shown()).toEqual(seeded);
  });
});
