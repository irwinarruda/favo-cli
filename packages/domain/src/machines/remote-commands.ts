import { assetNameFor, RemoteSystem, WindowsAsset } from '#domain/machines/machine';

const PosixBin = '.favo/bin';
const WindowsBin = '.favo\\bin';
const LocalNetworkAddress = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|fe80:)/i;
const TailscaleAddress = /^(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fd7a:115c:a1e0:)/i;
const Ipv6Network = /^(?:[\da-f]+:){4}/i;
const FetchConnectSeconds = 10;
const FetchMaxSeconds = 240;
const SlowestFetchBytesPerSecond = 160_000;
const SlowFetchSeconds = 20;

export const ProbeCommands = {
  reachable: 'echo favo',
  posix: 'uname -sm',
  posixInstall: 'sh -c \'uname -sm && echo "$SSH_CONNECTION"\'',
  windows: 'cmd.exe /c ver',
  windowsInstall: 'cmd.exe /c echo %SSH_CONNECTION%',
};

export function detectRemoteSystem(input: { uname: string; ver: string }) {
  if (/Linux|Darwin/.test(input.uname)) return RemoteSystem.posix;
  return /Windows/i.test(input.ver) ? RemoteSystem.windows : RemoteSystem.posix;
}

export function parsePosixProbe(stdout: string) {
  const [uname = '', connection = ''] = stdout.split(/\r?\n/);
  return { uname, connection };
}

export function tailscaleAddressOf(sshConnection: string) {
  const { machine } = endsOf(sshConnection);
  return TailscaleAddress.test(machine) ? machine : undefined;
}

export function isOnSameNetwork(sshConnection: string, tailscaleRoute = '') {
  const { client, machine } = endsOf(sshConnection);
  if (TailscaleAddress.test(client)) return LocalNetworkAddress.test(tailscaleRoute);
  const ipv6Network = client.match(Ipv6Network)?.[0];
  return LocalNetworkAddress.test(client) || (ipv6Network !== undefined && machine.startsWith(ipv6Network));
}

function endsOf(sshConnection: string) {
  const [client = '', , machine = ''] = sshConnection.trim().split(/\s+/);
  return { client, machine };
}

export function installPlanFor(system: RemoteSystem, uname: string, machineId: string) {
  const suffix = machineId.replace(/[^\w-]/g, '');
  if (system === RemoteSystem.windows) {
    const stagedName = `favo.exe.new.${suffix}`;
    return {
      assetName: WindowsAsset,
      prepare: `cmd.exe /c "if not exist ${WindowsBin} mkdir ${WindowsBin}"`,
      stagedName,
      stagedPath: `${PosixBin}/${stagedName}`,
      activate: windowsActivation(stagedName),
    };
  }
  const stagedName = `favo.new.${suffix}`;
  return {
    assetName: assetNameFor(uname),
    prepare: `mkdir -p ~/${PosixBin}`,
    stagedName,
    stagedPath: `${PosixBin}/${stagedName}`,
    activate: [
      `chmod +x ~/${PosixBin}/${stagedName}`,
      `mv ~/${PosixBin}/${stagedName} ~/${PosixBin}/favo`,
      'mkdir -p ~/.local/bin',
      `ln -sf ~/${PosixBin}/favo ~/.local/bin/favo`,
      `~/${PosixBin}/favo --version`,
    ].join(' && '),
  };
}

export function fetchCommandFor(release: { url: string; sha256: string }, stagedName: string) {
  const limits = [
    `--connect-timeout ${FetchConnectSeconds}`,
    `--max-time ${FetchMaxSeconds}`,
    `--speed-limit ${SlowestFetchBytesPerSecond}`,
    `--speed-time ${SlowFetchSeconds}`,
  ].join(' ');
  const steps = [
    `cd ~/${PosixBin}`,
    'fetched=favo.fetch.$$',
    'trap "rm -f $fetched $fetched.gz" EXIT',
    'trap "rm -f $fetched $fetched.gz; exit 1" HUP INT TERM',
    `curl -fsSL ${limits} -o $fetched.gz ${release.url}`,
    `echo "${release.sha256}  $fetched.gz" | (sha256sum -c - || shasum -a 256 -c -)`,
    'gzip -dc $fetched.gz > $fetched',
    `mv $fetched ${stagedName}`,
  ];
  return `sh -c '${steps.join(' && ')}'`;
}

function windowsActivation(stagedName: string) {
  const steps = [
    `(if exist ${WindowsBin}\\favo.exe.old del /q ${WindowsBin}\\favo.exe.old)`,
    `(if exist ${WindowsBin}\\favo.exe move /y ${WindowsBin}\\favo.exe ${WindowsBin}\\favo.exe.old >nul)`,
    `move /y ${WindowsBin}\\${stagedName} ${WindowsBin}\\favo.exe >nul`,
    `powershell -NoProfile -EncodedCommand ${encodePowerShell(AddToUserPath)}`,
    `${WindowsBin}\\favo.exe --version`,
  ];
  return `cmd.exe /c "${steps.join(' & ')}"`;
}

const AddToUserPath = [
  "$bin = Join-Path $env:USERPROFILE '.favo\\bin'",
  "$path = [Environment]::GetEnvironmentVariable('Path', 'User')",
  "if (($path -split ';') -notcontains $bin) { [Environment]::SetEnvironmentVariable('Path', \"$path;$bin\", 'User') }",
].join('; ');

function encodePowerShell(script: string) {
  const bytes = [...script].flatMap((character) => {
    const code = character.charCodeAt(0);
    return [code & 0xff, code >> 8];
  });
  return btoa(String.fromCharCode(...bytes));
}
