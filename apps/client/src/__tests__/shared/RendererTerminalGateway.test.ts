import { describe, expect, test } from 'bun:test';
import { RendererTerminalGateway } from '@/shared/app/gateways/RendererTerminalGateway';

const plan = { command: 'ssh', args: [], env: {}, unsetEnv: [] };

function gatewayRunning(runPlan: () => Promise<number>) {
  const steps: string[] = [];
  const renderer = {
    async suspend() {
      steps.push('suspend');
    },
    async resume() {
      steps.push('resume');
    },
  };
  const run = () => {
    steps.push('run');
    return runPlan();
  };
  const written: string[] = [];
  const device = {
    write(text: string) {
      steps.push('reset');
      written.push(text);
    },
    flushInput() {
      steps.push('flush');
    },
  };
  return { steps, written, gateway: new RendererTerminalGateway(renderer, run, device) };
}

describe('handing the terminal over', () => {
  test('settles what the program left behind before favo draws or reads again', async () => {
    const { steps, gateway } = gatewayRunning(async () => 3);
    expect(await gateway.run(plan)).toBe(3);
    expect(steps).toEqual(['suspend', 'run', 'reset', 'flush', 'resume']);
  });
  test.each([
    ['the scroll region, keeping the cursor where it was', '\x1b7\x1b[r\x1b8'],
    ['line drawing letters', '\x1b(B'],
    ['insert mode', '\x1b[4l'],
    ['application cursor keys', '\x1b[?1l'],
    ['focus reports', '\x1b[?1004l'],
  ])('undoes %s, which a dropped connection leaves on', async (_name, sequence) => {
    const { written, gateway } = gatewayRunning(async () => 255);
    await gateway.run(plan);
    expect(written.join('')).toContain(sequence);
  });
  test('takes the terminal back when the program cannot start', async () => {
    const { steps, gateway } = gatewayRunning(() => Promise.reject(new Error('no ssh')));
    await expect(gateway.run(plan)).rejects.toThrow('no ssh');
    expect(steps).toEqual(['suspend', 'run', 'reset', 'flush', 'resume']);
  });
});
