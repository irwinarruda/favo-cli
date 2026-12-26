import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createFakeRelease, type FakeRelease, Repository } from './support/fake-release';

const Script = join(Repository, 'scripts/install.sh');
const Assets = ['favo-darwin-arm64', 'favo-darwin-x64', 'favo-linux-x64', 'favo-linux-arm64'];
const Asset = `favo-${process.platform}-${process.arch}`;
const SystemPath = '/usr/bin:/bin:/usr/sbin:/sbin';

type InstallOptions = { env?: Record<string, string>; args?: string[]; cwd?: string };

function programFor(version: string) {
  const entries = Assets.map((name) => [name, Buffer.from(`#!/bin/sh\n# ${name}\necho ${version}\n`)]);
  return Object.fromEntries(entries) as Record<string, Uint8Array>;
}

describe.skipIf(process.platform === 'win32')('install.sh', () => {
  let release: FakeRelease;
  let home: string;
  let binary: string;
  let command: string;

  beforeAll(async () => {
    release = await createFakeRelease({ latest: '1.10.0', programs: programFor('1.10.0') });
    release.publish('1.9.0', programFor('1.9.0'));
  });

  beforeEach(() => {
    home = release.newFolder();
    binary = `${home}/.favo/bin/favo`;
    command = `${home}/.local/bin/favo`;
  });

  afterAll(() => release.close());

  async function install({ env = {}, args = [], cwd }: InstallOptions = {}) {
    const child = Bun.spawn(['bash', '-s', '--', ...args], {
      env: { PATH: SystemPath, HOME: home, SHELL: '/bin/zsh', FAVO_RELEASE_BASE_URL: release.baseUrl, ...env },
      cwd,
      stdin: Bun.file(Script),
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

  function toolsFolder(tools: Record<string, string>) {
    const folder = release.newFolder();
    for (const [name, body] of Object.entries(tools)) writeFileSync(`${folder}/${name}`, body, { mode: 0o755 });
    return `${folder}:${SystemPath}`;
  }

  function reportedBy(system: string, machine: string, sysctl = 0) {
    return toolsFolder({
      uname: `#!/bin/sh\n[ "$1" = -s ] && echo ${system} || echo ${machine}\n`,
      sysctl: `#!/bin/sh\necho ${sysctl}\n`,
      ldd: '#!/bin/sh\necho "ldd (GNU libc) 2.39"\n',
    });
  }

  it('is valid bash, and does nothing when its download stops halfway', async () => {
    expect(Bun.spawnSync(['bash', '-n', Script]).exitCode).toBe(0);
    const whole = readFileSync(Script, 'utf8');
    const half = release.writeFile('half.sh', whole.slice(0, whole.lastIndexOf('main "$@"')));
    const run = Bun.spawnSync(['bash', half], { env: { PATH: SystemPath, HOME: home } });
    expect(run.stdout.toString()).toBe('');
    expect(readdirSync(home)).toEqual([]);
  });
  it('installs the newest release as one runnable file with a link on the usual path', async () => {
    const { stdout, stderr, code } = await install();
    expect({ stderr, code }).toEqual({ stderr: '', code: 0 });
    expect(stdout).toContain(`favo 1.10.0 is at ${binary}`);
    expect(statSync(binary).mode & 0o777).toBe(0o755);
    expect(readdirSync(`${home}/.favo/bin`)).toEqual(['favo']);
    expect(readlinkSync(command)).toBe(binary);
    expect(Bun.spawnSync([command, '--version']).stdout.toString()).toBe('1.10.0\n');
  });
  it.each([
    ['FAVO_VERSION=1.9.0', { env: { FAVO_VERSION: '1.9.0' } }],
    ['FAVO_VERSION=v1.9.0', { env: { FAVO_VERSION: 'v1.9.0' } }],
    ['an argument', { args: ['1.9.0'] }],
  ])('installs the version named by %s, without looking for the newest', async (_how, options: InstallOptions) => {
    release.requests.length = 0;
    expect((await install(options)).stdout).toContain('favo 1.9.0 is at');
    expect(release.requests).not.toContain('/releases/latest');
  });
  it('installs into a folder you choose, with no link elsewhere', async () => {
    const folder = `${home}/my tools`;
    expect((await install({ env: { FAVO_INSTALL_DIR: folder } })).code).toBe(0);
    expect(readdirSync(folder)).toEqual(['favo']);
    expect(existsSync(`${home}/.local`)).toBe(false);
    expect(existsSync(`${home}/.favo`)).toBe(false);
  });
  it('swaps the file whole, so a favo that is running keeps its own', async () => {
    await install({ args: ['1.9.0'] });
    const before = lstatSync(binary).ino;
    expect((await install()).code).toBe(0);
    expect(lstatSync(binary).ino).not.toBe(before);
    expect(readFileSync(binary, 'utf8')).toContain('1.10.0');
  });
  it('refuses a download that does not match its hash, and keeps the favo already there', async () => {
    await install({ args: ['1.9.0'] });
    const path = `/releases/download/v1.10.0/${Asset}.gz`;
    const genuine = release.files.get(path)!;
    try {
      release.files.set(path, Bun.gzipSync('#!/bin/sh\necho tampered\n'));
      const { stderr, code } = await install();
      expect(code).toBe(1);
      expect(stderr).toContain(`favo: ${Asset}.gz does not match its published hash`);
      expect(readFileSync(binary, 'utf8')).toContain('1.9.0');
      expect(readdirSync(`${home}/.favo/bin`)).toEqual(['favo']);
    } finally {
      release.files.set(path, genuine);
    }
  });
  it('refuses a release that publishes no hash for this system', async () => {
    release.publish('1.8.0', { 'favo-other-x64': Buffer.from('x') });
    release.files.set(`/releases/download/v1.8.0/${Asset}.gz`, 'x');
    const { stderr, code } = await install({ args: ['1.8.0'] });
    expect(code).toBe(1);
    expect(stderr).toContain(`publishes no hash for ${Asset}.gz`);
    expect(existsSync(binary)).toBe(false);
  });
  it('refuses to install what it cannot check', async () => {
    const tools = release.newFolder();
    for (const tool of ['uname', 'curl', 'gzip', 'mktemp', 'awk', 'rm', 'cut', 'grep', 'mkdir', 'bash']) {
      symlinkSync(Bun.which(tool)!, `${tools}/${tool}`);
    }
    const { stderr, code } = await install({ env: { PATH: tools } });
    expect(code).toBe(1);
    expect(stderr).toContain('sha256sum or shasum is needed');
    expect(existsSync(binary)).toBe(false);
  });
  it('keeps the favo already there when the new one does not start', async () => {
    await install({ args: ['1.9.0'] });
    release.publish('1.7.0', { [Asset]: Buffer.from('#!/bin/sh\nexit 1\n') });
    const { stderr, code } = await install({ args: ['1.7.0'] });
    expect(code).toBe(1);
    expect(stderr).toContain('favo 1.7.0 does not start on this computer');
    expect(readFileSync(binary, 'utf8')).toContain('1.9.0');
    expect(readdirSync(`${home}/.favo/bin`)).toEqual(['favo']);
  });
  it.each([
    ['Darwin', 'arm64', 0, 'favo-darwin-arm64'],
    ['Darwin', 'x86_64', 0, 'favo-darwin-x64'],
    ['Darwin', 'x86_64', 1, 'favo-darwin-arm64'],
    ['Linux', 'x86_64', 0, 'favo-linux-x64'],
    ['Linux', 'aarch64', 0, 'favo-linux-arm64'],
  ])('picks the binary for %s on %s (Rosetta %i)', async (system, machine, rosetta, asset) => {
    expect((await install({ env: { PATH: reportedBy(system, machine, rosetta) } })).code).toBe(0);
    expect(readFileSync(binary, 'utf8')).toContain(`# ${asset}\n`);
  });
  it.each([
    ['Linux', 'riscv64', 'there is no favo for riscv64'],
    ['MINGW64_NT-10.0', 'x86_64', 'install.ps1'],
  ])('says plainly that %s on %s is not supported', async (system, machine, reason) => {
    const { stderr, code } = await install({ env: { PATH: reportedBy(system, machine) } });
    expect(code).toBe(1);
    expect(stderr).toContain(reason);
    expect(readdirSync(home)).toEqual([]);
  });
  it('refuses musl before downloading anything', async () => {
    const PATH = toolsFolder({
      uname: '#!/bin/sh\n[ "$1" = -s ] && echo Linux || echo x86_64\n',
      ldd: '#!/bin/sh\necho "musl libc (x86_64)" >&2\nexit 1\n',
    });
    release.requests.length = 0;
    const { stderr, code } = await install({ env: { PATH } });
    expect(code).toBe(1);
    expect(stderr).toContain('favo needs glibc');
    expect(release.requests).toEqual([]);
  });
  it.each(['latest', '1.2', '1.2.3; rm -rf /'])('refuses the version "%s"', async (version) => {
    const { stderr, code } = await install({ env: { FAVO_VERSION: version } });
    expect(code).toBe(1);
    expect(stderr).toContain('is not a version');
  });
  it('says when a version was never released', async () => {
    const { stderr, code } = await install({ args: ['0.0.9'] });
    expect(code).toBe(1);
    expect(stderr).toContain('could not download favo 0.0.9');
  });
  it('explains the PATH only when the folder is missing from it', async () => {
    expect((await install()).stdout).toContain(`export PATH="${home}/.local/bin:$PATH"' >> ~/.zshrc`);
    expect((await install({ env: { SHELL: '/usr/bin/fish' } })).stdout).toContain('fish_add_path');
    const PATH = `${home}/.local/bin:${SystemPath}`;
    expect((await install({ env: { PATH } })).stdout).not.toContain('PATH');
  });
  it('names another favo that would run instead of this one', async () => {
    const PATH = `${toolsFolder({ favo: '#!/bin/sh\n' })}:${home}/.local/bin`;
    expect((await install({ env: { PATH } })).stdout).toContain('Another favo comes first on your PATH: ');
  });
  it('says which favo the link opened before', async () => {
    mkdirSync(`${home}/.local/bin`, { recursive: true });
    symlinkSync('../lib/node_modules/favo-cli/bin/favo.mjs', command);
    expect((await install()).stdout).toContain('opened ../lib/node_modules/favo-cli/bin/favo.mjs until now');
    expect(readlinkSync(command)).toBe(binary);
    expect((await install()).stdout).not.toContain('until now');
  });
  it('installs into the folder you named, not one of that name on your CDPATH', async () => {
    const elsewhere = release.newFolder();
    mkdirSync(`${elsewhere}/tools`);
    const run = await install({ env: { FAVO_INSTALL_DIR: 'tools', CDPATH: elsewhere }, cwd: home });
    expect({ stderr: run.stderr, code: run.code }).toEqual({ stderr: '', code: 0 });
    expect(run.stdout).toContain(`favo 1.10.0 is at ${home}/tools/favo\n`);
    expect(readdirSync(`${home}/tools`)).toEqual(['favo']);
    expect(readdirSync(`${elsewhere}/tools`)).toEqual([]);
  });
  it.each([
    ['a home', '/', ''],
    ['a PATH entry', '', '/'],
    ['both', '/', '/'],
  ])('finds itself on your PATH with a trailing slash on %s', async (_where, afterHome, afterEntry) => {
    const spaced = `${home}/queen bee`;
    mkdirSync(spaced);
    const PATH = `${spaced}/.local/bin${afterEntry}:${SystemPath}`;
    const { stdout, stderr, code } = await install({ env: { HOME: `${spaced}${afterHome}`, PATH } });
    expect({ stderr, code }).toEqual({ stderr: '', code: 0 });
    expect(stdout).not.toContain('PATH');
    expect(Bun.spawnSync([`${spaced}/.local/bin/favo`, '--version']).stdout.toString()).toBe('1.10.0\n');
  });
  it.each(['file', 'folder'])('leaves alone a %s of yours where its link would go', async (kind) => {
    mkdirSync(kind === 'folder' ? command : `${home}/.local/bin`, { recursive: true });
    if (kind === 'file') writeFileSync(command, 'a script of mine');
    const { stderr, code } = await install();
    expect(code).toBe(1);
    expect(stderr).toContain(`${command} is not a link, so it was left alone`);
    expect(existsSync(binary)).toBe(false);
    if (kind === 'file') expect(readFileSync(command, 'utf8')).toBe('a script of mine');
    else expect(readdirSync(command)).toEqual([]);
    expect((await install({ env: { FAVO_INSTALL_DIR: `${home}/tools` } })).code).toBe(0);
  });
  it('replaces a link that opened a folder', async () => {
    const opened = release.newFolder();
    mkdirSync(`${home}/.local/bin`, { recursive: true });
    symlinkSync(opened, command);
    expect((await install()).code).toBe(0);
    expect(readlinkSync(command)).toBe(binary);
    expect(readdirSync(opened)).toEqual([]);
  });
  it('leaves nothing in the temp folder', async () => {
    const temporary = release.newFolder();
    await install({ env: { TMPDIR: temporary } });
    await install({ env: { TMPDIR: temporary }, args: ['0.0.9'] });
    expect(readdirSync(temporary)).toEqual([]);
  });
});
