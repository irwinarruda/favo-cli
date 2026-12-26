import { dlopen } from 'bun:ffi';
import { readFileSync, writeFileSync, mkdtempSync, utimesSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const os = process.platform === 'darwin' ? 'darwin' : 'linux';
const root = 'node_modules/.bun';
let src = '';
for (const base of ['node_modules/@opentui', ...(existsSync(root) ? readdirSync(root).filter((n) => n.startsWith('@opentui')).map((n) => `${root}/${n}/node_modules/@opentui`) : [])]) {
  const dir = `${base}/core-${os}-${process.arch}`;
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (/\.(so|dylib)$/.test(n)) src = `${dir}/${n}`;
}
const bytes = readFileSync(src);
const Sym = { getArenaAllocatedBytes: { args: [], returns: 'u64' } } as const;
const file = join(mkdtempSync(join(tmpdir(), 'lib-')), 'libopentui.' + (os === 'darwin' ? 'dylib' : 'so'));
const t = (f: () => unknown) => { const s = performance.now(); f(); return (performance.now() - s).toFixed(1); };
const mode = process.argv[2];
if (mode === 'fresh') { writeFileSync(file, bytes); console.log(t(() => dlopen(file, Sym))); }
if (mode === 'again') { writeFileSync(file, bytes); dlopen(file, Sym).close(); console.log(t(() => dlopen(file, Sym))); }
if (mode === 'touched') { writeFileSync(file, bytes); dlopen(file, Sym).close(); utimesSync(file, new Date(), new Date()); console.log(t(() => dlopen(file, Sym))); }
if (mode === 'read') { writeFileSync(file, bytes); console.log(t(() => bytes.equals(readFileSync(file)))); }
if (mode === 'kept') console.log(t(() => dlopen(process.argv[3]!, Sym)));
if (mode === 'keep') { writeFileSync(process.argv[3]!, bytes); }
