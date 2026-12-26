import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { fetchCommandFor } from '@favo/domain/machines/remote-commands';

const Binary = Buffer.from('#!/bin/sh\necho "favo is here"\n');
const Packed = gzipSync(Binary);
const PackedSha256 = createHash('sha256').update(Packed).digest('hex');
const isWindows = process.platform === 'win32';

let home: string;
let bin: string;
let server: ReturnType<typeof Bun.serve> | undefined;

function serve(reply: () => Response) {
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: reply });
  return `http://127.0.0.1:${server.port}/favo-linux-x64.gz`;
}

async function fetchThere(url: string, sha256 = PackedSha256, stagedName = 'favo.new.devbox') {
  const child = Bun.spawn(['/bin/sh', '-c', fetchCommandFor({ url, sha256 }, stagedName)], {
    env: { HOME: home, PATH: process.env.PATH },
    stdout: 'ignore',
    stderr: 'ignore',
  });
  return child.exited;
}

beforeEach(() => {
  home = mkdtempSync(`${tmpdir()}/favo-fetch-`);
  bin = `${home}/.favo/bin`;
  mkdirSync(bin, { recursive: true });
  writeFileSync(`${bin}/favo`, 'the favo running now');
});

afterEach(async () => {
  await server?.stop(true);
  server = undefined;
  rmSync(home, { recursive: true, force: true });
});

describe.skipIf(isWindows)('the download a machine runs for itself', () => {
  it('leaves only the unpacked binary, staged beside the favo running now', async () => {
    expect(await fetchThere(serve(() => new Response(Packed)))).toBe(0);
    expect(readFileSync(`${bin}/favo.new.devbox`)).toEqual(Binary);
    expect(readFileSync(`${bin}/favo`, 'utf8')).toBe('the favo running now');
    expect(readdirSync(bin).toSorted()).toEqual(['favo', 'favo.new.devbox']);
  });
  it('stages nothing when the file does not match the hash it was given', async () => {
    const tampered = gzipSync('#!/bin/sh\necho pwned\n');
    expect(await fetchThere(serve(() => new Response(tampered)))).not.toBe(0);
    expect(readdirSync(bin)).toEqual(['favo']);
  });
  it('stages nothing when the release is not there', async () => {
    expect(await fetchThere(serve(() => new Response('Not Found', { status: 404 })))).not.toBe(0);
    expect(readdirSync(bin)).toEqual(['favo']);
  });
  it('stages nothing when the download is cut short', async () => {
    const cut = () => new Response(Packed.subarray(0, 20));
    expect(await fetchThere(serve(cut))).not.toBe(0);
    expect(readdirSync(bin)).toEqual(['favo']);
  });
  it('survives two downloads at once into their own staged names', async () => {
    const url = serve(() => new Response(Packed));
    expect(
      await Promise.all([fetchThere(url, PackedSha256, 'favo.new.a'), fetchThere(url, PackedSha256, 'favo.new.b')])
    ).toEqual([0, 0]);
    expect(readFileSync(`${bin}/favo.new.a`)).toEqual(Binary);
    expect(readFileSync(`${bin}/favo.new.b`)).toEqual(Binary);
    expect(readdirSync(bin).toSorted()).toEqual(['favo', 'favo.new.a', 'favo.new.b']);
  });
  it('cleans up temporary files when the shell is terminated mid-download', async () => {
    const command = fetchCommandFor(
      { url: 'http://127.0.0.1:1/unused.gz', sha256: PackedSha256 },
      'favo.new.devbox'
    ).replace(/curl [^&]+/, 'touch $fetched.gz && kill -TERM $$');
    const child = Bun.spawn(['/bin/sh', '-c', command], {
      env: { HOME: home, PATH: process.env.PATH },
      stdout: 'ignore',
      stderr: 'ignore',
    });
    expect(await child.exited).not.toBe(0);
    expect(readdirSync(bin)).toEqual(['favo']);
  });
});
