// Opens favo's comb in a real terminal, asks for the key help, and quits. Fails
// if a screen never shows or favo does not exit with 0. Every other check runs
// commands that draw nothing, and the comb is a part of the binary they never load.
//
// Usage: npm install --prefix .github/scripts --no-save --ignore-scripts @lydell/node-pty@1.1.0
//        node .github/scripts/open-comb.mjs <favo binary>
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from '@lydell/node-pty';

const FirstFrameText = 'personal';
const HelpText = 'update favo everywhere';
const QuitKeys = ['\x1b', 'q'];
const PressEveryMs = 500;
const GiveUpAfterMs = 60_000;

const home = mkdtempSync(join(tmpdir(), 'favo-comb-'));
const { FAVO_HOME: _, ...environment } = process.env;
const env = { ...environment, HOME: home, TERM: 'xterm-256color' };
const comb = spawn(resolve(process.argv[2]), [], { cols: 140, rows: 40, cwd: home, env });
let screen = '';
let quitPresses = 0;

function fail(reason) {
  console.error(`::error::${reason}. The last thing favo drew:\n${JSON.stringify(screen.slice(-4_000))}`);
  process.exit(1);
}

comb.onData((data) => {
  screen += data;
});
comb.onExit(({ exitCode, signal }) => {
  if (exitCode !== 0) fail(`favo ended with exit code ${exitCode}, signal ${signal}`);
  if (!screen.includes(HelpText)) fail('favo closed before the comb and its key help showed');
  console.log('favo opened the comb, showed the key help, and quit');
  process.exit(0);
});
setInterval(() => {
  if (!screen.includes(FirstFrameText)) return;
  if (!screen.includes(HelpText)) return comb.write('?');
  comb.write(QuitKeys[quitPresses++ % QuitKeys.length]);
}, PressEveryMs);
setTimeout(() => fail('The comb did not show and quit in time'), GiveUpAfterMs);
