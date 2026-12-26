// usage: bun gen-fixture.ts <outHome> <claudeMB> <codexMB> <opencodeMsgs> <accounts>
// Line shape copied from real stats: ~8KB/line mean, 20% usage lines of ~3.9KB, each request logged ~2.3x.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Database } from 'bun:sqlite';
const [out, claudeMB, codexMB, ocMsgs, accounts] = [process.argv[2]!, ...process.argv.slice(3).map(Number)] as [string, number, number, number, number];
let s = 42; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const filler = 'lorem \\"ipsum\\" dolor sit amet consectetur\\n'.repeat(600);
const text = (n: number) => { const t = filler.slice(0, n); return t.endsWith('\\') ? t.slice(0, -1) : t; };
const start = Date.parse('2026-06-01T00:00:00Z'), span = 200 * 864e5;
const names = ['personal', ...Array.from({ length: accounts - 1 }, (_, i) => `acct${i + 1}`)];
const seat = (a: string, p: string) => a === 'personal' ? `${out}/.${p}` : `${out}/.favo/accounts/${a}/${p}`;
const models = ['claude-opus-4-8', 'claude-sonnet-5', 'claude-haiku-4-5'];
let files = 0, bytes = 0;
for (const a of names) {
  let left = (claudeMB / accounts) * 1e6, f = 0;
  while (left > 0) {
    const size = Math.min(left, 2e5 + rnd() ** 3 * 6e6), dir = `${seat(a, 'claude')}/projects/-proj-${f % 25}`;
    mkdirSync(dir, { recursive: true });
    const sid = `${a}-sess-${f}`; let at = start + rnd() * span; const lines: string[] = []; let n = 0, r = 0;
    while (n < size) {
      at += rnd() * 60000; const ts = new Date(at).toISOString();
      const id = `msg_${a}_${f}_${r}`; const u = { input_tokens: 3, cache_read_input_tokens: (rnd() * 1e5) | 0, cache_creation_input_tokens: (rnd() * 5e3) | 0, output_tokens: (rnd() * 2e3) | 0 };
      const push = (l: string) => { lines.push(l); n += l.length + 1; };
      const copies = 1 + ((r * 7) % 4 > 1 ? 2 : 1);
      for (let c = 0; c < copies; c++) push(`{"type":"assistant","sessionId":"${sid}","timestamp":"${ts}","requestId":"req_${id}","message":{"id":"${id}","model":"${models[r % 3]}","content":[{"type":"text","text":"${text(3500)}"}],"usage":${JSON.stringify(u)}}}`);
      for (let c = 0; c < copies * 4; c++) push(`{"type":"user","sessionId":"${sid}","timestamp":"${ts}","message":{"content":[{"type":"tool_result","content":"${text((rnd() * 18000) | 0)}"}]}}`);
      r++;
    }
    writeFileSync(`${dir}/${sid}.jsonl`, lines.join('\n') + '\n'); left -= n; bytes += n; files++; f++;
  }
  left = (codexMB / accounts) * 1e6; f = 0;
  while (left > 0) {
    const size = Math.min(left, 2e5 + rnd() ** 3 * 6e6); let at = start + rnd() * span; const d = new Date(at).toISOString();
    const dir = `${seat(a, 'codex')}/sessions/${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}`; mkdirSync(dir, { recursive: true });
    const id = `${a}-roll-${f}`, lines = [`{"type":"session_meta","timestamp":"${d}","payload":{"id":"${id}"}}`, `{"type":"turn_context","timestamp":"${d}","payload":{"model":"gpt-5.5-codex"}}`]; let n = 0;
    const tot = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 };
    while (n < size) {
      at += rnd() * 60000; const ts = new Date(at).toISOString(); const i = 1000 + ((rnd() * 1e5) | 0), o = 1 + ((rnd() * 2e3) | 0);
      const last = { input_tokens: i, cached_input_tokens: i >> 1, output_tokens: o, reasoning_output_tokens: o >> 1, total_tokens: i + o };
      for (const k in tot) (tot as any)[k] += (last as any)[k];
      for (let c = 0; c < 6; c++) { const l = `{"type":"response_item","timestamp":"${ts}","payload":{"type":"function_call_output","output":"${text((rnd() * 12000) | 0)}"}}`; lines.push(l); n += l.length + 1; }
      const l = `{"type":"event_msg","timestamp":"${ts}","payload":{"type":"token_count","info":{"last_token_usage":${JSON.stringify(last)},"total_token_usage":${JSON.stringify(tot)}}}}`; lines.push(l); n += l.length + 1;
    }
    writeFileSync(`${dir}/rollout-${d.replaceAll(':', '-')}-${id}.jsonl`, lines.join('\n') + '\n'); left -= n; bytes += n; files++; f++;
  }
}
if (ocMsgs) {
  const dir = `${out}/.local/share/opencode`; mkdirSync(dir, { recursive: true });
  const db = new Database(`${dir}/opencode.db`); db.run('pragma journal_mode=wal');
  db.run('create table session(id text primary key, time_created integer)'); db.run('create table message(id text primary key, session_id text, time_created integer, data text)');
  db.transaction(() => { for (let i = 0; i < ocMsgs; i++) { const ses = `ses_${(i / 60) | 0}`; if (i % 60 === 0) db.run('insert into session values(?,?)', [ses, start + i * 1000]);
    db.run('insert into message values(?,?,?,?)', [`msg_${i}`, ses, start + i * 1000, JSON.stringify({ role: i % 2 ? 'assistant' : 'user', modelID: 'gpt-5.5', tokens: { input: 1000 + i % 999, output: i % 700, reasoning: i % 90, cache: { read: i % 5000, write: 0 } }, text: filler.slice(0, 600) })]); } })();
  db.run('pragma wal_checkpoint(truncate)'); db.close();
}
console.log(`${out}: files=${files} MB=${(bytes / 1e6) | 0} opencodeMsgs=${ocMsgs} accounts=${accounts}`);
