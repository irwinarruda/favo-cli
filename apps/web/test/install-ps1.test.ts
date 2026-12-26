import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFakeRelease, type FakeRelease, Repository } from './support/fake-release';

setDefaultTimeout(120_000);

const Script = readFileSync(join(Repository, 'scripts/install.ps1'), 'utf8').replaceAll('\r\n', '\n');
const Asset = 'favo-windows-x64.exe';
const AssetPath = `/releases/download/v9.9.9/${Asset}.gz`;
const MovingPrograms = /^ {2}function Move-Program[\s\S]*?^ {2}}$[\s\S]*?^ {2}function Install-Program[\s\S]*?^ {2}}$/m;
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

  function movingPrograms() {
    return `$ErrorActionPreference = 'Stop'; ${MovingPrograms.exec(Script)![0]}`;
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
  it('installs into a folder with spaces and brackets in its name, and still clears it', async () => {
    const target = `${folder}\\my tools [1]`;
    mkdirSync(target);
    writeFileSync(`${target}\\favo.exe`, 'the favo already there');
    writeFileSync(`${target}\\favo.exe.old.earlier`, 'left aside');
    const { output, code } = await install({ FAVO_INSTALL_DIR: target }, 'favo --version');
    expect(output).toContain(`favo 9.9.9 is at ${target}\\favo.exe`);
    expect(code).toBe(0);
    expect(readdirSync(target)).toEqual(['favo.exe']);
  });
  it('puts the old favo back when the new one cannot take its place', async () => {
    writeFileSync(`${folder}\\favo.exe`, 'the favo already there');
    const { output, code } = await run(
      `${movingPrograms()}; Install-Program '${folder}\\missing.exe' '${folder}\\favo.exe'`
    );
    expect(code).not.toBe(0);
    expect(output).toContain('favo: could not move');
    expect(readFileSync(`${folder}\\favo.exe`, 'utf8')).toBe('the favo already there');
    expect(readdirSync(folder)).toEqual(['favo.exe']);
  });
  it('waits for an antivirus that still holds the new favo', async () => {
    writeFileSync(`${folder}\\favo.exe`, 'the favo already there');
    writeFileSync(`${folder}\\favo.new.exe`, 'the new favo');
    const hold = [
      `$held = [IO.File]::Open('${folder}\\favo.new.exe', 'Open', 'Read', 'None')`,
      '$other = [PowerShell]::Create()',
      "$null = $other.AddScript('param($held) Start-Sleep -Milliseconds 300; $held.Dispose()').AddArgument($held)",
      '$null = $other.BeginInvoke()',
    ].join('; ');
    const { output, code } = await run(
      `${movingPrograms()}; ${hold}; Install-Program '${folder}\\favo.new.exe' '${folder}\\favo.exe'`
    );
    expect({ output, code }).toEqual({ output: '', code: 0 });
    expect(readFileSync(`${folder}\\favo.exe`, 'utf8')).toBe('the new favo');
    expect(readdirSync(folder)).toEqual(['favo.exe']);
  });
  it('keeps the variables in your PATH as you wrote them', async () => {
    const environment = "[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)";
    await run(`(${environment}).SetValue('Path', '%SystemRoot%\\mine;C:\\plain', 'ExpandString')`);
    await install();
    const { stdout } = await run(`(${environment}).GetValue('Path', '', 'DoNotExpandEnvironmentNames')`);
    expect(stdout.trim()).toBe(`%SystemRoot%\\mine;C:\\plain;${folder}`);
  });
  it('says plainly when it cannot find the newest release', async () => {
    const { output, code } = await install({ FAVO_RELEASE_BASE_URL: `${release.origin}/nowhere/download` });
    expect(code).not.toBe(0);
    expect(output).toContain('favo: could not reach GitHub to find the newest release');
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
