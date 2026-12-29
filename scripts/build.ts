import { $ } from 'bun';
import {
  binaryNameOf,
  EntryPoint,
  extensionOf,
  FastStart,
  HostSystem,
  HostTarget,
  NoMuslLibrary,
  NoReactDevtools,
  Targets,
} from './build-settings';

const NoFolderAutoload = [
  '--no-compile-autoload-dotenv',
  '--no-compile-autoload-bunfig',
  '--no-compile-autoload-tsconfig',
  '--no-compile-autoload-package-json',
];
const isAll = process.argv.includes('--all');
const isForRunningBun = process.argv.includes('--running-bun');
const isMac = process.platform === 'darwin';
const targets = isAll ? Targets : [HostTarget];
const unsigned: string[] = [];

await $`mkdir -p dist`;
for (const target of targets) {
  const outfile = `dist/${binaryNameOf(target)}`;
  const fastStart = hasBytecodeCrash(target) ? FastStart : [...FastStart, '--bytecode'];
  const compiled =
    await $`${process.execPath} build --compile ${NoFolderAutoload} ${NoMuslLibrary} ${NoReactDevtools} ${fastStart} ${runtimeOf(target)} --outfile=${outfile} ${EntryPoint}`
      .quiet()
      .nothrow();
  if (compiled.exitCode !== 0) {
    console.error(compiled.stderr.toString());
    throw new Error(`${target} did not compile. Building every target needs: bun install --os='*' --cpu='*'`);
  }
  if (target.startsWith('darwin')) {
    if (isMac) {
      await $`codesign --remove-signature ${outfile}`.quiet();
      await $`codesign --force --sign - ${outfile}`.quiet();
      await $`codesign --verify --strict ${outfile}`.quiet();
    } else {
      unsigned.push(outfile);
    }
  }
  console.log(`built ${outfile}`);
}
await $`cp dist/${binaryNameOf(HostTarget)} dist/favo${extensionOf(HostTarget)}`;
if (unsigned.length > 0) {
  console.log(`note: ${unsigned.join(' and ')} built off macOS, so codesign never ran. Do not release these.`);
}

function bunTargetOf(target: string) {
  return target.endsWith('-x64') ? `bun-${target}-baseline` : `bun-${target}`;
}

function hasBytecodeCrash(target: string) {
  return HostSystem === 'windows' || target.startsWith('windows');
}

function runtimeOf(target: string) {
  return isForRunningBun ? [] : [`--target=${bunTargetOf(target)}`];
}
