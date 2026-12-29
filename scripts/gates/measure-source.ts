import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EntryPoint, FastStart, NoMuslLibrary, NoReactDevtools } from '@/build-settings';
import { DebugPackages, PackagesAtStart, QuickCommands } from './budgets';
import type { Measurement } from './gate';

export type Chunk = {
  bytes: number;
  entryPoint?: string;
  inputs: Record<string, unknown>;
  imports: { path: string; kind: string }[];
};
export type Outputs = Record<string, Chunk>;

const Repository = join(import.meta.dir, '../..');
const Probe = join(import.meta.dir, 'record-started-work.ts');
const CommandLimitMs = 30_000;
const LeftoverOutputMs = 1_000;
const WebCode = /\.(?:html|css|js)$/;
const PackageFolder = /^.*node_modules\/((?:@[^/]+\/)?[^/]+)\//;

export async function measureSource() {
  const folder = await mkdtemp(join(tmpdir(), 'favo-gates-'));
  try {
    const [outputs, startedWork, web] = await Promise.all([
      bundle(join(folder, 'bundle')),
      startedWorkOf(join(Repository, EntryPoint), QuickCommands, join(folder, 'work')),
      measureWeb(join(folder, 'web')),
    ]);
    return [
      ...measureBundle(outputs),
      { id: 'startup-work', measured: startedWork.length, details: startedWork },
      ...web,
    ];
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export function measureBundle(outputs: Outputs): Measurement[] {
  const chunks = Object.values(outputs);
  const startup = chunksAtStart(outputs);
  const unexpected = [...foldersByPackage(startup).keys()].filter((name) => !PackagesAtStart.includes(name));
  const packages = foldersByPackage(chunks);
  const debugging = DebugPackages.filter((name) => packages.has(name));
  const duplicates = [...packages].filter(([, folders]) => folders.size > 1);
  return [
    { id: 'startup-code', measured: totalOf(startup) },
    { id: 'startup-packages', measured: unexpected.length, details: unexpected },
    { id: 'bundle-code', measured: totalOf(chunks) },
    { id: 'debug-packages', measured: debugging.length, details: debugging },
    {
      id: 'duplicate-packages',
      measured: duplicates.length,
      details: duplicates.map(([name, folders]) => `${name}: ${[...folders].join(' and ')}`),
    },
  ];
}

export async function startedWorkOf(
  entryPoint: string,
  commands: string[][],
  folder: string,
  timeout = CommandLimitMs
) {
  const perCommand = await Promise.all(
    commands.map(async (command, index) => {
      const home = join(folder, String(index));
      const log = join(home, 'started.log');
      await Bun.write(log, '');
      const env = {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: home,
        USERPROFILE: home,
        FAVO_HOME: join(home, 'favo'),
        FAVO_STARTED_WORK: log,
        SSH_CONNECTION: 'a login over ssh',
      };
      const problem = await problemOf([process.execPath, '--preload', Probe, entryPoint, ...command], { env, timeout });
      const started = (await Bun.file(log).text()).split('\n').filter(Boolean);
      if (problem && started.length === 0) throw new Error(problem);
      return started.map((work) => `favo ${command.join(' ')}: ${work}`);
    })
  );
  return perCommand.flat();
}

export async function measureWeb(folder: string): Promise<Measurement[]> {
  await run([process.execPath, join(Repository, 'apps/web/scripts/build.ts'), folder]);
  const names = await readdir(folder, { recursive: true });
  const entries = await Promise.all(names.map(async (name) => ({ name, entry: await stat(join(folder, name)) })));
  const files = entries.flatMap(({ name, entry }) => (entry.isFile() ? [{ name, size: entry.size }] : []));
  const largest = files.toSorted((left, right) => right.size - left.size).slice(0, 5);
  return [
    { id: 'web-code', measured: sizeOf(files.filter(({ name }) => WebCode.test(name))) },
    { id: 'web-total', measured: sizeOf(files), details: largest.map(({ name, size }) => `${name}: ${size} bytes`) },
  ];
}

async function bundle(folder: string): Promise<Outputs> {
  const metafile = join(folder, 'meta.json');
  const settings = [...FastStart, NoMuslLibrary, NoReactDevtools, '--target=bun', '--external=@opentui/core-*'];
  await run([process.execPath, 'build', ...settings, `--outdir=${folder}`, `--metafile=${metafile}`, EntryPoint]);
  return (await Bun.file(metafile).json()).outputs;
}

function chunksAtStart(outputs: Outputs) {
  const start = Object.values(outputs).filter(({ entryPoint }) =>
    entryPoint?.replaceAll('\\', '/').endsWith(EntryPoint)
  );
  if (start.length !== 1) throw new Error(`Expected one chunk that starts at ${EntryPoint}, found ${start.length}`);
  const loaded = new Set(start);
  for (const { imports } of loaded) {
    for (const { path, kind } of imports) {
      const chunk = outputs[path];
      if (chunk && kind !== 'dynamic-import') loaded.add(chunk);
    }
  }
  return [...loaded];
}

function foldersByPackage(chunks: Chunk[]) {
  const found = new Map<string, Set<string>>();
  for (const input of chunks.flatMap(({ inputs }) => Object.keys(inputs))) {
    const [folder, name] = PackageFolder.exec(input.replaceAll('\\', '/')) ?? [];
    if (folder && name) found.set(name, (found.get(name) ?? new Set()).add(folder));
  }
  return found;
}

function totalOf(chunks: Chunk[]) {
  return chunks.reduce((total, { bytes }) => total + bytes, 0);
}

async function run(command: string[]) {
  const problem = await problemOf(command);
  if (problem) throw new Error(problem);
}

async function problemOf(
  command: string[],
  limits: { env?: Record<string, string | undefined>; timeout?: number } = {}
) {
  const { env = process.env, timeout } = limits;
  const child = Bun.spawn(command, {
    cwd: Repository,
    env,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
    timeout,
    killSignal: 'SIGKILL',
  });
  const errors = new Response(child.stderr).text();
  const code = await child.exited;
  if (code === 0) return undefined;
  const ending = child.signalCode
    ? `was stopped by ${child.signalCode}, with a limit of ${timeout} ms`
    : `ended with ${code}`;
  const printed = await Promise.race([errors, Bun.sleep(LeftoverOutputMs)]);
  return `${command.join(' ')} ${ending}\n${printed ?? ''}`;
}

function sizeOf(files: { size: number }[]) {
  return files.reduce((total, { size }) => total + size, 0);
}
