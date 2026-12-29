export const Targets = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'windows-x64'];
export const EntryPoint = 'apps/cli/src/main.ts';
export const FastStart = ['--production', '--splitting', '--format=esm'];
export const NoMuslLibrary = '--define=process.env.OPENTUI_LIBC="glibc"';
export const NoReactDevtools = '--define=process.env.DEV="false"';
export const HostSystem = process.platform === 'win32' ? 'windows' : process.platform;
export const HostTarget = `${HostSystem}-${process.arch}`;

export function binaryNameOf(target: string) {
  return `favo-${target}${extensionOf(target)}`;
}

export function extensionOf(target: string) {
  return target.startsWith('windows') ? '.exe' : '';
}
