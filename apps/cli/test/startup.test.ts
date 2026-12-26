import { expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

interface Chunk {
  entryPoint?: string;
  inputs: Record<string, unknown>;
  imports: { path: string; kind: string }[];
}

const Main = `${import.meta.dir}/../src/main.ts`;

function filesFrom(chunks: Iterable<Chunk>, folder: RegExp) {
  return [...chunks].flatMap(({ inputs }) => Object.keys(inputs)).filter((file) => folder.test(file));
}

it('starts a command without loading the comb or OpenTUI', async () => {
  const folder = mkdtempSync(`${tmpdir()}/favo-startup-`);
  try {
    const metafile = `${folder}/meta.json`;
    const flags = ['--target=bun', '--splitting', '--external=@opentui/core-*', `--outdir=${folder}`];
    const build = Bun.spawn([process.execPath, 'build', ...flags, `--metafile=${metafile}`, Main], {
      stdout: 'ignore',
      stderr: 'pipe',
    });
    const [errors, exitCode] = await Promise.all([new Response(build.stderr).text(), build.exited]);
    expect({ exitCode, errors }).toMatchObject({ exitCode: 0 });
    const { outputs }: { outputs: Record<string, Chunk> } = await Bun.file(metafile).json();
    const start = Object.values(outputs).filter(({ entryPoint }) => entryPoint?.endsWith('main.ts'));
    const loadedAtStart = new Set(start);
    for (const { imports } of loadedAtStart) {
      for (const { path, kind } of imports) {
        const chunk = outputs[path];
        if (chunk && kind !== 'dynamic-import') loadedAtStart.add(chunk);
      }
    }
    expect(start).toHaveLength(1);
    for (const comb of [/[\\/]client[\\/]src[\\/]/, /[\\/]@opentui[\\/]/]) {
      expect(filesFrom(Object.values(outputs), comb)).not.toEqual([]);
      expect(filesFrom(loadedAtStart, comb)).toEqual([]);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
