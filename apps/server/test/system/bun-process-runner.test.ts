import { describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { BunProcessRunner } from '@/modules/system/gateways/bun.process-runner';
import { MaximumLineBytes } from '@/shared/rpc/read-lines';

const runner = new BunProcessRunner(process.env, false);

async function waitFor(isDone: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await isDone()) return;
    await Bun.sleep(20);
  }
  throw new Error('It never happened.');
}

function sh(script: string) {
  return { command: 'sh', args: ['-c', script] };
}

function stopLeftover(stdout: string) {
  process.kill(Number(stdout.split('\n')[0]));
}

describe.skipIf(process.platform === 'win32')('the process runner', () => {
  it('keeps a bounded tail of what a command prints', async () => {
    const bytes = MaximumLineBytes + 1024;
    const result = await runner.run(
      sh(`head -c ${bytes} /dev/zero | tr '\\0' x; head -c 200000 /dev/zero | tr '\\0' y >&2`)
    );
    expect(result.stdout).toHaveLength(MaximumLineBytes);
    expect(result.stderr).toHaveLength(64 * 1024);
    expect(result.code).toBe(0);
  });
  it.concurrent('ends with the command, keeping what it printed, when something it started holds the pipes', async () => {
    const result = await runner.run(sh('sleep 30 & echo $!; echo hi; echo careful >&2; exit 3'));
    stopLeftover(result.stdout);
    expect(result).toEqual({ code: 3, stdout: expect.stringMatching(/^\d+\nhi\n$/), stderr: 'careful\n' });
  });
  it.concurrent('keeps reading after the command ended for as long as text arrives', async () => {
    const result = await runner.run(sh('(for i in 1 2 3; do sleep 0.5; echo $i; done) & echo early'));
    expect(result).toEqual({ code: 0, stdout: 'early\n1\n2\n3\n', stderr: '' });
  });
  it.concurrent('stops reading from something the command left behind that never goes quiet', async () => {
    const result = await runner.run(sh('(while sleep 0.2; do echo tick || exit; done) & echo early'));
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('tick\n');
  }, 15_000);
  it.concurrent('ends at its timeout when something the command started holds the pipes', async () => {
    const result = await runner.run({ ...sh('sleep 30 & echo $!; wait'), timeoutMs: 200 });
    stopLeftover(result.stdout);
    expect(result.code).toBe(143);
  });
  it.concurrent('ends at its timeout when the command ignores the request to stop', async () => {
    const script = `trap '' TERM; echo started; while :; do sleep 0.1; done`;
    const result = await runner.run({ ...sh(script), timeoutMs: 200 });
    expect(result).toEqual({ code: 137, stdout: 'started\n', stderr: '' });
  });
  it.concurrent('gives a command without a timeout all the time it takes', async () => {
    const result = await runner.run(sh('sleep 1.5; echo done'));
    expect(result).toEqual({ code: 0, stdout: 'done\n', stderr: '' });
  });
  it('does not wait after a command that left nothing behind', async () => {
    const startedAt = performance.now();
    await runner.run(sh('echo hi'));
    expect(performance.now() - startedAt).toBeLessThan(900);
  });
  it('loses nothing from a long output when favo is busy as the command ends', async () => {
    const running = runner.run(sh(`head -c 3000000 /dev/zero | tr '\\0' x; printf END`));
    for (let round = 0; round < 3; round++) {
      Bun.sleepSync(1_100);
      await Bun.sleep(0);
    }
    const { stdout } = await running;
    expect(stdout).toHaveLength(3_000_003);
    expect(stdout).toEndWith('END');
  });
  it('leaves a detached process running with what it was given', async () => {
    const file = `${tmpdir()}/favo-detach-${process.pid}-${Date.now()}`;
    const pid = runner.detach({
      ...sh('sleep 0.1; echo "$FAVO_DETACHED" > "$FILE"'),
      env: { FAVO_DETACHED: 'yes', FILE: file },
    });
    expect(pid).toBeNumber();
    await waitFor(() => Bun.file(file).exists());
    await Bun.sleep(50);
    expect(await Bun.file(file).text()).toBe('yes\n');
    await Bun.file(file).delete();
  });
  it('says so when there is nothing to detach', () => {
    expect(runner.detach({ command: '/nonexistent/favo-app', args: [] })).toBeUndefined();
  });
  it('keeps a bounded tail of stderr on a long connection, with its last line', async () => {
    const child = runner.open(sh(`head -c 500000 /dev/zero | tr '\\0' y >&2; echo; echo last words >&2; exit 3`));
    const { code, stderr } = await child.exited;
    expect(code).toBe(3);
    expect(stderr).toHaveLength(64 * 1024);
    expect(stderr).toEndWith('last words\n');
  });
  it('fails a connection whose line never ends, and stops the process', async () => {
    const child = runner.open(sh(`head -c ${MaximumLineBytes + 1024} /dev/zero | tr '\\0' x; sleep 30`));
    const { failure } = await child.exited;
    expect(failure).toContain(`a line passed the ${MaximumLineBytes} byte limit`);
  });
  it('fails a connection whose input closed, without an error nobody can catch', async () => {
    const child = runner.open(sh('exec 0<&-; exec sleep 30'));
    await Bun.sleep(100);
    child.write('hello');
    const { failure } = await child.exited;
    expect(failure).toContain('EPIPE');
  });
  it('fails at once, even when something it started keeps the pipes open', async () => {
    const child = runner.open(sh(`sleep 30 & head -c ${MaximumLineBytes + 1024} /dev/zero | tr '\\0' x; wait`));
    const { failure } = await child.exited;
    expect(failure).toContain('byte limit');
  });
  it('keeps a long line whole across many reads of a real pipe', async () => {
    const child = runner.open(sh(`seq 1 500000 | tr '\\n' ' '; echo; echo after`));
    const lines: string[] = [];
    child.onLine((line) => lines.push(line));
    while (lines.length < 2) await Bun.sleep(5);
    const expected = Array.from({ length: 500_000 }, (_, index) => index + 1).join(' ');
    expect(lines[0] === expected).toBe(true);
    expect(lines[1]).toBe('after');
  });
  it('ends the input of a connection and lets the process finish by itself', async () => {
    const child = runner.open(sh('cat; echo finished; exit 4'));
    const lines: string[] = [];
    child.onLine((line) => lines.push(line));
    child.write('hello');
    child.end();
    expect(await child.exited).toEqual({ code: 4, stderr: '' });
    expect(lines).toEqual(['hello', 'finished']);
  });
  it('starts in the folder it is given', async () => {
    const child = runner.open({ ...sh('pwd'), cwd: '/' });
    const lines: string[] = [];
    child.onLine((line) => lines.push(line));
    await child.exited;
    expect(lines).toEqual(['/']);
  });
  it('stops every open process when asked, and forgets the ones that ended', async () => {
    const ended = runner.open(sh('exit 0'));
    await ended.exited;
    const running = runner.run(sh('exec sleep 30'));
    const children = [runner.open(sh('exec sleep 30')), runner.open(sh('exec sleep 30'))];
    runner.killOpen();
    const exits = await Promise.all([running, ...children.map((child) => child.exited)]);
    expect(exits.every(({ code }) => code !== 0)).toBe(true);
  });
  it('still reads lines and answers on a healthy connection', async () => {
    const child = runner.open(sh('read line; echo "you said $line"'));
    const lines: string[] = [];
    child.onLine((line) => lines.push(line));
    child.write('hi');
    const { code, failure } = await child.exited;
    expect({ code, failure, lines }).toEqual({ code: 0, failure: undefined, lines: ['you said hi'] });
  });
});
