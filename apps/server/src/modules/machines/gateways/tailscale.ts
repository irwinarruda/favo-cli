export type TailscalePeer = {
  name: string;
  isOnline: boolean;
  os: string;
  addresses?: string[];
  route?: string;
};

export abstract class Tailscale {
  abstract peers(): Promise<TailscalePeer[]>;
}
