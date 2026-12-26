import type { RpcRequest } from '@favo/contracts/rpc/envelope';
import { Ssh } from '@/modules/machines/gateways/ssh';

type Exit = { code: number; stderr: string; failure?: string };
type Reply = (request: RpcRequest) => string | undefined;

export class ReplyingSsh extends Ssh {
  opened = 0;
  ended = 0;
  killed = 0;
  stopSharingCode = 0;
  readonly stoppedSharing: string[] = [];
  readonly sharing: boolean[] = [];
  private readonly speakers: ((line: string) => void)[] = [];
  private readonly finishers: ((exit: Exit) => void)[] = [];

  constructor(private readonly reply: Reply) {
    super();
  }

  async exec() {
    return { code: 0, stdout: '', stderr: '' };
  }

  async stopSharing(target: string) {
    this.stoppedSharing.push(target);
    await Bun.sleep(1);
    return { code: this.stopSharingCode, stdout: '', stderr: '' };
  }

  async upload() {
    return { code: 0, stdout: '', stderr: '' };
  }

  exit(exit: Exit, session = this.opened) {
    this.finishers[session - 1]?.(exit);
  }

  say(line: string, session = this.opened) {
    this.speakers[session - 1]?.(line);
  }

  open(_target: string, _command: string, { isShared }: { isShared: boolean }) {
    this.opened++;
    this.sharing.push(isShared);
    const listeners: ((line: string) => void)[] = [];
    this.speakers.push((line) => {
      for (const listener of listeners) listener(line);
    });
    const exited = new Promise<Exit>((resolve) => {
      this.finishers.push(resolve);
    });
    return {
      write: (line: string) => {
        const answer = this.reply(JSON.parse(line));
        if (answer === undefined) return;
        queueMicrotask(() => {
          for (const listener of listeners) listener(answer);
        });
      },
      onLine: (listener: (line: string) => void) => {
        listeners.push(listener);
      },
      exited,
      end: () => {
        this.ended++;
      },
      kill: () => {
        this.killed++;
      },
    };
  }
}
