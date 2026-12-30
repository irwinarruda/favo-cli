import { create, type StoreApi } from 'zustand';
import { composeServices, computed } from '@/libs/zustand';
import { type AccountService, createAccountService } from '@/modules/accounts/app/services/AccountService';
import {
  createProviderVisibilityService,
  type ProviderVisibilityService,
} from '@/modules/accounts/app/services/ProviderVisibilityService';
import { createFleetService, type FleetService } from '@/modules/comb/app/services/FleetService';
import { createSelectionService, type SelectionService } from '@/modules/comb/app/services/SelectionService';
import { createDirectoryService, type DirectoryService } from '@/modules/directories/app/services/DirectoryService';
import { createMachineService, type MachineService } from '@/modules/machines/app/services/MachineService';
import { createSessionService, type SessionService } from '@/modules/sessions/app/services/SessionService';
import { createThemeService, type ThemeService } from '@/modules/themes/app/services/ThemeService';
import { createThreadService, type ThreadService } from '@/modules/threads/app/services/ThreadService';
import { createProviderCliService, type ProviderCliService } from '@/modules/updates/app/services/ProviderCliService';
import { createLimitsService, type LimitsService } from '@/modules/usage/app/services/LimitsService';
import { createTokensService, type TokensService } from '@/modules/usage/app/services/TokensService';
import { createUsageService, type UsageService } from '@/modules/usage/app/services/UsageService';
import { createToastService, type ToastService } from '@/shared/app/services/ToastService';

export type AppService = ThemeService &
  DirectoryService &
  FleetService &
  SelectionService &
  SessionService &
  ThreadService &
  AccountService &
  ProviderVisibilityService &
  MachineService &
  UsageService &
  LimitsService &
  TokensService &
  ProviderCliService &
  ToastService;

type OwnFields<Service> = Partial<Service> & { [Field in Exclude<keyof AppService, keyof Service>]?: never };
export type SetOwn<Service> = (change: OwnFields<Service> | ((state: AppService) => OwnFields<Service>)) => void;
export type ServiceCreator<Service> = (
  set: SetOwn<Service>,
  get: () => AppService,
  store: StoreApi<AppService>
) => Service;

export const useApp = create<AppService>()(
  computed((...args) =>
    composeServices(
      createThemeService(...args),
      createFleetService(...args),
      createSelectionService(...args),
      createDirectoryService(...args),
      createSessionService(...args),
      createThreadService(...args),
      createAccountService(...args),
      createProviderVisibilityService(...args),
      createMachineService(...args),
      createUsageService(...args),
      createLimitsService(...args),
      createTokensService(...args),
      createProviderCliService(...args),
      createToastService(...args)
    )
  )
);
