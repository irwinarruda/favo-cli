import { DomainError } from '@favo/domain/shared/domain-error';
import {
  NoTokenPrices,
  PriceRefreshCommand,
  PriceSourceName,
  PricesFreshForMs,
  PricesRetryAfterMs,
  PricesUsableForMs,
  parsePriceTable,
  ratesFor,
  type TokenPrices,
} from '@favo/domain/usage/token-prices';
import type { Clock } from '@/modules/system/gateways/clock';
import type { ProcessRunner } from '@/modules/system/gateways/process-runner';
import type { PriceSource } from '@/modules/usage/gateways/price-source';
import type { PriceTable, PriceTableRepository } from '@/modules/usage/repositories/price-table.repository';

const FavoCommand = 'favo';

export class PricesService {
  private fetching?: Promise<PriceTable | undefined>;
  private failedAt?: string;

  constructor(
    private readonly source: PriceSource,
    private readonly tables: PriceTableRepository,
    private readonly processes: ProcessRunner,
    private readonly clock: Clock,
    private readonly binary?: string
  ) {}

  async read(models: string[], isFresh: boolean): Promise<TokenPrices> {
    const stored = await this.tables.read();
    const age = stored ? this.millisecondsSince(stored.fetchedAt) : Number.POSITIVE_INFINITY;
    const isDue = age >= PricesFreshForMs && !(await this.hasJustTried(stored));
    const isFetchNeeded = isFresh || (isDue && age >= PricesUsableForMs);
    const table = isFetchNeeded ? ((await this.fetch()) ?? stored) : stored;
    if (!table) return NoTokenPrices;
    return {
      source: PriceSourceName,
      fetchedAt: table.fetchedAt,
      isDue: isDue && !isFetchNeeded,
      rates: ratesFor(table.rates, models),
    };
  }

  async refreshApart() {
    const isRemembered = await this.rememberAttempt();
    if (isRemembered) this.processes.detach({ command: this.binary ?? FavoCommand, args: [PriceRefreshCommand] });
    return {};
  }

  private fetch() {
    this.fetching ??= this.fetchTable().finally(() => {
      this.fetching = undefined;
    });
    return this.fetching;
  }

  private async fetchTable() {
    const table = await this.download();
    this.failedAt = table ? undefined : this.clock.now().toISOString();
    if (!table) await this.rememberAttempt();
    return table;
  }

  private async download() {
    try {
      const rates = parsePriceTable(await this.source.fetchTable());
      if (Object.keys(rates).length === 0) return undefined;
      const table = { fetchedAt: this.clock.now().toISOString(), rates };
      await this.tables.save(table);
      return table;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return undefined;
    }
  }

  private async hasJustTried(stored?: PriceTable) {
    if (this.isRecent(this.failedAt)) return true;
    return stored !== undefined && this.isRecent(await this.tables.lastAttempt());
  }

  private isRecent(attempt?: string) {
    if (attempt === undefined) return false;
    const elapsed = this.millisecondsSince(attempt);
    return elapsed >= 0 && elapsed < PricesRetryAfterMs;
  }

  private async rememberAttempt() {
    try {
      await this.tables.saveAttempt(this.clock.now().toISOString());
      return true;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return false;
    }
  }

  private millisecondsSince(instant: string) {
    return this.clock.now().getTime() - Date.parse(instant);
  }
}
