import type { DesktopAppView, ThreadView } from '@favo/contracts/rpc/views';
import { DesktopLogin, DesktopOpening } from '@favo/domain/desktop/desktop-app';
import { isOlderFavoError, SshFailureCode } from '@favo/domain/machines/machine';
import { ownValue } from '@favo/domain/shared/own-value';
import { TerminalAction, type TerminalPlan } from '@favo/domain/terminal/terminal-plan';
import { compute } from '@/libs/zustand';
import type { Seat } from '@/modules/comb/app/entities/Seat';
import { ToastKind } from '@/shared/app/services/ToastService';
import { container } from '@/shared/container';
import type { AppService, ServiceCreator, SetOwn } from '@/shared/stores/app';

const AppLoginPollMs = 3_000;
const AppLoginPolls = 60;

export type AppLoginWatch = { seatKey: string };

type TerminalRequests = { latest: number };

type SeatRun = { action: TerminalAction; directory?: string; thread?: string };

export type SessionService = {
  desktopApps: Record<string, DesktopAppView[]>;
  selectedDesktopApp?: DesktopAppView;
  canOpenDesktopApp: boolean;
  isDesktopAppBusy: boolean;
  appLoginWatch?: AppLoginWatch;
  isTerminalBusy: boolean;
  loadDesktopApps(machineId: string): Promise<void>;
  loadAppLogin(seat: Seat): Promise<void>;
  watchAppLogin(seat: Seat): Promise<void>;
  openDesktopApp(seat: Seat, canClose?: boolean): Promise<DesktopOpening | undefined>;
  openSelectedSeat(): Promise<void>;
  launchSelectedSeat(): Promise<void>;
  resumeSeatThread(seat: Seat, thread: ThreadView): Promise<void>;
  signInSelectedSeat(): Promise<void>;
  signOutSelectedSeat(): Promise<void>;
  openSelectedMachineShell(): Promise<void>;
  copySelectedPath(): Promise<void>;
  repairSelectedMachine(): Promise<void>;
};

export const createSessionService: ServiceCreator<SessionService> = (set, get) => {
  const requests: TerminalRequests = { latest: 0 };

  return {
    ...compute(get, ({ desktopApps, selectedSeat, selectedMachine }) => {
      const selectedDesktopApp = selectedSeat && _appOf(desktopApps, selectedSeat);
      return { selectedDesktopApp, canOpenDesktopApp: !!selectedDesktopApp?.canOpen && !!selectedMachine?.isLocal };
    }),
    desktopApps: {},
    isDesktopAppBusy: false,
    appLoginWatch: undefined,
    isTerminalBusy: false,
    async loadDesktopApps(machineId) {
      const { desktopApps: heldApps } = get();
      const previousApps = ownValue(heldApps, machineId) ?? [];
      const desktopApps = await _appsOn(machineId);
      set((state) => ({ desktopApps: { ...state.desktopApps, [machineId]: desktopApps } }));
      if (_ownLoginProviders(desktopApps).join() === _ownLoginProviders(previousApps).join()) return;
      const { accounts, loadAppLogin } = get();
      const seats = accounts
        .filter((account) => account.machineId === machineId)
        .flatMap((account) => account.visibleSeats);
      await Promise.all(seats.map((seat) => loadAppLogin(seat)));
    },
    async loadAppLogin(seat) {
      const { desktopApps, updateSeat } = get();
      if (!_hasOwnLogin(desktopApps, seat)) {
        if (seat.hasAppLogin) updateSeat(seat.key, (current) => current.withAppLogin(undefined));
        return;
      }
      const desktopRepository = container.get('IDesktopRepository');
      const appLogin = await desktopRepository.getLogin(seat);
      const { desktopApps: currentApps } = get();
      const hasOwnLogin = _hasOwnLogin(currentApps, seat);
      updateSeat(seat.key, (current) => current.withAppLogin(hasOwnLogin ? appLogin : undefined));
    },
    async watchAppLogin(seat) {
      const { loadAppLogin } = get();
      const watch = { seatKey: seat.key };
      set({ appLoginWatch: watch });
      for (let poll = 0; poll < AppLoginPolls && _isWaiting(get(), watch); poll++) {
        await _wait(AppLoginPollMs);
        if (!_isWaiting(get(), watch) || !(await _isRead(loadAppLogin, seat))) break;
      }
      const { appLoginWatch } = get();
      if (appLoginWatch === watch) set({ appLoginWatch: undefined });
    },
    async openDesktopApp(seat, canClose = false) {
      const { accounts, isDesktopAppBusy, refreshSeat, watchAppLogin, showToast } = get();
      if (isDesktopAppBusy) return undefined;
      try {
        set({ isDesktopAppBusy: true });
        const desktopRepository = container.get('IDesktopRepository');
        const { opening, label } = await desktopRepository.open(seat, canClose);
        if (opening === DesktopOpening.stillOpen) return opening;
        const account = accounts.find(({ machineId, name }) => machineId === seat.machineId && name === seat.account);
        showToast(`${label} is opening as ${account?.displayName}.`);
        await refreshSeat(seat);
        void watchAppLogin(seat);
        return opening;
      } finally {
        set({ isDesktopAppBusy: false });
      }
    },
    async openSelectedSeat() {
      const { selectedSeat, launchSelectedSeat, signInSelectedSeat } = get();
      if (!selectedSeat) return;
      if (selectedSeat.isSignedIn) await launchSelectedSeat();
      else await signInSelectedSeat();
    },
    async launchSelectedSeat() {
      const { selectedSeat, launchDirectories, loadSelectedThreads } = get();
      if (!selectedSeat) return;
      const directory = ownValue(launchDirectories, selectedSeat.machineId);
      const hasRun = await _runSeat(set, get, requests, selectedSeat, { action: TerminalAction.launch, directory });
      if (hasRun) await loadSelectedThreads();
    },
    async resumeSeatThread(seat, thread) {
      const { loadSelectedThreads } = get();
      const { directory, id } = thread;
      const hasRun = await _runSeat(set, get, requests, seat, { action: TerminalAction.resume, directory, thread: id });
      if (hasRun) await loadSelectedThreads();
    },
    async signInSelectedSeat() {
      const { selectedSeat } = get();
      if (selectedSeat) await _runSeat(set, get, requests, selectedSeat, { action: TerminalAction.login });
    },
    async signOutSelectedSeat() {
      const { selectedSeat } = get();
      if (selectedSeat) await _runSeat(set, get, requests, selectedSeat, { action: TerminalAction.logout });
    },
    async openSelectedMachineShell() {
      const { selectedMachine: machine, refreshMachine, loadSelectedThreads, inspectSelectedSeat, showToast } = get();
      if (!machine) return;
      const terminalRepository = container.get('ITerminalRepository');
      const code = await _runInTerminal(set, get, requests, () => terminalRepository.planShell(machine));
      if (code === undefined) return;
      if (!machine.isLocal && code === SshFailureCode) {
        showToast(`${machine.name}: ssh ended with code 255, usually a failed or dropped connection.`, ToastKind.error);
      }
      await refreshMachine(machine.id);
      await Promise.all([loadSelectedThreads(), inspectSelectedSeat()]);
    },
    async copySelectedPath() {
      const { selectedSeat, updateSeat, showToast } = get();
      if (!selectedSeat) return;
      const fleetRepository = container.get('IFleetRepository');
      const clipboardGateway = container.get('IClipboardGateway');
      await fleetRepository.provisionSeat(selectedSeat);
      updateSeat(selectedSeat.key, (seat) => seat.withProvisioned());
      const isCopied = await clipboardGateway.copy(selectedSeat.path);
      if (isCopied) showToast(`Copied. Paste it into T3 Code as ${selectedSeat.pathHint}.`);
      else showToast(`Could not reach the clipboard: ${selectedSeat.path}`, ToastKind.error);
    },
    async repairSelectedMachine() {
      const { selectedMachine, refreshMachine, showToast } = get();
      if (!selectedMachine?.isOnline) return;
      const fleetRepository = container.get('IFleetRepository');
      const linked = await fleetRepository.repairMachine(selectedMachine.id);
      await refreshMachine(selectedMachine.id);
      showToast(linked > 0 ? `Mended ${linked} shared links.` : 'Every wall is sound.');
    },
  };
};

