import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { versionFrom } from '@favo/domain/machines/machine';
import { installPlanFor } from '@favo/domain/machines/remote-commands';

const ActivationTimeoutMs = 60_000;
const { activate, stagedPath } = installPlanFor('windows', '', 'winbox');
const activateWithoutPath = activate.replace(/powershell \S+ \S+ \S+/, 'ver >nul');

let home: string;
let open: ReturnType<typeof Bun.spawn>[];

function place(...paths: string[]) {
  for (const path of paths) copyFileSync(process.execPath, `${home}/${path}`);
}

function keepOpen(path: string) {
  const command = [`${home}/${path}`, '-e', 'setInterval(() => {}, 1000)'];
  open.push(Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }));
}

async function activateThere() {
  const child = Bun.spawn(['cmd.exe', '/c', `"${activateWithoutPath}"`], {
    cwd: home,
    stdout: 'pipe',
    stderr: 'ignore',
    windowsVerbatimArguments: true,
  });
  return versionFrom(await child.stdout.text());
}

beforeEach(() => {
  home = mkdtempSync(`${tmpdir()}/favo-activation-`);
  open = [];
  mkdirSync(`${home}/.favo/bin`, { recursive: true });
});

afterEach(async () => {
  for (const child of open) child.kill();
  await Promise.all(open.map(({ exited }) => exited));
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe.skipIf(process.platform !== 'win32')('the swap a Windows machine runs', () => {
  it(
    'replaces favo while an older one is still open',
    async () => {
      place('.favo/bin/favo.exe', '.favo/bin/favo.exe.old', stagedPath);
      keepOpen('.favo/bin/favo.exe.old');
      expect(await activateThere()).toBe(Bun.version);
      expect(existsSync(`${home}/${stagedPath}`)).toBe(false);
    },
    ActivationTimeoutMs
  );
  it(
    'gives no version when open programs hold both files, because the old favo is still there',
    async () => {
      place('.favo/bin/favo.exe', '.favo/bin/favo.exe.old', stagedPath);
      keepOpen('.favo/bin/favo.exe.old');
      keepOpen('.favo/bin/favo.exe');
      expect(await activateThere()).toBeUndefined();
      expect(existsSync(`${home}/${stagedPath}`)).toBe(true);
    },
    ActivationTimeoutMs
  );
});
