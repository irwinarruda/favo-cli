import { assetNameFor, RemoteSystem, WindowsAsset } from '#domain/machines/machine';

const PosixBin = '.favo/bin';
const WindowsBin = '.favo\\bin';
const LocalNetworkAddress = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|fe80:)/i;
const Ipv6NetworkOutsideTailscale = /^(?!fd7a:115c:a1e0:)(?:[\da-f]+:){4}/i;
const FetchConnectSeconds = 10;
const SlowestFetchBytesPerSecond = 160_000;
const SlowFetchSeconds = 20;

export const ProbeCommands = {
  reachable: 'echo favo',
  posix: 'uname -sm',
  connection: 'echo $SSH_CONNECTION',
  windows: 'cmd.exe /c ver',
};

export function detectRemoteSystem(input: { uname: string; ver: string }) {
  if (/Linux|Darwin/.test(input.uname)) return RemoteSystem.posix;
  return /Windows/i.test(input.ver) ? RemoteSystem.windows : RemoteSystem.posix;
}

export function isOnSameNetwork(sshConnection: string) {
  const [client = '', , machine = ''] = sshConnection.trim().split(/\s+/);
  const ipv6Network = client.match(Ipv6NetworkOutsideTailscale)?.[0];
  return LocalNetworkAddress.test(client) || (ipv6Network !== undefined && machine.startsWith(ipv6Network));
}

export function installPlanFor(system: RemoteSystem, uname: string) {
  if (system === RemoteSystem.windows) {
    return {
      assetName: WindowsAsset,
      prepare: `cmd.exe /c "if not exist ${WindowsBin} mkdir ${WindowsBin}"`,
      stagedPath: `${PosixBin}/favo.exe.new`,
      activate: windowsActivation(),
    };
  }
  return {
    assetName: assetNameFor(uname),
    prepare: `mkdir -p ~/${PosixBin}`,
    stagedPath: `${PosixBin}/favo.new`,
    activate: [
      `chmod +x ~/${PosixBin}/favo.new`,
      `mv ~/${PosixBin}/favo.new ~/${PosixBin}/favo`,
      'mkdir -p ~/.local/bin',
      `ln -sf ~/${PosixBin}/favo ~/.local/bin/favo`,
      `~/${PosixBin}/favo --version`,
    ].join(' && '),
  };
}

export function fetchCommandFor(release: { url: string; sha256: string }) {
  const limits = [
    `--connect-timeout ${FetchConnectSeconds}`,
    `--speed-limit ${SlowestFetchBytesPerSecond}`,
    `--speed-time ${SlowFetchSeconds}`,
  ].join(' ');
  const steps = [
    `cd ~/${PosixBin}`,
    'fetched=favo.fetch.$$',
    'trap "rm -f $fetched $fetched.gz" EXIT',
    `curl -fsSL ${limits} -o $fetched.gz ${release.url}`,
    `echo "${release.sha256}  $fetched.gz" | (sha256sum -c - || shasum -a 256 -c -)`,
    'gzip -dc $fetched.gz > $fetched',
    'mv $fetched favo.new',
  ];
  return `sh -c '${steps.join(' && ')}'`;
}

function windowsActivation() {
  const steps = [
    `(if exist ${WindowsBin}\\favo.exe.old del /q ${WindowsBin}\\favo.exe.old)`,
    `(if exist ${WindowsBin}\\favo.exe move /y ${WindowsBin}\\favo.exe ${WindowsBin}\\favo.exe.old >nul)`,
    `move /y ${WindowsBin}\\favo.exe.new ${WindowsBin}\\favo.exe >nul`,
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
