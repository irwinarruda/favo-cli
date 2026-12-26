import { ProviderId } from '@favo/domain/providers/provider';
import { DomainError } from '@favo/domain/shared/domain-error';
import {
  AntigravityTokenFiles,
  AntigravityTokenMarkers,
  antigravitySessionOf,
  antigravityTokenFolderOf,
  readAntigravityTokenLine,
} from '@favo/domain/usage/antigravity-token-log';
import { ClaudeTokenFiles, ClaudeTokenMarkers, readClaudeTokenLine } from '@favo/domain/usage/claude-token-log';
import {
  CodexTokenFiles,
  CodexTokenMarkers,
  codexRolloutsOf,
  createCodexRollout,
  readCodexTokenLine,
} from '@favo/domain/usage/codex-token-log';
import {
  OpencodeTokenFiles,
  OpencodeTokenTables,
  opencodeTokenFolderOf,
  readOpencodeTokenRow,
} from '@favo/domain/usage/opencode-token-log';
import {
  hoursOfGoneLogs,
  type SeatTokenLog,
  type TokenLogIndex,
  tokenLogIndexOf,
  tokenLogsToRead,
} from '@favo/domain/usage/token-log-files';
import {
  addTokenEntry,
  createTokenLedger,
  createTokenReading,
  keepTokenRows,
  type MachineTokenUsage,
  type TokenLedger,
  type TokenOwners,
  TokenProviders,
  type TokenReading,
  type TokenSeat,
  TokenUsageVersion,
  tokenRowsOf,
} from '@favo/domain/usage/token-usage';
import type { AccountsService } from '@/modules/accounts/services/accounts.service';
import type { Clock } from '@/modules/system/gateways/clock';
import type { TokenLogs } from '@/modules/usage/gateways/token-logs';
import type { HeldTokenReadings, TokenReadingRepository } from '@/modules/usage/repositories/token-reading.repository';
import type { TokenUsageRepository } from '@/modules/usage/repositories/token-usage.repository';

const LongestTurnMs = 16;

type Readings = { held: HeldTokenReadings; kept: HeldTokenReadings };

export class TokensService {
  private turnStartedAt = 0;
  private reading?: Promise<MachineTokenUsage>;

  constructor(
    private readonly accounts: AccountsService,
    private readonly logs: TokenLogs,
    private readonly record: TokenUsageRepository,
    private readonly readings: TokenReadingRepository,
    private readonly clock: Clock
  ) {}

  async read(isFresh: boolean): Promise<MachineTokenUsage> {
    if (isFresh) {
      this.reading ??= this.readLogs().finally(() => {
        this.reading = undefined;
      });
      return this.reading;
    }
    const stored = await this.record.read();
    return { readAt: stored?.readAt, rows: stored?.rows ?? [], skippedRecords: stored?.skippedRecords ?? 0 };
  }

  async keep(machineId: string, usage: MachineTokenUsage) {
    await this.record.saveKept(machineId, usage);
    return {};
  }

  async kept(machineId: string): Promise<MachineTokenUsage> {
    return (await this.record.readKept(machineId)) ?? { rows: [], skippedRecords: 0 };
  }

  private async readLogs() {
    const stored = await this.record.read();
    const accounts = await this.accounts.list();
    const seats = accounts.flatMap((account) =>
      account.seats.filter(({ provider }) => TokenProviders.includes(provider))
    );
    const listed = [];
    for (const { account, provider, path } of seats) {
      const { root, files } = await this.filesOf({ account, provider }, path);
      listed.push({ account, provider, root, files });
    }
    const { logs, repeatedSeats } = tokenLogsToRead(listed);
    const readings: Readings = { held: await this.readings.read(), kept: new Map() };
    const fresh = [];
    const read: TokenLogIndex = {};
    const owners: TokenOwners = {};
    let skippedRecords = 0;
    for (const provider of TokenProviders) {
      const ledger = createTokenLedger('', stored?.owners[provider]);
      const ofProvider = logs.filter((log) => log.provider === provider);
      if (provider === ProviderId.claude) await this.readClaude(ofProvider, ledger, readings);
      else if (provider === ProviderId.codex) await this.readCodex(ofProvider, ledger, readings);
      else if (provider === ProviderId.antigravity) await this.readAntigravity(ofProvider, ledger, readings);
      else await this.readOpencode(ofProvider, ledger, readings);
      fresh.push(...tokenRowsOf(ledger, provider));
      Object.assign(read, tokenLogIndexOf(ledger, provider));
      owners[provider] = Object.fromEntries(ledger.sharedOwners);
      skippedRecords += ledger.skipped;
      for (const account of ledger.repeatedAccounts) repeatedSeats.push({ account, provider });
    }
    const { rows, goneHours } = keepTokenRows({
      stored: stored?.rows ?? [],
      storedVersion: stored?.version,
      fresh,
      goneHours: [...(stored?.goneHours ?? []), ...hoursOfGoneLogs(stored?.logs ?? {}, read)],
      repeatedSeats,
    });
    const usage = { readAt: this.clock.now().toISOString(), rows, skippedRecords };
    await this.record.save({ version: TokenUsageVersion, ...usage, logs: read, goneHours, owners });
    await this.keepReadings(readings);
    return usage;
  }

