import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';

const Web = join(import.meta.dir, '..');
const Repository = join(Web, '../..');
const InstallScripts = ['install.sh', 'install.ps1'];
const output = process.argv[2] ?? join(Web, 'dist');

await rm(output, { recursive: true, force: true });
await Bun.build({
  entrypoints: [join(Web, 'src/index.html')],
  outdir: output,
  publicPath: '/',
  external: ['./fonts/*'],
  minify: true,
});
await cp(join(Web, 'src/fonts'), join(output, 'fonts'), { recursive: true });
await cp(join(Repository, 'docs/assets/favo-honey.png'), join(output, 'social.png'));
for (const script of InstallScripts) await cp(join(Repository, 'scripts', script), join(output, script));
console.log(`built ${output}`);
