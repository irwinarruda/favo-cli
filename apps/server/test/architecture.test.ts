import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const RepoRoot = path.resolve(import.meta.dir, '../../..');
const Doubles = /^(?:scripted|memory|static|fixed|loopback)$/;

function allSourcesIn(directory: string) {
  return readdirSync(path.join(RepoRoot, directory), { recursive: true, encoding: 'utf8' })
    .map((file) => `${directory}/${file.replaceAll('\\', '/')}`)
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('/node_modules/'));
}

function sourcesIn(directory: string) {
  return allSourcesIn(directory).filter((file) => !/\/__tests__\/|\/libs\/zustand\//.test(file));
}

function read(file: string) {
  return readFileSync(path.join(RepoRoot, file), 'utf8');
}

const server = sourcesIn('apps/server/src');
const client = sourcesIn('apps/client/src');

describe('what Biome cannot see: comments, and one file beside another', () => {
  it('has no comments in production code: the reason goes in a name, a test name or the commit message', () => {
    const others = [
      'packages/domain/src',
      'packages/contracts/src',
      'apps/cli/src',
      'apps/web/src',
      'apps/web/scripts',
    ];
    const commented = [...server, ...client, ...[...others, 'scripts'].flatMap(sourcesIn)].filter((file) =>
      /^\s*(?:\/\/|\/\*)|[;,(){}\]]\s+\/\/\s|\{\s*\/\*/m.test(read(file))
    );
    expect(commented).toEqual([]);
  });

  it('has no rule or type check switched off for a line, in tests either', () => {
    const suppressed = ['apps', 'packages', 'scripts']
      .flatMap(allSourcesIn)
      .filter((file) => /(?:biome-|@ts-)(?:ignore|expect-error|nocheck)/.test(read(file)));
    expect(suppressed).toEqual([]);
  });

  it('declares every server port as an abstract class', () => {
    const ports = server.filter((file) => /\/gateways\/[^/.]+\.ts$/.test(file));
    expect(ports.length).toBeGreaterThan(0);
    expect(ports.filter((file) => !/^export abstract class /m.test(read(file)))).toEqual([]);
  });

  it('gives every server gateway a real implementation and a test double beside it', () => {
    const files = server.flatMap((file) => {
      const [, folder, mechanism, name] = /^(.+\/gateways)\/(?:([^/.]+)\.)?([^/.]+)\.ts$/.exec(file) ?? [];
      return folder ? [{ port: `${folder}/${name}`, mechanism }] : [];
    });
    const incomplete = [...Map.groupBy(files, ({ port }) => port)].flatMap(([port, group]) => {
      const mechanisms = group.flatMap(({ mechanism }) => mechanism ?? []);
      const doubles = mechanisms.filter((mechanism) => Doubles.test(mechanism)).length;
      return group.length === mechanisms.length + 1 && doubles > 0 && doubles < mechanisms.length ? [] : [port];
    });
    expect(incomplete).toEqual([]);
  });

  it('gives every client port a real adapter and a Test* one beside it', () => {
    const incomplete = client.filter((file) => {
      const [, folder, name] = /^(.+)\/I([A-Z]\w+(?:Repository|Gateway))\.ts$/.exec(file) ?? [];
      if (!folder) return false;
      const adapters = client.filter((other) => other.startsWith(`${folder}/`) && other.endsWith(`${name}.ts`));
      return adapters.length < 3 || !adapters.includes(`${folder}/Test${name}.ts`);
    });
    expect(incomplete).toEqual([]);
  });
});
