export type ProcessRequest = {
  command: string;
  args: string[];
  env?: Record<string, string | undefined>;
  cwd?: string;
  timeoutMs?: number;
  killGraceMs?: number;
  stdinFile?: string;
  isAwayFromTerminal?: boolean;
};

export type ProcessResult = { code: number; stdout: string; stderr: string };

export type PipedProcess = {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
  exited: Promise<{ code: number; stderr: string; failure?: string }>;
  end(): void;
  kill(): void;
};

export abstract class ProcessRunner {
  abstract run(request: ProcessRequest): Promise<ProcessResult>;
  abstract open(request: ProcessRequest): PipedProcess;
  abstract detach(request: ProcessRequest): number | undefined;
  abstract killOpen(): void;
  abstract which(command: string, path: string): string | undefined;
  abstract isAlive(pid: number): boolean;
}
