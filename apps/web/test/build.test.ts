import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Repository } from './support/fake-release';

const Web = join(import.meta.dir, '..');
const InstallScripts = ['install.sh', 'install.ps1'];

let root: string;
let output: string;
let page: string;

beforeAll(async () => {
  root = mkdtempSync(`${tmpdir()}/favo-web-`);
  output = join(root, 'dist');
  const build = Bun.spawn([process.execPath, 'scripts/build.ts', output], { cwd: Web, stderr: 'pipe' });
  const problem = await new Response(build.stderr).text();
  if ((await build.exited) !== 0) throw new Error(problem);
  page = readFileSync(join(output, 'index.html'), 'utf8');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the built site', () => {
  it.each(InstallScripts)('serves %s byte for byte as it is in scripts/', (script) => {
    expect(readFileSync(join(output, script)).equals(readFileSync(join(Repository, 'scripts', script)))).toBe(true);
  });
  it('keeps no second copy of the install scripts in the repository', () => {
    const files = readdirSync(join(Web, 'src'), { recursive: true, encoding: 'utf8' });
    expect(files.filter((file) => InstallScripts.some((script) => file.endsWith(script)))).toEqual([]);
  });
  it('has every file the page and its styles point at', () => {
    const local = [...page.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]!);
    const styles = local
      .filter((path) => path.endsWith('.css'))
      .map((path) => readFileSync(join(output, path), 'utf8'));
    const fonts = styles.flatMap((style) => [...style.matchAll(/url\("?(\.\/[^")]+)/g)].map((match) => match[1]!));
    expect(local).toContain('/install.sh');
    expect(local).toContain('/install.ps1');
    expect(fonts.length).toBeGreaterThan(0);
    expect([...local, ...fonts, 'social.png'].filter((path) => !existsSync(join(output, path)))).toEqual([]);
  });
  it('sends every tab to a section that exists', () => {
    const targets = [...page.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]!);
    expect(targets.filter((id) => !page.includes(`id="${id}"`))).toEqual([]);
  });
  it('shows the same install commands as the README', () => {
    const readme = readFileSync(join(Repository, 'README.md'), 'utf8');
    const text = page.replaceAll(/<\/?b>|<wbr ?\/?>/g, '');
    for (const command of [
      'curl -fsSL https://favo.irwinarruda.com/install.sh | bash',
      'irm https://favo.irwinarruda.com/install.ps1 | iex',
      'brew install irwinarruda/tap/favo-cli',
      'npm install --global favo-cli',
    ]) {
      expect(text).toContain(command);
      expect(readme).toContain(command);
    }
  });
  it('describes every image', () => {
    const images = [...page.matchAll(/<img [^>]*>/g)].map(([image]) => image);
    expect(images.filter((image) => !image.includes(' alt="'))).toEqual([]);
  });
});

describe('the Vercel settings', () => {
  it('serve both scripts as text, kept for five minutes', () => {
    const { headers, outputDirectory } = JSON.parse(readFileSync(join(Web, 'vercel.json'), 'utf8'));
    expect(outputDirectory).toBe('dist');
    for (const script of InstallScripts) {
      const rule = headers.find(({ source }: { source: string }) => new RegExp(`^${source}$`).test(`/${script}`));
      expect(rule.headers).toEqual([
        { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
        { key: 'Cache-Control', value: 'public, max-age=300' },
      ]);
    }
  });
});
