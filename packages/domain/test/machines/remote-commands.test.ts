import { describe, expect, it } from 'bun:test';
import {
  detectRemoteSystem,
  fetchCommandFor,
  installPlanFor,
  isOnSameNetwork,
  ProbeCommands,
} from '#domain/machines/remote-commands';

describe('detectRemoteSystem', () => {
  it('reads Unix from uname', () => {
    expect(detectRemoteSystem({ uname: 'Linux x86_64', ver: '' })).toBe('posix');
    expect(detectRemoteSystem({ uname: 'Darwin arm64', ver: '' })).toBe('posix');
  });
  it('reads Windows when uname is not there', () => {
    const ver = '\r\nMicrosoft Windows [Version 10.0.26200.6899]\r\n';
    expect(detectRemoteSystem({ uname: '', ver })).toBe('windows');
  });
  it('assumes Unix when nothing answers', () => {
    expect(detectRemoteSystem({ uname: '', ver: '' })).toBe('posix');
  });
});

describe('ProbeCommands', () => {
  it('names cmd.exe in full, because OpenSSH for Windows mangles a bare cmd', () => {
    expect(ProbeCommands.windows).toBe('cmd.exe /c ver');
    expect(installPlanFor('windows', '').prepare).not.toStartWith('cmd /c');
    expect(installPlanFor('windows', '').activate).not.toStartWith('cmd /c');
  });
});

describe('isOnSameNetwork', () => {
  it('recognizes a connection that came from a home or office network', () => {
    for (const client of ['10.0.0.5', '172.16.0.5', '172.31.9.9', '192.168.1.20', '169.254.3.4', 'fe80::1%en0']) {
      expect(isOnSameNetwork(`${client} 52144 192.168.1.30 22\n`)).toBe(true);
    }
  });
  it('treats the internet, Tailscale and a local tunnel as another network', () => {
    const clients = ['203.0.113.7', '172.32.0.1', '100.101.102.103', 'fd7a:115c:a1e0::1', '127.0.0.1', '::1'];
    for (const client of clients) expect(isOnSameNetwork(`${client} 52144 10.0.0.4 22\n`)).toBe(false);
  });
  it('recognizes two IPv6 addresses of one network, public or private', () => {
    expect(isOnSameNetwork('2001:db8:1:2::5 52144 2001:db8:1:2:a1b2:c3d4:e5f6:789 22\n')).toBe(true);
    expect(isOnSameNetwork('fd00:1:2:3::5 52144 fd00:1:2:3::9 22\n')).toBe(true);
  });
  it('treats IPv6 addresses of two networks, and any of Tailscale, as another network', () => {
    const tailscale = 'fd7a:115c:a1e0:ab12:4843:cd96';
    expect(isOnSameNetwork('2001:db8:1:2::5 52144 2001:db8:1:20::9 22\n')).toBe(false);
    expect(isOnSameNetwork('2001:db8::5 52144 2001:db8::9 22\n')).toBe(false);
    expect(isOnSameNetwork(`${tailscale}:6240:1 52144 ${tailscale}:6240:2 22\n`)).toBe(false);
  });
  it('assumes another network when the machine does not say', () => {
    expect(isOnSameNetwork('\n')).toBe(false);
  });
});

describe('installPlanFor', () => {
  it('keeps the Unix steps', () => {
    const plan = installPlanFor('posix', 'Linux x86_64');
    expect(plan.assetName).toBe('favo-linux-x64');
    expect(plan.stagedPath).toBe('.favo/bin/favo.new');
    expect(plan.activate).toContain('ln -sf');
  });
  it('uses the Windows binary and cmd', () => {
    const plan = installPlanFor('windows', '');
    expect(plan.assetName).toBe('favo-windows-x64.exe');
    expect(plan.stagedPath).toBe('.favo/bin/favo.exe.new');
    expect(plan.prepare).toStartWith('cmd.exe /c');
  });
  it('moves a running favo.exe aside, because Windows cannot overwrite it', () => {
    const { activate } = installPlanFor('windows', '');
    const asideAt = activate.indexOf('favo.exe.old >nul');
    const swapAt = activate.indexOf('favo.exe.new .favo');
    expect(asideAt).toBeGreaterThan(0);
    expect(swapAt).toBeGreaterThan(asideAt);
  });
  it('wraps each conditional, because cmd would swallow the rest of the line into the if', () => {
    const { activate } = installPlanFor('windows', '');
    for (const step of activate.slice('cmd.exe /c "'.length, -1).split(' & ')) {
      if (step.includes('if exist')) expect(step).toMatch(/^\(if exist .*\)$/);
    }
  });
  it('encodes the PATH change as UTF-16, as PowerShell expects', () => {
    const [, encoded] = /-EncodedCommand (\S+)/.exec(installPlanFor('windows', '').activate)!;
    const bytes = Uint8Array.from(atob(encoded!), (character) => character.charCodeAt(0));
    expect(new TextDecoder('utf-16le').decode(bytes)).toContain("GetEnvironmentVariable('Path', 'User')");
  });
});

describe('fetchCommandFor', () => {
  const command = fetchCommandFor({ url: 'https://releases.test/favo.gz', sha256: 'abc123' });

  it('checks the hash it was given before it unpacks or stages anything', () => {
    const [downloadAt, checkAt, unpackAt, stageAt] = ['curl', 'echo "abc123 ', 'gzip -dc', 'favo.new'].map((step) =>
      command.indexOf(step)
    );
    expect(downloadAt).toBeGreaterThan(0);
    expect(checkAt).toBeGreaterThan(downloadAt!);
    expect(unpackAt).toBeGreaterThan(checkAt!);
    expect(stageAt).toBeGreaterThan(unpackAt!);
  });
  it('is one quoted word for sh, so a login shell such as fish never reads it', () => {
    expect(command).toMatch(/^sh -c '[^']+'$/);
  });
  it('gives up on a download that hangs', () => {
    expect(command).toContain('--connect-timeout');
    expect(command).toContain('--speed-time');
  });
});
