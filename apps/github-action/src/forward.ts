/**
 * Forward mode (DEPLOYOPS-004): ask the user's own deployment to review a
 * pull request. Only the pull request's number is sent. The deployment reads
 * the pull request itself, and the review still waits for a maintainer to
 * approve the exact commit, so this request authorizes nothing.
 *
 * No pull-request code is read, checked out or executed here.
 */
import { deploymentUrl, error, InputError, isForkPullRequest, notice, repositoryOf, warning, type ActionIo, type ActionResult, type Inputs } from './io.ts';

export const NO_TOKEN_FORK =
  'No deployment token is available to this run: GitHub does not pass secrets to workflows triggered by pull requests from forks. ' +
  'Nothing was sent. A maintainer can start the review by commenting `/yomorai review` on the pull request.';
export const NO_TOKEN =
  'The "token" input is empty, so no review was requested. Store a deployment API token with the "review" scope as a repository secret and pass it as `token`. ' +
  'A maintainer can also start the review by commenting `/yomorai review` on the pull request.';

interface StartReviewResponse {
  reviewId?: unknown;
  created?: unknown;
  state?: unknown;
}

interface ApiErrorBody {
  code?: unknown;
  message?: unknown;
}

const REQUEST_TIMEOUT_MS = 30_000;

/** A sentence for the responses an operator is most likely to meet; the status codes are those of packages/api. */
function explain(status: number, body: ApiErrorBody): string {
  const code = typeof body.code === 'string' ? body.code : '';
  const detail = typeof body.message === 'string' ? ' ' + body.message.slice(0, 300) : '';
  if (status === 401) return 'The deployment rejected the token (HTTP 401). Check that the secret holds a current API token of this repository.';
  if (status === 403) return 'The deployment refused the request (HTTP 403' + (code ? ' ' + code : '') + '). The token needs the "review" scope for this repository.' + detail;
  if (status === 404) return 'The deployment does not know this repository or pull request (HTTP 404). Check that the GitHub App is installed on the repository.' + detail;
  if (status === 503 && code === 'schema_out_of_date') return "The deployment's database schema is behind its code (HTTP 503 schema_out_of_date). Apply the migrations." + detail;
  return 'The deployment answered HTTP ' + status + (code ? ' ' + code : '') + '.' + detail;
}

export async function forward(io: ActionIo, inputs: Inputs): Promise<ActionResult> {
  const skipped = (message: string): ActionResult => ({ exitCode: 0, outputs: { 'review-id': '', conclusion: 'skipped' }, message });

  // Decided before anything else, and before any network call: without a token there is nothing safe to do.
  if (!inputs.token) {
    const fork = isForkPullRequest(io);
    const message = fork ? NO_TOKEN_FORK : NO_TOKEN;
    if (fork) notice(io, message);
    else warning(io, message);
    return skipped(message);
  }
  // The runner masks registered secrets on its own; this covers a token that reached the input some other way.
  io.log('::add-mask::' + inputs.token);

  if (!inputs.url) throw new InputError('Forward mode needs the "url" input: the URL of your Yomorai deployment.');
  const base = deploymentUrl(inputs.url, 'url');
  const repository = repositoryOf(io);
  if (inputs.prNumber === null) throw new InputError('No pull request number: run on a pull_request event or pass "pr-number".');
  if (inputs.categories || inputs.routes || inputs.viewports || inputs.productionUrl || inputs.previewUrl) {
    warning(io, 'In forward mode the deployment takes URLs, categories, routes and viewports from the repository configuration on the default branch; those inputs are ignored.');
  }

  const failed = (message: string): ActionResult => {
    if (inputs.failOn === 'never') warning(io, message);
    else error(io, message);
    return { exitCode: inputs.failOn === 'never' ? 0 : 1, outputs: { 'review-id': '', conclusion: 'error' }, message };
  };

  let response: Response;
  try {
    response = await io.fetch(base + '/api/repos/' + repository + '/reviews', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + inputs.token, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'yomorai-github-action' },
      body: JSON.stringify({ prNumber: inputs.prNumber }),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    // The cause may echo the request, which carries the token: only its name is reported.
    return failed('The deployment at ' + base + ' could not be reached (' + (cause instanceof Error ? cause.name : 'network error') + ').');
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const record = body !== null && typeof body === 'object' ? (body as StartReviewResponse & ApiErrorBody) : {};
  if (!response.ok) return failed(explain(response.status, record));

  const reviewId = typeof record.reviewId === 'string' ? record.reviewId : '';
  const state = typeof record.state === 'string' ? record.state : '';
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(reviewId) || !/^[a-z_]{1,40}$/.test(state)) return failed('The deployment answered HTTP ' + response.status + ' without a review id and state.');

  const message =
    'Review ' +
    reviewId +
    (record.created === true ? ' was created' : ' already exists') +
    ' for ' +
    repository +
    '#' +
    inputs.prNumber +
    '; its state is `' +
    state +
    '`.' +
    (state === 'pending_approval' ? ' Nothing runs until a maintainer approves the head commit, for example with `/yomorai approve <sha>` on the pull request.' : '') +
    ' The result is published by the deployment as a check run on the pull request.';
  notice(io, message);
  return { exitCode: 0, outputs: { 'review-id': reviewId, conclusion: state }, message };
}
