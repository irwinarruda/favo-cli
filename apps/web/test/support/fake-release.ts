import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeFolder } from './remove-folder';

export const Repository = join(import.meta.dir, '../../../..');

export type FakeRelease = Awaited<ReturnType<typeof createFakeRelease>>;

export async function createFakeRelease({
  latest,
  programs,
}: {
  latest: string;
  programs: Record<string, Uint8Array>;
}) {
  const root = realpathSync.native(mkdtempSync(`${tmpdir()}/favo-install-test-`)).replaceAll('\\', '/');
  const files = new Map<string, Uint8Array | string>();
  const requests: string[] = [];

  function publish(version: string, assets: Record<string, Uint8Array>) {
    const packed = Object.entries(assets).map(([name, bytes]) => ({
      name: `${name}.gz`,
      bytes: Bun.gzipSync(new Uint8Array(bytes), { level: 1 }),
    }));
    for (const { name, bytes } of packed) files.set(`/releases/download/v${version}/${name}`, bytes);
    const sums = packed.map(({ name, bytes }) => `${sha256Of(bytes)}  ${name}\n`).join('');
    files.set(`/releases/download/v${version}/SHA256SUMS`, sums);
  }

  publish(latest, programs);
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      requests.push(pathname);
      if (pathname === '/releases/latest') return Response.redirect(`/releases/tag/v${latest}`, 302);
      if (pathname.startsWith('/releases/tag/')) return new Response('a release page');
      if (pathname.startsWith('/install.')) {
        const script = await Bun.file(join(Repository, 'scripts', pathname)).text();
        return new Response(script, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      const file = files.get(pathname);
      return file === undefined ? new Response('Not Found', { status: 404 }) : new Response(file as string);
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;

  return {
    root,
    origin,
    baseUrl: `${origin}/releases/download`,
    files,
    requests,
    publish,
    newFolder: () => mkdtempSync(`${root}/run-`).replaceAll('\\', '/'),
    writeFile: (name: string, text: string) => {
      const path = `${root}/${name}`;
      writeFileSync(path, text, { mode: 0o755 });
      return path;
    },
    async close() {
      await server.stop(true);
      await removeFolder(root);
    },
  };
}

function sha256Of(bytes: Uint8Array) {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
}
