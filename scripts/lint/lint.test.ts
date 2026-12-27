import { afterAll, describe, expect, it } from 'bun:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const Repository = join(import.meta.dir, '../..');
const Biome = join(Repository, 'node_modules/@biomejs/biome/bin/biome');

type Case = { rule: string; file: string; bad: string; good: string };

const Cases: Case[] = [
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/cli/test/parent.ts',
    bad: "import { a } from '../a';\nexport const b = a;",
    good: "import { a } from './a';\nexport const b = a;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'packages/domain/src/a/import.ts',
    bad: "import { readFile } from 'node:fs/promises';\nexport const a = readFile;",
    good: "import { z } from 'zod';\nimport { b } from '#domain/b';\nimport { c } from './c';\nexport const a = [b, c, z];",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'packages/domain/src/a/type-import.ts',
    bad: "import type { FC } from 'react';\nexport type A = FC;",
    good: "import type { z } from 'zod';\nexport type A = z.ZodType;",
  },
  {
    rule: 'lint/style/noRestrictedGlobals',
    file: 'packages/domain/src/a/global.ts',
    bad: 'export const a = process.platform;',
    good: 'export const a = 1;',
  },
  {
    rule: 'plugin',
    file: 'packages/domain/src/a/clock.ts',
    bad: 'export const a = Date.now();',
    good: "export const a = new Date('2026-01-01');",
  },
  {
    rule: 'plugin',
    file: 'packages/domain/src/a/new-date.ts',
    bad: 'export const a = new Date();',
    good: 'export const a = Date.parse;',
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'packages/contracts/src/rpc/a.ts',
    bad: "import { a } from '@/a';\nexport const b = a;",
    good: "import { a } from '@favo/domain/a';\nimport { c } from '#contracts/c';\nexport const b = [a, c];",
  },
  {
    rule: 'lint/style/noProcessEnv',
    file: 'apps/server/src/modules/a/services/a.service.ts',
    bad: 'export const a = process.env.HOME;',
    good: 'export const a = process.platform;',
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/production.ts',
    bad: "import { A } from '@/modules/a/gateways/scripted.ssh';\nexport const a = A;",
    good: "import { A } from '@/modules/a/gateways/open.ssh';\nexport const a = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/client/src/modules/a/app/services/AService.ts',
    bad: "import { useState } from 'react';\nexport const a = useState;",
    good: "import { create } from 'zustand';\nexport const a = create;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/client/src/modules/a/app/services/OtherService.ts',
    bad: "import { A } from '@/modules/a/screens/A';\nexport const a = A;",
    good: "import { A } from '@/modules/a/app/entities/A';\nexport const a = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/client/src/modules/a/screens/A/index.tsx',
    bad: "import { container } from '@/shared/container';\nexport const a = container;",
    good: "import { useApp } from '@/shared/stores/app';\nexport const a = useApp;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/client/src/modules/a/components/B.tsx',
    bad: "import type { IB } from '@/modules/a/app/repositories/IB';\nexport type A = IB;",
    good: "import type { B } from '@/modules/a/app/entities/B';\nexport type A = B;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/client/src/shared/container/app.ts',
    bad: "import { A } from '@/modules/a/app/repositories/TestARepository';\nexport const a = A;",
    good: "import { A } from '@/modules/a/app/repositories/ApiARepository';\nexport const a = A;",
  },
  {
    rule: 'plugin',
    file: 'apps/client/src/modules/a/screens/B/store.tsx',
    bad: 'export function useB() {\n  return useApp();\n}',
    good: 'export function useB() {\n  return useApp((state) => state.colors);\n}',
  },
  {
    rule: 'plugin',
    file: 'apps/client/src/modules/a/screens/B/state.tsx',
    bad: 'export function useB() {\n  return useApp.getState().colors;\n}',
    good: 'export function useB() {\n  return useApp((state) => state.machines);\n}',
  },
  {
    rule: 'plugin',
    file: 'apps/client/src/modules/a/screens/B/Row.tsx',
    bad: 'export const Row = memo(View, isSame);',
    good: 'export const Row = memo(View);',
  },
  {
    rule: 'plugin',
    file: 'apps/client/src/modules/a/screens/B/Color.tsx',
    bad: 'export function Color() {\n  return <text fg="#F5A623">a</text>;\n}',
    good: 'export function Color() {\n  return <text fg={colors.accent}>#1 favo</text>;\n}',
  },
  {
    rule: 'plugin',
    file: 'apps/client/src/modules/a/parsers/color.ts',
    bad: "export const Color = '#fff';",
    good: "export const Color = 'accent';",
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/a/utils/a.ts',
    bad: "export type State = 'on' | 'off';",
    good: "export type State = Pick<Machine, 'id' | 'name'>;",
  },
  {
    rule: 'plugin',
    file: 'apps/server/test/a.test.ts',
    bad: "it('a', async () => {\n  expect(run()).rejects.toThrow('a');\n});",
    good: "it('a', async () => {\n  await expect(run()).rejects.toThrow('a');\n});",
  },
  {
    rule: 'lint/nursery/noNull',
    file: 'apps/cli/src/null.ts',
    bad: 'export const a = null;',
    good: 'export const a = undefined;',
  },
  {
    rule: 'lint/style/noEnum',
    file: 'apps/cli/src/enum.ts',
    bad: 'export enum State {\n  on = 1,\n}',
    good: "export const State = { on: 'on' } as const;",
  },
  {
    rule: 'lint/style/noNestedTernary',
    file: 'apps/cli/src/ternary.ts',
    bad: 'export const a = (b: number) => (b > 1 ? 1 : b > 0 ? 2 : 3);',
    good: 'export const a = [Date.now() > 0 ? 1 : 2];',
  },
  {
    rule: 'lint/nursery/useConsistentFunctionStyle',
    file: 'apps/cli/src/arrow.ts',
    bad: 'export const a = () => 1;',
    good: 'export function a() {\n  return 1;\n}',
  },
  {
    rule: 'lint/nursery/useConsistentBooleanName',
    file: 'apps/cli/src/boolean.ts',
    bad: 'export const ready = true;',
    good: 'export const isReady = true;',
  },
  {
    rule: 'lint/nursery/useNullishCoalescing',
    file: 'apps/cli/src/default.ts',
    bad: "export function a(b?: string) {\n  return b || 'c';\n}",
    good: "export function a(b?: string) {\n  return b ?? 'c';\n}",
  },
  {
    rule: 'lint/performance/noBarrelFile',
    file: 'apps/cli/src/index.ts',
    bad: "export { a } from './a';",
    good: "import { a } from './a';\n\na();",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/controllers/usage.controller.ts',
    bad: "import type { A } from '@/modules/usage/repositories/a.repository';\nexport type B = A;",
    good: "import type { A } from '@/modules/usage/services/a.service';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/services/adapter.service.ts',
    bad: "import type { A } from '@/modules/system/gateways/disk.file-system';\nexport type B = A;",
    good: "import type { A } from '@/modules/system/gateways/file-system';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/repositories/a.repository.ts',
    bad: "import type { A } from '@/modules/usage/services/a.service';\nexport type B = A;",
    good: "import type { A } from '@/modules/system/gateways/file-system';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/gateways/disk.a.ts',
    bad: "import type { A } from '@/modules/usage/repositories/a.repository';\nexport type B = A;",
    good: "import type { A } from '@/modules/usage/utils/a';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/utils/a.ts',
    bad: "import type { A } from '@/modules/usage/gateways/a';\nexport type B = A;",
    good: "import type { A } from './b';\nexport type B = A;",
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/accounts/services/up.service.ts',
    bad: "import type { A } from '@/modules/terminal/services/a.service';\nexport type B = A;",
    good: "import type { A } from '@/modules/providers/services/a.service';\nexport type B = A;",
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/accounts/services/lazy.service.ts',
    bad: "export const a = await import('@/modules/usage/services/a.service');",
    good: "export const a = await import('@/modules/accounts/services/a.service');",
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/system/gateways/bun.other.ts',
    bad: "export const a = Bun.spawn(['ls']);",
    good: 'export const a = Bun.file;',
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/system/gateways/node.other.ts',
    bad: "import { spawn } from 'node:child_process';\nexport const a = spawn;",
    good: "import { stat } from 'node:fs/promises';\nexport const a = stat;",
  },
  {
    rule: 'plugin',
    file: 'apps/client/src/blocking.ts',
    bad: "import { readFileSync } from 'node:fs';\nexport const a = ['a'].map(readFileSync);",
    good: "import { readFile } from 'node:fs/promises';\nexport const a = [onSyncDone, State.sync, readFile];",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/blocking-member.ts',
    bad: 'export const a = fs.statSync?.(file);',
    good: 'export const a = fs.stat?.(file);',
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/bun-fetch.ts',
    bad: 'export const a = await Bun.fetch(url);',
    good: "export const a = await fetch('https://favo.irwinarruda.com');",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/http.ts',
    bad: "import { get } from 'node:http';\nexport const a = get;",
    good: "export const a = 'node:http';",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/lazy-http.ts',
    bad: "export const a = await import('https');",
    good: "export const a = await import('./https');",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/blocking-digit.ts',
    bad: "import { pbkdf2Sync } from 'node:crypto';\nexport const a = [pbkdf2Sync];",
    good: "import { pbkdf2 } from 'node:crypto';\nexport const a = [pbkdf2, runSync(), onSync(), isInSync()];",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/blocking-renamed.ts',
    bad: "import { readFileSync as read } from 'node:fs';\nexport const a = read;",
    good: "import { readFile as read } from 'node:fs/promises';\nexport const a = read;",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/blocking-taken-out.ts',
    bad: 'const { readFileSync: read } = fs;\nexport const a = read;',
    good: 'const { readFile: read } = fs;\nexport const a = read;',
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/system/gateways/lazy.other.ts',
    bad: "export const a = await import('node:child_process', {});",
    good: "export const a = await import('node:fs/promises', {});",
  },
  {
    rule: 'plugin',
    file: 'apps/cli/src/lazy-http-options.ts',
    bad: "export const a = await import('node:https', {});",
    good: "export const a = await import('./https', {});",
  },
  {
    rule: 'plugin',
    file: 'apps/server/test/not.test.ts',
    bad: "it('a', async () => {\n  expect(run()).resolves.not.toBe(2);\n});",
    good: "it('a', async () => {\n  await expect(run()).resolves.not.toBe(2);\n});",
  },
  {
    rule: 'plugin',
    file: 'apps/server/src/modules/usage/services/inline-type.service.ts',
    bad: "export type A = import('@/modules/usage/services/b.service').B;",
    good: "import type { B } from '@/modules/usage/services/b.service';\nexport type A = B;",
  },
  {
    rule: 'lint/style/noUnusedTemplateLiteral',
    file: 'apps/client/src/modules/a/parsers/backticks.ts',
    bad: 'export const Color = `#ffaa00`;',
    good: "export const Color = 'accent';",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/accounts/helpers/probe.ts',
    bad: "import type { A } from '@/modules/system/gateways/file-system';\nexport type B = A;",
    good: "import type { A } from './a';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/services/up-a-layer.service.ts',
    bad: "import type { A } from '@/modules/usage/controllers/a.controller';\nexport type B = A;",
    good: "import type { A } from '@/modules/usage/repositories/a.repository';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/repositories/adapter.repository.ts',
    bad: "import type { A } from '@/modules/system/gateways/disk.file-system';\nexport type B = A;",
    good: "import type { A } from '@/shared/config/a';\nexport type B = A;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/services/node.service.ts',
    bad: "import { stat } from 'node:fs/promises';\nexport const a = stat;",
    good: "import { z } from 'zod';\nexport const a = z;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/repositories/node.repository.ts',
    bad: "import { stat } from 'node:fs/promises';\nexport const a = stat;",
    good: "import { z } from 'zod';\nexport const a = z;",
  },
  {
    rule: 'lint/style/noRestrictedImports',
    file: 'apps/server/src/modules/usage/controllers/node.controller.ts',
    bad: "import { stat } from 'node:fs/promises';\nexport const a = stat;",
    good: "import { z } from 'zod';\nexport const a = z;",
  },
  {
    rule: 'lint/suspicious/noVar',
    file: 'apps/cli/src/var.ts',
    bad: 'export var a = 1;',
    good: 'export const a = 1;',
  },
  {
    rule: 'lint/style/useConst',
    file: 'apps/cli/src/let.ts',
    bad: 'let a = 1;\nexport const b = [a];',
    good: 'let a = 1;\na = 2;\nexport const b = [a];',
  },
  {
    rule: 'lint/performance/noReExportAll',
    file: 'apps/cli/src/all.ts',
    bad: "export * from './a';",
    good: 'export const a = 1;',
  },
];