  private filesOf({ account, provider }: TokenSeat, path: string) {
    if (provider === ProviderId.opencode) {
      return this.logs.files(opencodeTokenFolderOf(account, path), OpencodeTokenFiles.suffixes, false);
    }
    if (provider === ProviderId.antigravity) {
      return this.logs.childFiles(antigravityTokenFolderOf(account, path), AntigravityTokenFiles.relativePath);
    }
    const { folder, suffixes } = provider === ProviderId.claude ? ClaudeTokenFiles : CodexTokenFiles;
    return this.logs.files(`${path}/${folder}`, suffixes);
  }

  private async readClaude(logs: SeatTokenLog[], ledger: TokenLedger, readings: Readings) {
    for (const log of logs) {
      await this.readLog(log, ledger, readings, (reading) =>
        this.logs.read(log.path, ClaudeTokenMarkers, (line) => readClaudeTokenLine(reading, line))
      );
    }
  }

  private async readCodex(logs: SeatTokenLog[], ledger: TokenLedger, readings: Readings) {
    const { rollouts, repeatedAccounts, sharedOwners } = codexRolloutsOf(logs, ledger.owners);
    for (const account of repeatedAccounts) ledger.repeatedAccounts.add(account);
    for (const [name, account] of sharedOwners) ledger.sharedOwners.set(name, account);
    for (const log of rollouts) {
      const rollout = createCodexRollout(log.session);
      await this.readLog(log, ledger, readings, (reading) =>
        this.logs.read(log.path, CodexTokenMarkers, (line) => readCodexTokenLine(reading, rollout, line))
      );
    }
  }

  private async readAntigravity(logs: SeatTokenLog[], ledger: TokenLedger, readings: Readings) {
    for (const log of logs) {
      const session = antigravitySessionOf(log.path);
      await this.readLog(log, ledger, readings, (reading) =>
        this.logs.read(log.path, AntigravityTokenMarkers, (line) => readAntigravityTokenLine(reading, session, line))
      );
    }
  }

  private async readOpencode(logs: SeatTokenLog[], ledger: TokenLedger, readings: Readings) {
    for (const log of logs) {
      await this.readLog(log, ledger, readings, (reading) =>
        this.logs.rows(log.path, OpencodeTokenTables, (row) => readOpencodeTokenRow(reading, row))
      );
    }
  }

  private async readLog(
    log: SeatTokenLog,
    ledger: TokenLedger,
    readings: Readings,
    read: (reading: TokenReading) => Promise<void>
  ) {
    const reading = createTokenReading();
    try {
      ledger.source = { account: log.account, createdAt: log.createdAt, log: log.realPath };
      const held = readings.held.get(log.path);
      if (held !== undefined && held.stamp === log.stamp) {
        readings.kept.set(log.path, held);
        return await this.count(JSON.parse(held.text), ledger);
      }
      await read(reading);
      await this.count(reading, ledger);
      if (log.stamp !== undefined) {
        readings.kept.set(log.path, { stamp: log.stamp, text: JSON.stringify(reading) });
      }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      await this.count(reading, ledger);
      ledger.skipped += 1;
      ledger.logHours.delete(log.realPath);
    }
  }

  private async count({ entries, skipped }: TokenReading, ledger: TokenLedger) {
    ledger.skipped += skipped;
    for (const entry of entries) {
      if (this.isTurnOver()) await this.rest();
      addTokenEntry(ledger, entry);
    }
  }

  private async keepReadings({ held, kept }: Readings) {
    const isSame = held.size === kept.size && [...kept].every(([path, reading]) => held.get(path) === reading);
    if (!isSame) await this.readings.save(kept).catch(() => undefined);
  }

  private isTurnOver() {
    return this.clock.now().getTime() - this.turnStartedAt >= LongestTurnMs;
  }

  private async rest() {
    await this.clock.sleep(0);
    this.turnStartedAt = this.clock.now().getTime();
  }
}
