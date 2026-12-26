import { describe, expect, it } from 'bun:test';
import { CliTailscale } from '@/modules/machines/gateways/cli.tailscale';
import { ScriptedProcessRunner } from '@/modules/system/gateways/scripted.process-runner';

describe('asking Tailscale about its machines', () => {
  it('reads the addresses of each one, and the route its traffic takes now', async () => {
    const processes = new ScriptedProcessRunner();
    const home = {
      HostName: 'studio',
      Online: true,
      OS: 'macOS',
      TailscaleIPs: ['100.101.102.103', 'fd7a:115c:a1e0::3'],
    };
    const peers = { a: { ...home, CurAddr: '192.168.1.30:41641' }, b: { HostName: 'vps', OS: 'linux', CurAddr: '' } };
    processes.reply('tailscale status --json', { stdout: JSON.stringify({ Peer: peers }) });
    expect(await new CliTailscale(processes).peers()).toEqual([
      { name: 'studio', isOnline: true, os: 'macOS', addresses: home.TailscaleIPs, route: '192.168.1.30:41641' },
      { name: 'vps', isOnline: false, os: 'linux', addresses: undefined, route: '' },
    ]);
  });
});
