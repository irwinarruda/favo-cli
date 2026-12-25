import type { TerminalPlan } from '@favo/domain/terminal/terminal-plan';
import type { ITerminalGateway } from '@/shared/app/gateways/ITerminalGateway';

const ResetScrollRegion = '\x1b7\x1b[r\x1b8';
const ResetTextModes = '\x1b[0m\x1b(B\x0f\x1b[4l\x1b[?7h';
const ResetInputModes = '\x1b[?1l\x1b>\x1b[?1004l';

type SuspendableRenderer = { suspend(): Promise<void>; resume(): Promise<void> };
type TerminalDevice = { write(text: string): void; flushInput(): void };

export class RendererTerminalGateway implements ITerminalGateway {
  constructor(
    private readonly renderer: SuspendableRenderer,
    private readonly runPlan: (plan: TerminalPlan) => Promise<number>,
    private readonly device: TerminalDevice
  ) {}

  async run(plan: TerminalPlan) {
    let isSuspended = false;
    try {
      await this.renderer.suspend();
      isSuspended = true;
      return await this.runPlan(plan);
    } finally {
      if (isSuspended) {
        this.settleDevice();
        await this.renderer.resume();
      }
    }
  }

  private settleDevice() {
    try {
      this.device.write(`${ResetScrollRegion}${ResetTextModes}${ResetInputModes}`);
      this.device.flushInput();
    } catch {}
  }
}