async function _runInTerminal(
  set: SetOwn<SessionService>,
  get: () => AppService,
  requests: TerminalRequests,
  planOf: () => Promise<TerminalPlan>
) {
  const { isTerminalBusy } = get();
  if (isTerminalBusy) return undefined;
  const request = ++requests.latest;
  const plan = await planOf();
  const { isTerminalBusy: isBusyByNow } = get();
  if (isBusyByNow || request !== requests.latest) return undefined;
  try {
    set({ isTerminalBusy: true });
    const terminalGateway = container.get('ITerminalGateway');
    return await terminalGateway.run(plan);
  } finally {
    set({ isTerminalBusy: false });
  }
}

async function _runSeat(
  set: SetOwn<SessionService>,
  get: () => AppService,
  requests: TerminalRequests,
  seat: Seat,
  { action, directory, thread }: SeatRun
) {
  const { refreshSeat } = get();
  const terminalRepository = container.get('ITerminalRepository');
  const code = await _runInTerminal(set, get, requests, () => terminalRepository.plan(seat, action, directory, thread));
  if (code === undefined) return false;
  await refreshSeat(seat);
  return true;
}

function _appOf(desktopApps: Record<string, DesktopAppView[]>, seat: Seat) {
  return ownValue(desktopApps, seat.machineId)?.find((app) => app.provider === seat.provider);
}

async function _appsOn(machineId: string) {
  try {
    const desktopRepository = container.get('IDesktopRepository');
    return await desktopRepository.getApps(machineId);
  } catch (error) {
    if (isOlderFavoError(error)) return [];
    throw error;
  }
}

function _isWaiting({ appLoginWatch, accounts }: AppService, watch: AppLoginWatch) {
  const seat = accounts.flatMap((account) => account.seats).find(({ key }) => key === watch.seatKey);
  return appLoginWatch === watch && !!seat?.hasAppLogin && !seat.isAppSignedIn;
}

async function _isRead(loadAppLogin: (seat: Seat) => Promise<void>, seat: Seat) {
  try {
    await loadAppLogin(seat);
    return true;
  } catch {
    return false;
  }
}

function _wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function _hasOwnLogin(desktopApps: Record<string, DesktopAppView[]>, seat: Seat) {
  return _ownLoginProviders(ownValue(desktopApps, seat.machineId) ?? []).includes(seat.provider);
}

function _ownLoginProviders(desktopApps: DesktopAppView[]) {
  return desktopApps.filter((app) => app.login === DesktopLogin.separate).map((app) => app.provider);
}
