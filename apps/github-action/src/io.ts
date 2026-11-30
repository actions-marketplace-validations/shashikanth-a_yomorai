/**
 * What the action touches outside its inputs. Everything is injected so the
 * scripts can be run in-process under test, with no network and no runner.
 *
 * This file and its siblings `forward.ts`, `local.ts` and `run.ts` are run by
 * plain `node` on a runner (Node strips the types), so they import nothing
 * but Node's own modules and each other, and use only erasable syntax.
 */

export interface ActionIo {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** One line to the job log. Workflow commands (`::notice::…`) go through here too. */
  log(line: string): void;
  readFile(path: string): string;
  appendFile(path: string, text: string): void;
}

export interface ActionOutputs {
  'review-id': string;
  conclusion: string;
}

export interface ActionResult {
  /** Exit code of the step: 0 also covers the neutral cases, which GitHub cannot express otherwise. */
  exitCode: number;
  outputs: ActionOutputs;
  /** What happened, in one sentence, as written to the log and the job summary. */
  message: string;
}

export type FailOn = 'findings' | 'incomplete' | 'never';

export interface Inputs {
  mode: 'forward' | 'local';
  url: string;
  token: string;
  prNumber: number | null;
  productionUrl: string;
  previewUrl: string;
  categories: string;
  routes: string;
  viewports: string;
  /** Absolute path of the configuration file fetched from the default branch, or '' when there is none. */
  configFile: string;
  models: boolean;
  failOn: FailOn;
}

export class InputError extends Error {}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Escape a value for a workflow command, as the runner expects. */
export const escapeCommand = (text: string): string => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export const notice = (io: ActionIo, text: string): void => io.log('::notice title=Yomorai::' + escapeCommand(text));
export const warning = (io: ActionIo, text: string): void => io.log('::warning title=Yomorai::' + escapeCommand(text));
export const error = (io: ActionIo, text: string): void => io.log('::error title=Yomorai::' + escapeCommand(text));

/** The repository the workflow runs in. For a pull request from a fork this is still the base repository. */
export function repositoryOf(io: ActionIo): string {
  const repository = io.env.GITHUB_REPOSITORY ?? '';
  if (!REPOSITORY.test(repository)) throw new InputError('GITHUB_REPOSITORY is not set to owner/name.');
  return repository;
}

interface EventPayload {
  pull_request?: { number?: unknown; head?: { repo?: { full_name?: unknown } | null } };
  number?: unknown;
}

export function readEvent(io: ActionIo): EventPayload {
  const path = io.env.GITHUB_EVENT_PATH;
  if (!path) return {};
  try {
    const value: unknown = JSON.parse(io.readFile(path));
    return value !== null && typeof value === 'object' ? (value as EventPayload) : {};
  } catch {
    return {};
  }
}

/** True when the pull request's head is in another repository (or that repository is gone). */
export function isForkPullRequest(io: ActionIo): boolean {
  const pr = readEvent(io).pull_request;
  if (!pr) return false;
  const head = pr.head?.repo?.full_name;
  return typeof head !== 'string' || head.toLowerCase() !== (io.env.GITHUB_REPOSITORY ?? '').toLowerCase();
}

const input = (io: ActionIo, name: string): string => (io.env['YOMORAI_INPUT_' + name] ?? '').trim();

export function readInputs(io: ActionIo): Inputs {
  const mode = input(io, 'MODE') || 'forward';
  if (mode !== 'forward' && mode !== 'local') throw new InputError('Input "mode" must be "forward" or "local", got "' + mode + '".');
  const failOn = input(io, 'FAIL_ON') || 'findings';
  if (failOn !== 'findings' && failOn !== 'incomplete' && failOn !== 'never') throw new InputError('Input "fail-on" must be "findings", "incomplete" or "never", got "' + failOn + '".');
  const models = input(io, 'MODELS') || 'false';
  if (models !== 'true' && models !== 'false') throw new InputError('Input "models" must be "true" or "false".');

  const given = input(io, 'PR_NUMBER');
  let prNumber: number | null = null;
  if (given) {
    if (!/^[1-9]\d{0,9}$/.test(given)) throw new InputError('Input "pr-number" must be a positive integer.');
    prNumber = Number(given);
  } else {
    const event = readEvent(io);
    const fromEvent = event.pull_request?.number ?? event.number;
    if (typeof fromEvent === 'number' && Number.isInteger(fromEvent) && fromEvent > 0) prNumber = fromEvent;
  }

  return {
    mode,
    url: input(io, 'URL'),
    token: input(io, 'TOKEN'),
    prNumber,
    productionUrl: input(io, 'PRODUCTION_URL'),
    previewUrl: input(io, 'PREVIEW_URL'),
    categories: input(io, 'CATEGORIES'),
    routes: input(io, 'ROUTES'),
    viewports: input(io, 'VIEWPORTS'),
    configFile: input(io, 'CONFIG_FILE'),
    models: models === 'true',
    failOn,
  };
}

/** An https URL, or http on localhost; no credentials, query or fragment. Returned without a trailing slash. */
export function deploymentUrl(value: string, what: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InputError('Input "' + what + '" is not a URL.');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new InputError('Input "' + what + '" must be an https URL.');
  if (url.username || url.password) throw new InputError('Input "' + what + '" must not contain credentials.');
  if (url.search || url.hash) throw new InputError('Input "' + what + '" must not have a query string or fragment.');
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

/** Write the step outputs and the job summary, when the runner provides the files for them. */
export function publish(io: ActionIo, result: ActionResult): void {
  // The values are identifiers and fixed words; a line break would let a value add an output of its own.
  const clean = (v: string) => v.replace(/[\r\n]/g, ' ');
  if (io.env.GITHUB_OUTPUT) {
    io.appendFile(io.env.GITHUB_OUTPUT, 'review-id=' + clean(result.outputs['review-id']) + '\nconclusion=' + clean(result.outputs.conclusion) + '\n');
  }
  if (io.env.GITHUB_STEP_SUMMARY) {
    io.appendFile(io.env.GITHUB_STEP_SUMMARY, '### Yomorai\n\n' + result.message + '\n');
  }
}
