import type { AccountView } from '@favo/contracts/rpc/views';
import type { ProviderId } from '@favo/domain/providers/provider';
import { Seat } from '@/modules/comb/app/entities/Seat';

export class Account {
  constructor(
    readonly machineId: string,
    readonly name: string,
    readonly displayName: string,
    readonly isPersonal: boolean,
    readonly seats: Seat[],
    readonly hiddenProviders: ProviderId[] = []
  ) {}

  static fromJSON(machineId: string, view: AccountView, hiddenProviders: ProviderId[] = []) {
    const seats = view.seats.map((seat) => Seat.fromJSON(machineId, seat));
    return new Account(machineId, view.name, view.displayName, view.isPersonal, seats, hiddenProviders);
  }

  get key() {
    return `${this.machineId}/${this.name}`;
  }

  get emptyRowKey() {
    return `account:${this.key}`;
  }

  get installedSeats() {
    return this.seats.filter((seat) => seat.isInstalled);
  }

  get visibleSeats() {
    return this.installedSeats.filter((seat) => !this.isProviderHidden(seat.provider));
  }

  get hiddenSeats() {
    return this.installedSeats.filter((seat) => this.isProviderHidden(seat.provider));
  }

  get signedInCount() {
    return this.visibleSeats.filter((seat) => seat.isSignedIn).length;
  }

  isProviderHidden(provider: ProviderId) {
    return this.hiddenProviders.includes(provider);
  }

  withSeat(key: string, change: (seat: Seat) => Seat) {
    if (!this.seats.some((seat) => seat.key === key)) return this;
    const seats = this.seats.map((candidate) => (candidate.key === key ? change(candidate) : candidate));
    return new Account(this.machineId, this.name, this.displayName, this.isPersonal, seats, this.hiddenProviders);
  }

  withHiddenProviders(hiddenProviders: ProviderId[]) {
    return new Account(this.machineId, this.name, this.displayName, this.isPersonal, this.seats, hiddenProviders);
  }
}