const Parents = [
  'packages/domain/src/a/parent.ts',
  'packages/contracts/src/parent.ts',
  'apps/server/src/production.ts',
  'apps/server/src/modules/a/helpers/parent.ts',
  'apps/server/src/modules/a/controllers/parent.controller.ts',
  'apps/server/src/modules/a/services/parent.service.ts',
  'apps/server/src/modules/a/repositories/parent.repository.ts',
  'apps/server/src/modules/a/gateways/parent.ts',
  'apps/server/src/modules/a/utils/parent.ts',
  'apps/client/src/modules/a/app/parent.ts',
  'apps/client/src/modules/a/screens/parent.tsx',
  'apps/client/src/shared/container/app.ts',
];

const Misnamed = [
  'apps/server/src/modules/a/utils/BadName.ts',
  'apps/server/src/modules/usage/services/a.helper.ts',
  'apps/server/src/modules/usage/controllers/a.helper.ts',
  'apps/server/src/modules/usage/repositories/a.helper.ts',
  'apps/client/src/modules/a/bad-name.ts',
];

const folder = await mkdtemp(join(tmpdir(), 'favo-lint-'));
afterAll(() => rm(folder, { recursive: true, force: true }));
const [bad, good, parents] = await Promise.all([
  lintIn('bad', [
    ...Cases.map(({ file, bad }) => [file, bad]),
    ...Misnamed.map((file) => [file, 'export const a = 1;']),
  ]),
  lintIn(
    'good',
    Cases.map(({ file, good }) => [file, good])
  ),
  lintIn(
    'parents',
    Parents.map((file) => [file, "import { a } from '../a';\nexport const b = a;"])
  ),
]);

