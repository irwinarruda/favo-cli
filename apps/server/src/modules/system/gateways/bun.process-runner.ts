import { mergeEnvironment } from '@favo/domain/shared/environment';
import { spawnCommandOf } from '@favo/domain/terminal/terminal-plan';
import { type PipedProcess, type ProcessRequest, ProcessRunner } from '@/modules/system/gateways/process-runner';
import { MaximumLineBytes, readLines, readTail } from '@/shared/rpc/read-lines';

const MissingCommandCode = 127;
const FailedConnectionCode = 1;
const KillGraceMs = 60_000;
const LeftoverSilenceMs = 1_000;
const LeftoverLimitMs = 5_000;
const MaximumStderrBytes = 64 * 1024;

export class BunProcessRunner extends ProcessRunner {
  private readonly openChildren = new Set<Bun.Subprocess>();

  constructor(
    private readonly baseEnv: Record<string, string | undefined>,
    private readonly isCaseInsensitive: boolean,
    private readonly killGraceMs = KillGraceMs
  ) {
    super();
  }

  async run(request: ProcessRequest) {
    try {
      const child = Bun.spawn(spawnCommandOf(request.command, request.args), {
        cwd: request.cwd,
        env: this.environmentOf(request),
        detached: request.isAwayFromTerminal,
        stdin: request.stdinFile ? Bun.file(request.stdinFile) : 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      this.trackOpen(child);
      return await resultOf(child, { timeoutMs: request.timeoutMs, killGraceMs: this.killGraceMs });
    } catch (error) {
      return { code: MissingCommandCode, stdout: '', stderr: error instanceof Error ? error.message : String(error) };
    }
  }

  open(request: ProcessRequest): PipedProcess {
    const child = Bun.spawn(spawnCommandOf(request.command, request.args), {
      cwd: request.cwd,
      env: this.environmentOf(request),
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    this.trackOpen(child);
    const listeners: ((line: string) => void)[] = [];
    const failed = Promise.withResolvers<{ code: number; stderr: string; failure: string }>();
    function failWith(error: unknown) {
      const failure = error instanceof Error ? error.message : String(error);
      child.kill();
      failed.resolve({ code: FailedConnectionCode, stderr: '', failure });
    }
    void readLines(child.stdout, (line) => {
      for (const listener of listeners) listener(line);
    }).catch(failWith);
    const stderr = readTail(child.stderr, MaximumStderrBytes);
    return {
      write(line) {
        void writeLine(child.stdin, line).catch(failWith);
      },
      onLine(listener) {
        listeners.push(listener);
      },
      exited: Promise.race([failed.promise, child.exited.then(async (code) => ({ code, stderr: await stderr }))]),
      end() {
        void endInput(child.stdin).catch(failWith);
      },
      kill() {
        child.kill();
      },
    };
  }

  detach(request: ProcessRequest) {
    try {
      const child = Bun.spawn(spawnCommandOf(request.command, request.args), {
        env: this.environmentOf(request),
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
        detached: true,
      });
      child.unref();
      return child.pid;
    } catch {
      return undefined;
    }
  }

  killOpen() {
    for (const child of this.openChildren) child.kill();
  }

  which(command: string, path: string) {
    return Bun.which(command, { PATH: path }) ?? undefined;
  }

  isAlive(pid: number) {
    try {
      return process.kill(pid, 0);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  }

  private trackOpen(child: Bun.Subprocess) {
    this.openChildren.add(child);
    void child.exited.then(() => this.openChildren.delete(child));
  }

  private environmentOf(request: ProcessRequest) {
    const { baseEnv, isCaseInsensitive } = this;
    return mergeEnvironment({ base: baseEnv, overrides: request.env, isCaseInsensitive });
  }
}

async function resultOf(
  child: Bun.Subprocess<Bun.SpawnOptions.Writable, 'pipe', 'pipe'>,
  { timeoutMs, killGraceMs }: { timeoutMs?: number; killGraceMs: number }
) {
  const timers: Timer[] = [];
  try {
    if (timeoutMs) {
      timers.push(setTimeout(() => child.kill(), timeoutMs));
      timers.push(setTimeout(() => child.kill('SIGKILL'), timeoutMs + killGraceMs));
    }
    const cut = new AbortController();
    let silence: Timer | undefined;
    const options = { signal: cut.signal, onRead: () => silence?.refresh() };
    const [stdout, stderr, code] = await Promise.all([
      readTail(child.stdout, MaximumLineBytes, options),
      readTail(child.stderr, MaximumStderrBytes, options),
      child.exited.then((exitCode) => {
        silence = setTimeout(() => cut.abort(), LeftoverSilenceMs);
        timers.push(
          silence,
          setTimeout(() => cut.abort(), LeftoverLimitMs)
        );
        return exitCode;
      }),
    ]);
    return { code, stdout, stderr };
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }
}

async function writeLine(input: Bun.FileSink, line: string) {
  await input.write(`${line}\n`);
  await input.flush();
}

async function endInput(input: Bun.FileSink) {
  await input.end();
}
