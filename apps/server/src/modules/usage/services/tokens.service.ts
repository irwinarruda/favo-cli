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
import { type SeatTokenLog, tokenLogsToRead } from '@favo/domain/usage/token-log-files';
import {
  addTokenEntry,
  countedRowsOf,
  createTokenLedger,
  createTokenReading,
  hourlyRowsOf,
  type MachineTokenUsage,
  olderRowsOf,
  rememberTokenRow,
  sortTokenRows,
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
import type { TokenUsageRecord, TokenUsageRepository } from '@/modules/usage/repositories/token-usage.repository';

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
    return usageOf(stored ?? { rows: [], skippedRecords: 0 });
  }

  async readHourly(isFresh: boolean): Promise<MachineTokenUsage> {
    const usage = await this.read(isFresh);
    return { ...usage, rows: hourlyRowsOf(usage.rows) };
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
    const logs = tokenLogsToRead(listed);
    const readings: Readings = { held: await this.readings.read(), kept: new Map() };
    const fresh = [];
    const { rows: held = [], version = TokenUsageVersion } = stored ?? {};
    const owners: TokenOwners = {};
    let skippedRecords = 0;
    for (const provider of TokenProviders) {
      const known = stored?.owners?.[provider];
      const ledger = createTokenLedger('', known);
      for (const row of held) {
        if (row.provider !== provider) continue;
        if (this.isTurnOver()) await this.rest();
        rememberTokenRow(ledger, row, version);
      }
      const ofProvider = logs.filter((log) => log.provider === provider);
      if (provider === ProviderId.claude) await this.readClaude(ofProvider, ledger, readings);
      else if (provider === ProviderId.codex) await this.readCodex(ofProvider, ledger, readings);
      else if (provider === ProviderId.antigravity) await this.readAntigravity(ofProvider, ledger, readings);
      else await this.readOpencode(ofProvider, ledger, readings);
      fresh.push(...tokenRowsOf(ledger, provider));
      skippedRecords += ledger.skipped;
      if (known && ledger.skipped > 0) owners[provider] = known;
    }
    const counted = [...olderRowsOf({ stored: held, version, fresh }), ...fresh];
    const rows = sortTokenRows(counted);
    const readAt = this.clock.now().toISOString();
    const record = { version: TokenUsageVersion, readAt, rows, skippedRecords, owners };
    await this.record.save(record);
    await this.keepReadings(readings);
    return usageOf(record);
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
    for (const found of codexRolloutsOf(logs)) {
      const log = { ...found, account: ledger.owners.get(found.session) ?? found.account };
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
      ledger.source = { account: log.account, createdAt: log.createdAt };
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

function usageOf({ readAt, rows, skippedRecords }: Omit<TokenUsageRecord, 'version'>): MachineTokenUsage {
  return { readAt, rows: countedRowsOf(rows), skippedRecords };
}