async function lintIn(side: string, files: string[][]) {
  await Promise.all([
    cp(join(Repository, 'biome.json'), join(folder, side, 'biome.json')),
    cp(import.meta.dir, join(folder, side, 'scripts/lint'), { recursive: true }),
    ...files.map(([file, source]) => Bun.write(join(folder, side, file!), source!)),
  ]);
  const args = ['lint', 'apps', 'packages', '--vcs-enabled=false', '--reporter=json', '--max-diagnostics=none'];
  const child = Bun.spawn([process.execPath, Biome, ...args], {
    cwd: join(folder, side),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [report, problem] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (!report) throw new Error(problem);
  const { diagnostics } = JSON.parse(report) as { diagnostics: { category: string; location: { path: string } }[] };
  return diagnostics.map(({ category, location }) => `${location.path.replaceAll('\\', '/')} ${category}`);
}

describe('the rules in biome.json', () => {
  it.each(Cases)('$rule stops $file', ({ rule, file }) => {
    expect(bad).toContain(`${file} ${rule}`);
  });
  it('leave the good version of each alone', () => {
    expect(good).toEqual([]);
  });
  it.each(Misnamed)('stop a file with a name of another style, or another layer: %s', (file) => {
    expect(bad).toContain(`${file} lint/style/useFilenamingConvention`);
  });
  it.each(Parents)('stop ../ in %s, whose own rule about imports replaces the first one', (file) => {
    expect(parents).toContain(`${file} lint/style/noRestrictedImports`);
  });
});
