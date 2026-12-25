import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runTerminalPlan } from '@/run-terminal-plan';
import { removeFolder } from './support/remove-folder';

let root: string;

beforeEach(() => {
  root = mkdtempSync(`${tmpdir()}/favo-plan-`).replaceAll('\\', '/');
});

afterEach(() => removeFolder(root));

function planWith(pidFile: string) {
  return { command: process.execPath, args: ['--version'], env: {}, unsetEnv: [], pidFile };
}

describe('running a program in the terminal', () => {
  const plan = { env: {}, unsetEnv: [] };

  it('gives back its exit code, so a failed ssh can be told from a closed shell', async () => {
    const args = ['-e', 'process.exit(255)'];
    expect(await runTerminalPlan({ ...plan, command: process.execPath, args }, process.env)).toBe(255);
  });
  it('fails with the name of a program that is not installed, and keeps no signal handler', async () => {
    const handlers = process.listenerCount('SIGINT');
    const missing = runTerminalPlan({ ...plan, command: 'favo-no-such-ssh', args: [] }, process.env);
    await expect(missing).rejects.toThrow('favo-no-such-ssh');
    expect(process.listenerCount('SIGINT')).toBe(handlers);
  });
});

describe('the pid file around a provider', () => {
  it('is gone once the provider has exited', async () => {
    const pidFile = `${root}/running/work/claude/launch`;
    expect(await runTerminalPlan(planWith(pidFile), process.env)).toBe(0);
    expect(existsSync(pidFile)).toBe(false);
  });
  it('never gets in the way of the launch when it cannot be written', async () => {
    writeFileSync(`${root}/running`, 'a file where a folder should be');
    expect(await runTerminalPlan(planWith(`${root}/running/work/claude/launch`), process.env)).toBe(0);
  });
});
