import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReportMarker } from './quality-report';
import { PostOutcome, postReport } from './report-comment';

const Commit = 'abc123';
const Body = `${ReportMarker}\nnew report`;
const Bot = { login: 'github-actions[bot]' };
const Person = { login: 'someone' };

type Comment = { id: number; body: string; user: { login: string } };

let comments: Comment[];
let requests: string[];
let refusal: { method: string; status: number; headers?: Record<string, string> } | undefined;
let brokenAnswer: (() => Response) | undefined;
let headCommit: string;
let server: Bun.Server<undefined>;

beforeEach(() => {
  comments = [];
  requests = [];
  refusal = undefined;
  brokenAnswer = undefined;
  headCommit = Commit;
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: answer });
});
afterEach(() => server.stop(true));

async function answer(request: Request) {
  const { pathname, searchParams } = new URL(request.url);
  requests.push(`${request.method} ${pathname}`);
  if (request.headers.get('authorization') !== 'Bearer secret') return Response.json({}, { status: 401 });
  if (refusal?.method === request.method) return Response.json({}, refusal);
  if (brokenAnswer) return brokenAnswer();
  if (pathname === '/repos/o/r/pulls/7') return Response.json({ head: { sha: headCommit } });
  if (request.method === 'GET') {
    const first = (Number(searchParams.get('page')) - 1) * 100;
    return Response.json(comments.slice(first, first + 100));
  }
  if (request.headers.get('content-type') !== 'application/json') return Response.json({}, { status: 415 });
  const { body } = (await request.json()) as { body: string };
  if (request.method === 'POST') comments.push({ id: 1_000 + comments.length, body, user: Bot });
  else comments.find(({ id }) => pathname === `/repos/o/r/issues/comments/${id}`)!.body = body;
  return Response.json({});
}

function post(changes: Partial<Parameters<typeof postReport>[0]> = {}) {
  const apiUrl = `http://127.0.0.1:${server.port}`;
  return postReport({
    apiUrl,
    repository: 'o/r',
    pullRequest: '7',
    commit: Commit,
    token: 'secret',
    body: Body,
    ...changes,
  });
}

describe('the comment on the pull request', () => {
  it('is added once, and updated in place by the next push', async () => {
    expect(await post({ body: `${ReportMarker}\nold report` })).toBe(PostOutcome.created);
    expect(await post()).toBe(PostOutcome.updated);
    expect(comments).toEqual([{ id: 1_000, body: Body, user: Bot }]);
  });
  it('is found past the first hundred comments', async () => {
    comments = Array.from({ length: 150 }, (_, id) => ({ id, body: 'hello', user: Person }));
    comments[149] = { id: 149, body: `${ReportMarker}\nold report`, user: Bot };
    expect(await post()).toBe(PostOutcome.updated);
    expect(comments).toHaveLength(150);
    expect(comments[149]!.body).toBe(Body);
  });
  it('never replaces a comment of a person who quoted the report, or another one of the bot', async () => {
    comments = [
      { id: 1, body: Body, user: Person },
      { id: 2, body: `see ${ReportMarker}`, user: Bot },
    ];
    expect(await post()).toBe(PostOutcome.created);
    expect(comments).toHaveLength(3);
  });
  it('is left to the newer run when another commit was pushed meanwhile', async () => {
    headCommit = 'def456';
    expect(await post()).toBe(PostOutcome.superseded);
    expect(requests).toEqual(['GET /repos/o/r/pulls/7']);
  });
  it.each(['POST', 'GET'])(
    'is skipped when the token may not write, as in a pull request from a fork (%s)',
    async (method) => {
      refusal = { method, status: 403 };
      expect(await post()).toBe(PostOutcome.notAllowed);
    }
  );
  it.each([429, 500, 503])('is skipped when GitHub answers %i', async (status) => {
    refusal = { method: 'POST', status };
    expect(await post()).toBe(PostOutcome.unavailable);
  });
  it.each([
    ['retry-after', '60'],
    ['x-ratelimit-remaining', '0'],
  ])(
    'is put down to GitHub, not to the token, when it refuses for too many requests (%s: %s)',
    async (header, value) => {
      refusal = { method: 'POST', status: 403, headers: { [header]: value } };
      expect(await post()).toBe(PostOutcome.unavailable);
    }
  );
  it('is added again when someone deleted the old one just before the update', async () => {
    comments = [{ id: 1, body: Body, user: Bot }];
    refusal = { method: 'PATCH', status: 404 };
    expect(await post()).toBe(PostOutcome.created);
    expect(comments).toHaveLength(2);
  });
  it('is skipped when a proxy answers with a page instead of JSON', async () => {
    brokenAnswer = () => new Response('<html>try later</html>');
    expect(await post()).toBe(PostOutcome.unavailable);
  });
  it('is skipped when the answer stops halfway', async () => {
    brokenAnswer = () =>
      new Response(
        new ReadableStream({
          async pull(controller) {
            controller.enqueue('{"head":');
            await Bun.sleep(10);
            server.stop(true);
          },
        })
      );
    expect(await post()).toBe(PostOutcome.unavailable);
  });
  it('is skipped when GitHub does not answer', async () => {
    await server.stop(true);
    expect(await post()).toBe(PostOutcome.unavailable);
  });
  it('fails on an answer that means the report itself is wrong', async () => {
    refusal = { method: 'POST', status: 422 };
    await expect(post()).rejects.toThrow('POST /repos/o/r/issues/7/comments answered 422');
  });
});

describe('posting in CI', () => {
  async function run() {
    const folder = mkdtempSync(join(tmpdir(), 'favo-post-'));
    try {
      const file = join(folder, 'report.md');
      await Bun.write(file, Body);
      const child = Bun.spawn([process.execPath, join(import.meta.dir, 'pr-report.ts'), 'post', file], {
        env: {
          ...process.env,
          GITHUB_API_URL: `http://127.0.0.1:${server.port}`,
          GITHUB_REPOSITORY: 'o/r',
          PULL_REQUEST: '7',
          COMMIT: Commit,
          GH_TOKEN: 'secret',
        },
        stdout: 'pipe',
      });
      const [printed, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      return { printed, code };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  it('leaves the comment', async () => {
    expect(await run()).toMatchObject({ code: 0, printed: expect.stringContaining('Added the quality report') });
    expect(comments[0]!.body).toBe(Body);
  });
  it('passes with a notice when it may not comment', async () => {
    refusal = { method: 'POST', status: 403 };
    expect(await run()).toMatchObject({ code: 0, printed: expect.stringContaining('::notice::') });
  });
});
