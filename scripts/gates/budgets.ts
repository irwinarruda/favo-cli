import { binaryNameOf } from '@/build-settings';
import { type Budget, Unit } from './gate';

export const PackagesAtStart = ['zod'];
export const DebugPackages = ['react-devtools-core'];

export const QuickCommands = [['--version'], ['--help'], ['theme'], ['hook', 'claude']];

const FirstBaseline = 'v0.23.0';
const Invariant = { unit: Unit.count, baseline: 0, headroom: 0, measuredAt: FirstBaseline };

export const SourceBudgets: Budget[] = [
  {
    id: 'startup-code',
    name: 'Code loaded by every command',
    unit: Unit.bytes,
    baseline: 678_681,
    measuredAt: FirstBaseline,
    headroom: 0.15,
    protects:
      'the start time of every command and hook (#64). The whole comb in one bundle is 2.33 MB, and code that is not minified is 1.15 MB.',
    investigate:
      'look for a new static import reachable from apps/cli/src/main.ts, and load it with import() where it is used. Then check that FastStart in scripts/build-settings.ts still splits and minifies.',
  },
  {
    ...Invariant,
    id: 'startup-packages',
    name: 'Unexpected packages loaded by every command',
    protects:
      'the start time of every command and hook (#64), from React, OpenTUI or any new dependency. Only the packages in PackagesAtStart may load.',
    investigate:
      'load the package with import() where it is used. If every command really needs it, add it to PackagesAtStart in scripts/gates/budgets.ts.',
  },
  {
    ...Invariant,
    id: 'startup-work',
    name: 'Processes and downloads started by quick commands',
    protects:
      'commands that only print, and a hook outside favo, from waiting on a login shell, a provider or the network (#59, #60).',
    investigate: 'move the work behind the command that needs it. The list below says which command started what.',
  },
  {
    id: 'bundle-code',
    name: 'All JavaScript in the binary',
    unit: Unit.bytes,
    baseline: 2_312_052,
    measuredAt: FirstBaseline,
    headroom: 0.15,
    protects:
      'the download and the time the comb takes to open (#64). A heavy dependency hides inside a 100 MB binary, and shows here.',
    investigate:
      'run `bun build --target=bun --production --splitting --format=esm --define=process.env.DEV=\'"false"\' --external="@opentui/core-*" --outdir=/tmp/favo-bundle --metafile-md=/tmp/favo-bundle.md apps/cli/src/main.ts` and read which package grew.',
  },
  {
    ...Invariant,
    id: 'debug-packages',
    name: 'Debugging packages in the binary',
    protects:
      'against React devtools in a release. It adds 2.3 MB, and OpenTUI starts it for anyone who has DEV=true in their shell.',
    investigate:
      'check NoReactDevtools in scripts/build-settings.ts, and how @opentui/react decides to load its devtools.',
  },
  {
    ...Invariant,
    id: 'duplicate-packages',
    name: 'Packages bundled more than once',
    protects: 'against two versions of React, Zod or OpenTUI in one binary, which costs size and breaks React hooks.',
    investigate: 'run `bun why <package>` and align the versions in the package.json files, then `bun install`.',
  },
  {
    id: 'web-code',
    name: 'Website HTML, CSS and JavaScript',
    unit: Unit.bytes,
    baseline: 38_258,
    measuredAt: FirstBaseline,
    headroom: 0.25,
    protects: 'the first view of favo.irwinarruda.com, which has no framework (#71). Small, so it gets more headroom.',
    investigate: 'run `bun run build:web` and compare the .html, .css and .js files in apps/web/dist.',
  },
  {
    id: 'web-total',
    name: 'Website, every file',
    unit: Unit.bytes,
    baseline: 996_853,
    measuredAt: FirstBaseline,
    headroom: 0.15,
    protects: 'against a screenshot or font that was never compressed (#71).',
    investigate: 'run `bun run build:web` and look for the largest files in apps/web/dist.',
  },
];

const ReleasedSizes: Record<string, { raw: number; compressed: number }> = {
  'darwin-arm64': { raw: 96_206_480, compressed: 31_839_730 },
  'darwin-x64': { raw: 103_451_072, compressed: 35_187_475 },
  'linux-x64': { raw: 128_706_688, compressed: 44_232_115 },
  'linux-arm64': { raw: 127_641_744, compressed: 44_031_238 },
  'windows-x64': { raw: 114_600_960, compressed: 42_663_655 },
};

export function binaryBudgetsOf(targets: string[]): Budget[] {
  return [
    {
      ...Invariant,
      id: 'terminal-library',
      name: 'Binaries without exactly one terminal library',
      protects:
        'against 9 MB left in the temp folder by every comb (#63). favo keeps its library only when the binary holds exactly one, and a second one grows the binary by 7%, too little for the size limits to notice.',
      investigate:
        'check NoMuslLibrary in scripts/build-settings.ts, and how @opentui/core imports its @opentui/core-<system> packages.',
    },
    ...targets.flatMap((target) => sizeBudgetsOf(target)),
  ];
}

function sizeBudgetsOf(target: string): Budget[] {
  const sizes = ReleasedSizes[target];
  if (!sizes) throw new Error(`${target} has no sizes in scripts/gates/budgets.ts`);
  const shared = {
    unit: Unit.bytes,
    measuredAt: FirstBaseline,
    headroom: 0.1,
    investigate:
      'see whether "All JavaScript in the binary" grew too. If it did not, look at a new Bun in .bun-version, a new OpenTUI, or a file embedded by an import.',
  };
  return [
    {
      ...shared,
      id: `${target}-download`,
      name: `${binaryNameOf(target)}, compressed`,
      baseline: sizes.compressed,
      protects: 'the time to install, update, and copy favo to another machine (#55, #64).',
    },
    {
      ...shared,
      id: `${target}-binary`,
      name: `${binaryNameOf(target)}, on disk`,
      baseline: sizes.raw,
      protects: 'against embedding a large file or a second runtime (#63, #64).',
    },
  ];
}
