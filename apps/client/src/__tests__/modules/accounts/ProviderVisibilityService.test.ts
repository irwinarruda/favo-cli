import { describe, expect, test } from 'bun:test';
import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { mockDb } from '@/__tests__/db';
import { getApp } from '@/__tests__/utils/getApp';

describe('ProviderVisibilityService', () => {
  test('loads saved hidden providers per machine without probing hidden seats', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviders = { local: { work: ['codex', 'opencode'] } };
    await app.state.loadFleet();
    const work = app.state.accounts.find((account) => account.key === 'local/work')!;
    expect(work.visibleSeats.map((seat) => seat.provider)).toEqual(['claude']);
    expect(work.hiddenSeats.map((seat) => seat.provider)).toEqual(['codex', 'opencode']);
    expect(work.seats.find((seat) => seat.provider === 'codex')?.isChecking).toBe(true);
    expect(app.state.combRows.map((row) => row.key)).not.toContain('seat:local/work/codex');
  });

  test('hides the selected seat, stays in the same account and updates the summary', async () => {
    const app = await getApp();
    expect(app.state.fleetSummary.signedIn).toBe(6);
    app.state.selectRow('seat:local/work/claude');
    await app.state.hideSelectedSeat();
    expect(mockDb.hiddenProviders.local).toEqual({ work: ['claude'] });
    expect(app.state.selectedSeat?.key).toBe('seat:local/work/codex');
    expect(app.state.fleetSummary.signedIn).toBe(5);
    expect(app.state.toast?.message).toBe('Hid Claude Code in work. Press f to bring it back.');
  });

  test('moves to the empty account row when every installed provider is hidden, and navigates sideways cleanly', async () => {
    const app = await getApp();
    app.state.selectRow('seat:local/work/claude');
    await app.state.hideSelectedSeat();
    await app.state.hideSelectedSeat();
    await app.state.hideSelectedSeat();
    expect(app.state.selectedSeat).toBeUndefined();
    expect(app.state.selectedAccount?.key).toBe('local/work');
    expect(app.state.selectedRow?.key).toBe('account:local/work');
    app.state.moveAccount(-1);
    expect(app.state.selectedSeat?.key).toBe('seat:local/personal/claude');
    app.state.moveAccount(1);
    expect(app.state.selectedRow?.key).toBe('account:local/work');
  });

  test('opens on the selected seat, toggles providers and refreshes restored seats', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviders = { local: { work: ['claude'] } };
    await app.state.loadFleet();
    app.state.selectRow('seat:local/work/codex');
    app.state.openHiddenProviders();
    expect(app.state.isHiddenProvidersOpen).toBe(true);
    expect(app.state.hiddenProviderMachine?.id).toBe('local');
    expect(app.state.hiddenProviderRows[app.state.hiddenProvidersCursor]?.seat.key).toBe('seat:local/work/codex');
    app.state.moveHiddenProvidersCursor(-1);
    expect(app.state.hiddenProviderRows[app.state.hiddenProvidersCursor]?.seat.key).toBe('seat:local/work/claude');
    expect(app.state.hiddenProviderRows[app.state.hiddenProvidersCursor]?.seat.isChecking).toBe(true);
    await app.state.toggleHiddenProviderAt();
    const claude = app.state.accounts
      .find((account) => account.key === 'local/work')
      ?.seats.find((seat) => seat.provider === 'claude');
    expect(claude?.isSignedIn).toBe(true);
    expect(claude?.identity).toBe('bee@work.dev');
    expect(mockDb.hiddenProviders.local).toBeUndefined();
  });

  test('focuses on the first hidden provider when opened for an account', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviders = { devbox: { personal: ['antigravity'] } };
    await app.state.loadFleet();
    const devboxPersonal = app.state.accounts.find((account) => account.key === 'devbox/personal')!;
    app.state.openHiddenProviders(devboxPersonal);
    expect(app.state.hiddenProviderMachine?.id).toBe('devbox');
    expect(app.state.hiddenProviderRows[app.state.hiddenProvidersCursor]?.seat.key).toBe(
      'seat:devbox/personal/antigravity'
    );
  });

  test('moves selection onto a restored seat when the account had every provider hidden', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviders = { local: { work: ['claude', 'codex', 'opencode'] } };
    await app.state.loadFleet();
    app.state.selectRow('account:local/work');
    app.state.openHiddenProviders();
    await app.state.toggleHiddenProviderAt();
    expect(app.state.selectedSeat?.key).toBe('seat:local/work/claude');
  });

  test('shows every provider on the modal machine without touching other machines', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviders = {
      local: { personal: ['opencode'], work: ['codex'] },
      devbox: { personal: ['antigravity'] },
    };
    await app.state.loadFleet();
    app.state.openHiddenProviders();
    await app.state.showAllProvidersOnModalMachine();
    expect(mockDb.hiddenProviders.local).toBeUndefined();
    expect(mockDb.hiddenProviders.devbox).toEqual({ personal: ['antigravity'] });
    const personal = app.state.accounts.find((account) => account.key === 'local/personal')!;
    expect(personal.seats.find((seat) => seat.provider === 'opencode')?.isSignedIn).toBe(true);
  });

  test('serializes rapid toggles on the same account so neither change is lost', async () => {
    const app = await getApp();
    app.state.selectRow('seat:local/work/claude');
    app.state.openHiddenProviders();
    const hold = Promise.withResolvers<void>();
    mockDb.hiddenProviderSaveHold = hold.promise;
    const first = app.state.toggleHiddenProviderAt(3);
    const second = app.state.toggleHiddenProviderAt(4);
    hold.resolve();
    await Promise.all([first, second]);
    expect(mockDb.hiddenProviders.local).toEqual({ work: ['claude', 'codex'] });
    const work = app.state.accounts.find((account) => account.key === 'local/work')!;
    expect(work.hiddenProviders).toEqual(['claude', 'codex']);
  });

  test('rolls back hidden providers and selection when saving fails', async () => {
    const app = await getApp();
    app.state.selectRow('seat:local/work/codex');
    mockDb.hiddenProviderFailures.local = new DomainError(DomainErrorCode.internal, 'disk full');
    await expect(app.state.hideSelectedSeat()).rejects.toMatchObject({ message: 'disk full' });
    const work = app.state.accounts.find((account) => account.key === 'local/work')!;
    expect(work.hiddenProviders).toEqual([]);
    expect(app.state.selectedSeat?.key).toBe('seat:local/work/codex');
  });

  test('rolls back selection when a modal toggle fails to save', async () => {
    const app = await getApp();
    app.state.selectRow('seat:local/work/codex');
    app.state.openHiddenProviders();
    mockDb.hiddenProviderFailures.local = new DomainError(DomainErrorCode.internal, 'disk full');
    await expect(app.state.toggleHiddenProviderAt()).rejects.toMatchObject({ message: 'disk full' });
    const work = app.state.accounts.find((account) => account.key === 'local/work')!;
    expect(work.hiddenProviders).toEqual([]);
    expect(app.state.selectedSeat?.key).toBe('seat:local/work/codex');
  });

  test('keeps a restored provider saved even when refreshing its login status fails', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviders = { local: { work: ['claude'] } };
    await app.state.loadFleet();
    app.state.selectRow('seat:local/work/codex');
    app.state.openHiddenProviders();
    app.state.moveHiddenProvidersCursor(-1);
    const originalRefresh = app.state.refreshSeat;
    app.state.refreshSeat = async () => {
      throw new Error('probe failed');
    };
    await expect(app.state.toggleHiddenProviderAt()).resolves.toBeUndefined();
    app.state.refreshSeat = originalRefresh;
    expect(mockDb.hiddenProviders.local).toBeUndefined();
    const work = app.state.accounts.find((account) => account.key === 'local/work')!;
    expect(work.hiddenProviders).toEqual([]);
  });

  test('disables hiding cleanly on offline machines and machines with an older favo', async () => {
    const app = await getApp({ isLoaded: false });
    mockDb.hiddenProviderFailures.devbox = new DomainError(DomainErrorCode.unknownMethod, 'Unknown method.');
    await app.state.loadFleet();
    expect(app.state.machinesWithoutHiddenProviders).toEqual(['devbox']);
    app.state.selectRow('seat:devbox/personal/claude');
    expect(app.state.canHideProviders).toBe(false);
    app.state.openHiddenProviders();
    expect(app.state.isHiddenProvidersOpen).toBe(false);
    await app.state.hideSelectedSeat();
    expect(app.state.selectedSeat?.key).toBe('seat:devbox/personal/claude');
    app.state.selectRow('machine:studio');
    expect(app.state.canHideProviders).toBe(false);
    app.state.openHiddenProviders();
    expect(app.state.isHiddenProvidersOpen).toBe(false);
  });
});
