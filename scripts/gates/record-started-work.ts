import { appendFileSync } from 'node:fs';

const log = process.env.FAVO_STARTED_WORK!;

function recording<Start extends (...args: any[]) => any>(kind: string, start: Start) {
  return new Proxy(start, {
    apply(target, self, args) {
      appendFileSync(log, `${kind} ${JSON.stringify(args[0]?.url ?? args[0]?.cmd ?? args[0])}\n`);
      return Reflect.apply(target, self, args);
    },
  });
}

Object.assign(Bun, {
  spawn: recording('spawn', Bun.spawn),
  spawnSync: recording('spawnSync', Bun.spawnSync),
  $: recording('shell', Bun.$),
});
Object.assign(globalThis, { fetch: recording('fetch', fetch) });
