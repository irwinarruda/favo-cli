import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFakeRelease, type FakeRelease, Repository } from './support/fake-release';

setDefaultTimeout(120_000);

const Script = readFileSync(join(Repository, 'scripts/install.ps1'), 'utf8').replaceAll('\r\n', '\n');
const Asset = 'favo-windows-x64.exe';
const AssetPath = `/releases/download/v9.9.9/${Asset}.gz`;
const canChangeUserPath = process.platform === 'win32' && process.env.CI !== undefined;

describe('install.ps1, as written', () => {
  it('has only ASCII, which every PowerShell reads the same way', () => {
    expect([...Script].filter((character) => character.charCodeAt(0) > 127)).toEqual([]);
  });
  it('runs in one block that never closes the terminal it is piped into', () => {
    const code = Script.split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));
    expect(code[0]).toBe('& {');
    expect(code.at(-1)).toBe('}');
    expect(code.filter((line) => /\bexit\b/.test(line))).toEqual([]);
  });
  it('checks the hash before it unpacks, and starts the new favo before it replaces the old one', () => {
    const steps = [
      'Get-FileHash -LiteralPath $packed -Algorithm SHA256',
      'if ($actual -ne $expected) { throw',
      'Expand-Gzip $packed $staged',
      '& $staged --version',
      'Install-Program $staged $program',
      'Add-ToUserPath $bin',
    ];
    const positions = steps.map((step) => Script.lastIndexOf(step));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual(positions.toSorted((left, right) => left - right));
  });
  it('needs no other program', () => {
    expect(Script).toContain('IO.Compression.GzipStream');
    expect(Script).not.toMatch(/^\s*(?:& )?(?:curl|tar|node|npm|gzip)\b/m);
  });
});

describe.skipIf(!canChangeUserPath).each(['powershell', 'pwsh'])('install.ps1, run by %s', (shell) => {
  let release: FakeRelease;
  let folder: string;
  let userPath: string;

  beforeAll(async () => {
    const compiled = join(process.env.RUNNER_TEMP ?? Repository, `fake-favo-${shell}.exe`);
    const entry = join(import.meta.dir, 'support/fake-favo.ts');
    const build = Bun.spawnSync([process.execPath, 'build', '--compile', `--outfile=${compiled}`, entry]);
    expect(build.exitCode).toBe(0);
    const program = await Bun.file(compiled).bytes();
    release = await createFakeRelease({ latest: '9.9.9', programs: { [Asset]: program } });
    copyFileSync(compiled, `${release.root}/fake-favo.exe`);
    userPath = await readUserPath();
  });

  beforeEach(() => {
    folder = release.newFolder().replaceAll('/', '\\');
  });

  afterAll(async () => {
    await run(`[Environment]::SetEnvironmentVariable('Path', $env:SAVED_PATH, 'User')`, { SAVED_PATH: userPath });
    await release.close();
  });

  async function run(command: string, env: Record<string, string> = {}) {
    const child = Bun.spawn([shell, '-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...process.env, FAVO_RELEASE_BASE_URL: release.baseUrl, FAVO_INSTALL_DIR: folder, ...env },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, output: `${stdout}${stderr}`.replaceAll(/\s+/g, ' '), code };
  }

  function install(env?: Record<string, string>, after = '') {
    return run(`irm ${release.origin}/install.ps1 | iex; ${after}`, env);
  }

  async function readUserPath() {
    return (await run(`[Environment]::GetEnvironmentVariable('Path', 'User')`)).stdout.trim();
  }

  it('installs the newest release, runnable in the same window', async () => {
    const { output, code } = await install({}, 'favo --version; "policy: $ErrorActionPreference"');
    expect(code).toBe(0);
    expect(output).toContain(`favo 9.9.9 is at ${folder}\\favo.exe`);
    expect(output).toContain('9.9.9 policy: Continue');
    expect(readdirSync(folder)).toEqual(['favo.exe']);
  });
  it('adds its folder to your PATH once', async () => {
    await install();
    await install();
    const folders = (await readUserPath()).split(';');
    expect(folders.filter((entry) => entry === folder)).toHaveLength(1);
  });
  it('replaces a favo that is running, and clears it away the next time', async () => {
    copyFileSync(`${release.root}/fake-favo.exe`, `${folder}\\favo.exe`);
    const running = Bun.spawn([`${folder}\\favo.exe`, '--wait'], { stdout: 'ignore', stderr: 'ignore' });
    try {
      expect((await install()).output).toContain('favo 9.9.9 is at');
      expect(readdirSync(folder).filter((name) => name.startsWith('favo.exe.old'))).toHaveLength(1);
    } finally {
      running.kill();
      await running.exited;
    }
    await install();
    expect(readdirSync(folder)).toEqual(['favo.exe']);
  });
  it('refuses a download that does not match its hash, and keeps the favo already there', async () => {
    writeFileSync(`${folder}\\favo.exe`, 'the favo already there');
    const genuine = release.files.get(AssetPath)!;
    try {
      release.files.set(AssetPath, Bun.gzipSync('tampered'));
      const { output, code } = await install();
      expect(code).not.toBe(0);
      expect(output).toContain('does not match its published hash');
      expect(readFileSync(`${folder}\\favo.exe`, 'utf8')).toBe('the favo already there');
      expect(readdirSync(folder)).toEqual(['favo.exe']);
    } finally {
      release.files.set(AssetPath, genuine);
    }
  });
  it('installs a pinned version, and refuses one that is not a version', async () => {
    release.requests.length = 0;
    expect((await install({ FAVO_VERSION: 'v9.9.9' })).code).toBe(0);
    expect(release.requests).not.toContain('/releases/latest');
    const target = `${folder}\\other`;
    const refused = await install({ FAVO_VERSION: 'newest', FAVO_INSTALL_DIR: target });
    expect(refused.output).toContain('is not a version');
    expect(existsSync(target)).toBe(false);
  });
});
