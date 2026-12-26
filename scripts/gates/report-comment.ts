import { ReportMarker } from './quality-report';

export const PostOutcome = {
  created: 'created',
  updated: 'updated',
  superseded: 'superseded',
  notAllowed: 'notAllowed',
  unavailable: 'unavailable',
} as const;
export type PostOutcome = (typeof PostOutcome)[keyof typeof PostOutcome];

export type ReportComment = {
  apiUrl: string;
  repository: string;
  pullRequest: string;
  commit: string;
  token: string;
  body: string;
};

type Comment = { id: number; body?: string; user?: { login: string } };

const Author = 'github-actions[bot]';
const PageSize = 100;
const ApiVersion = '2022-11-28';
const Forbidden = 403;
const NotFound = 404;
const TooManyRequests = 429;
const FirstServerError = 500;
const TimeoutMs = 30_000;

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export async function postReport(comment: ReportComment): Promise<PostOutcome> {
  try {
    const { repository, pullRequest, commit, body } = comment;
    const { head } = await call(comment, 'GET', `/repos/${repository}/pulls/${pullRequest}`);
    if (head.sha !== commit) return PostOutcome.superseded;
    const previous = await findPrevious(comment);
    if (previous && (await update(comment, previous.id))) return PostOutcome.updated;
    await call(comment, 'POST', `/repos/${repository}/issues/${pullRequest}/comments`, { body });
    return PostOutcome.created;
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    if (error.status === Forbidden) return PostOutcome.notAllowed;
    if (error.status === TooManyRequests || error.status >= FirstServerError) return PostOutcome.unavailable;
    throw error;
  }
}

async function findPrevious(comment: ReportComment) {
  const path = `/repos/${comment.repository}/issues/${comment.pullRequest}/comments?per_page=${PageSize}`;
  for (let page = 1; ; page += 1) {
    const comments: Comment[] = await call(comment, 'GET', `${path}&page=${page}`);
    const previous = comments.find(({ body, user }) => user?.login === Author && body?.startsWith(ReportMarker));
    if (previous || comments.length < PageSize) return previous;
  }
}

async function update(comment: ReportComment, id: number) {
  try {
    await call(comment, 'PATCH', `/repos/${comment.repository}/issues/comments/${id}`, { body: comment.body });
    return true;
  } catch (error) {
    if (error instanceof RequestError && error.status === NotFound) return false;
    throw error;
  }
}

async function call({ apiUrl, token }: ReportComment, method: string, path: string, payload?: object) {
  try {
    const response = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': ApiVersion,
        ...(payload && { 'Content-Type': 'application/json' }),
      },
      body: payload && JSON.stringify(payload),
      signal: AbortSignal.timeout(TimeoutMs),
    });
    if (!response.ok) throw new RequestError(statusOf(response), `${method} ${path} answered ${response.status}`);
    return await response.json();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(FirstServerError, `${method} ${path} got no usable answer: ${(error as Error).message}`);
  }
}

function statusOf({ status, headers }: Response) {
  const isRateLimited = headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0';
  return status === Forbidden && isRateLimited ? TooManyRequests : status;
}
