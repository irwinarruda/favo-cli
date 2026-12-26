import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FavoVersion } from '@favo/contracts/version';
import { assetNameOn } from '@favo/domain/machines/machine';
import { removeFolder } from './support/remove-folder';

setDefaultTimeout(120_000);

const Repository = join(import.meta.dir, '../../..');
const Newer = '99.0.0';
const isWindows = process.platform === 'win32';
const Program = isWindows ? 'favo.exe' : 'favo';
const PackedAsset = `${assetNameOn(process.platform, process.arch)}.gz`;
const SumsPath = `/releases/download/v${Newer}/SHA256SUMS`;
const AssetPath = `/releases/download/v${Newer}/${PackedAsset}`;

let root: string;
let home: string;
let bin: string;
let packed: Uint8Array<ArrayBuffer>;
let sha256: string;
let latest: string;
let server: ReturnType<typeof Bun.serve>;

async function compile(entry: string, outfile: string) {
  const command = [process.execPath, 'build', '--compile', '--define=process.env.OPENTUI_LIBC="glibc"'];
  const build = Bun.spawn([...command, `--outfile=${outfile}`, entry], { cwd: Repository, stderr: 'pipe' });
  const problem = await new Response(build.stderr).text();
  if ((await build.exited) !== 0) throw new Error(problem);
}

async function runFavo(...args: string[]) {
  const child = Bun.spawn([`${bin}/${Program}`, ...args], {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FAVO_HOME: `${home}/.favo`,
      FAVO_RELEASE_BASE_URL: `http://127.0.0.1:${server.port}/releases/download`,
    },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

beforeAll(async () => {
  root = mkdtempSync(`${tmpdir()}/favo-standalone-`).replaceAll('\\', '/');
  await Promise.all([
    compile('apps/cli/src/main.ts', `${root}/${Program}`),
    compile('apps/cli/test/support/newer-favo.ts', `${root}/newer-${Program}`),
  ]);
  packed = Bun.gzipSync(await Bun.file(`${root}/newer-${Program}`).bytes(), { level: 1 });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === '/releases/latest') return Response.redirect(`/releases/tag/v${latest}`, 302);
      if (pathname === SumsPath) return new Response(`${sha256}  ${PackedAsset}\n`);
      if (pathname === AssetPath) return new Response(packed);
      return new Response('Not Found', { status: 404 });
    },
  });
});

beforeEach(() => {
  home = mkdtempSync(`${root}/home-`);
  bin = `${home}/.favo/bin`;
  mkdirSync(bin, { recursive: true });
  copyFileSync(`${root}/${Program}`, `${bin}/${Program}`);
  latest = Newer;
  sha256 = new Bun.CryptoHasher('sha256').update(packed).digest('hex');
});

afterAll(async () => {
  await server.stop(true);
  await removeFolder(root);
});

describe('a standalone favo that updates itself', () => {
  it('replaces its own running binary and restarts as the new one', async () => {
    const { stdout, stderr, code } = await runFavo('update', '--machine', 'local');
    expect(stderr).toBe('');
    expect(stdout).toContain(`favo ${FavoVersion} → ${Newer}`);
    expect(code).toBe(0);
    expect(JSON.parse(readFileSync(`${home}/.favo/restarted`, 'utf8'))).toEqual([
      'update',
      '--skip-favo',
      '--favo-only',
      '--machine',
      'local',
    ]);
    expect((await runFavo('--version')).stdout.trim()).toBe(Newer);
    const aside = readdirSync(bin).filter((name) => name !== Program);
    expect(aside).toHaveLength(isWindows ? 1 : 0);
  });
  it('stays as it is when the download does not match its published hash', async () => {
    sha256 = 'a'.repeat(64);
    const { stdout, code } = await runFavo('update', '--machine', 'local');
    expect(code).toBe(1);
    expect(stdout).toContain(`${PackedAsset} (favo ${Newer}) failed its checksum.`);
    expect(stdout).toContain('favo did not update here, so nothing else was touched.');
    expect(existsSync(`${home}/.favo/restarted`)).toBe(false);
    expect((await runFavo('--version')).stdout.trim()).toBe(FavoVersion);
    expect(readdirSync(bin)).toEqual([Program]);
  });
  it('says so when it is already the newest', async () => {
    latest = FavoVersion;
    const { stdout, code } = await runFavo('update', '--machine', 'local');
    expect(code).toBe(0);
    expect(stdout).toContain(`There is no favo newer than ${FavoVersion}.`);
    expect(existsSync(`${home}/.favo/restarted`)).toBe(false);
  });
});
