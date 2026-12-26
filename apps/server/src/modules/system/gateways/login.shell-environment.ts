import { UpdateVariables } from '@favo/domain/providers/provider';
import { parseJson } from '@favo/domain/shared/parse-json';
import { z } from 'zod';
import type { Clock } from '@/modules/system/gateways/clock';
import type { FileSystem } from '@/modules/system/gateways/file-system';
import type { ProcessRunner } from '@/modules/system/gateways/process-runner';
import { ShellEnvironment } from '@/modules/system/gateways/shell-environment';

const Marker = '__FAVO_PATH__';
const ProbedVariables = ['PATH', ...UpdateVariables];
const ProbeTimeoutMs = 10_000;
const ProbeKillGraceMs = 60_000;
const SavedPathLifetimeMs = 60 * 60_000;
const StartupFiles = [
  '.profile',
  '.bash_profile',
  '.bash_login',
  '.bashrc',
  '.zshenv',
  '.zprofile',
  '.zshrc',
  '.zlogin',
  '.config/fish/config.fish',
];
const SavedPath = z.strictObject({ path: z.string().min(1), savedAt: z.number() });
const SavedPaths = z.record(z.string(), SavedPath);

type LoginShell = {
  command: string;
  home: string;
  directory: string;
  inheritedPath: string;
  savedPathsFile: string;
  isPathResolved?: boolean;
};

export const ShellProbe = `printf '${Marker}%s' ${ProbedVariables.map((name) => `"$${name}"`).join(' ')}; printf '${Marker}'`;

export class LoginShellEnvironment extends ShellEnvironment {
  private saved?: Promise<z.infer<typeof SavedPath> | undefined>;
  private probing?: Promise<Record<string, string>>;

  constructor(
    private readonly processes: ProcessRunner,
    private readonly fileSystem: FileSystem,
    private readonly clock: Clock,
    private readonly shell: LoginShell
  ) {
    super();
  }

  async path() {
    const refreshedPath = (await this.probing)?.PATH;
    return refreshedPath ?? (await this.savedPath()) ?? (await this.probed()).PATH ?? this.shell.inheritedPath;
  }

  override async variables() {
    const { PATH: _path, ...variables } = await this.probed();
    return variables;
  }

  override async refresh() {
    await this.probed();
  }

  override async forget() {
    try {
      this.saved = undefined;
      await this.fileSystem.unlink(this.shell.savedPathsFile);
    } catch {}
  }

  private probed() {
    this.probing ??= this.probe();
    return this.probing;
  }

  private async probe() {
    const key = await this.savedPathKey();
    const result = await this.processes.run({
      command: this.shell.command,
      args: ['-ilc', ShellProbe],
      timeoutMs: ProbeTimeoutMs,
      killGraceMs: ProbeKillGraceMs,
      isAwayFromTerminal: true,
    });
    const [, ...values] = result.stdout.split(Marker);
    const pairs = ProbedVariables.map((name, index) => [name, values[index]]);
    const variables = Object.fromEntries(pairs.filter(([, value]) => value)) as Record<string, string>;
    if (result.code === 0 && variables.PATH) await this.save(key, variables.PATH);
    return variables;
  }

  private async savedPath() {
    if (this.shell.isPathResolved) return this.shell.inheritedPath;
    this.saved ??= this.readSavedPath();
    const saved = await this.saved;
    return saved && this.isUnexpired(saved.savedAt) ? saved.path : undefined;
  }

  private async readSavedPath() {
    const [key, saved] = await Promise.all([this.savedPathKey(), this.unexpiredPaths()]);
    return saved[key];
  }

  private async save(key: string, path: string) {
    try {
      const saved = { ...(await this.unexpiredPaths()), [key]: { path, savedAt: this.clock.now().getTime() } };
      await this.fileSystem.replaceText(this.shell.savedPathsFile, `${JSON.stringify(saved)}\n`);
    } catch {}
  }

  private async unexpiredPaths() {
    const text = await this.fileSystem.readText(this.shell.savedPathsFile);
    const { data = {} } = SavedPaths.safeParse(parseJson(text ?? ''));
    return Object.fromEntries(Object.entries(data).filter(([, { savedAt }]) => this.isUnexpired(savedAt)));
  }

  private isUnexpired(savedAt: number) {
    const now = this.clock.now().getTime();
    return savedAt <= now && now - savedAt < SavedPathLifetimeMs;
  }

  private async savedPathKey() {
    const { command, home, directory, inheritedPath } = this.shell;
    const startupFiles = await Promise.all(StartupFiles.map((name) => this.fileSystem.readText(`${home}/${name}`)));
    const source = JSON.stringify([command, home, directory, inheritedPath, startupFiles]);
    return new Bun.CryptoHasher('sha256').update(source).digest('hex');
  }
}
