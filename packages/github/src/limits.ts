/** Limits and text helpers shared by the REST client and the in-memory fake. */
import { YomoraiError } from '@yomorai/schemas';

/** Check-run `output.summary` and `output.text`: "Maximum length: 65535 characters" (https://docs.github.com/en/rest/checks/runs). */
export const CHECK_OUTPUT_MAX = 65_535;
/** GitHub shows at most three action buttons on a check run; label 20, description 40, identifier 20 characters. */
export const CHECK_ACTIONS_MAX = 3;
export const CHECK_ACTION_LABEL_MAX = 20;
export const CHECK_ACTION_DESCRIPTION_MAX = 40;
export const CHECK_ACTION_IDENTIFIER_MAX = 20;
/**
 * The REST reference does not state a maximum issue-comment length; the API is
 * reported to reject bodies over 65536 characters, so stay below that.
 */
export const COMMENT_BODY_MAX = 65_000;
export const TRUNCATION_MARKER = '\n\n…truncated';

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** Cut without splitting a surrogate pair. */
function cut(text: string, length: number): string {
  let end = Math.max(0, length);
  if (end > 0 && isHighSurrogate(text.charCodeAt(end - 1))) end--;
  return text.slice(0, end);
}

/** Truncate to `max` characters, ending in a visible marker when anything was removed. */
export function truncateText(text: string, max: number, marker = TRUNCATION_MARKER): string {
  if (text.length <= max) return text;
  return cut(text, max - marker.length) + marker;
}

/**
 * Truncate Markdown to `max` characters without leaving it open: the cut is
 * moved back to a line boundary when one is near, an HTML tag or entity cut in
 * half is dropped, and an unterminated code fence is closed.
 */
export function truncateMarkdown(text: string, max: number, marker = TRUNCATION_MARKER): string {
  if (text.length <= max) return text;
  const reserve = marker.length + 8; // room for a closing fence
  let head = cut(text, max - reserve);
  const lastBreak = head.lastIndexOf('\n');
  if (lastBreak > head.length - 2000 && lastBreak > 0) head = head.slice(0, lastBreak);
  else head = head.replace(/<[^>]*$/, '').replace(/&[#\w]*$/, '');
  let fence: string | null = null;
  for (const line of head.split('\n')) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!m) continue;
    if (fence === null) fence = m[1]!;
    else if (m[1]![0] === fence[0] && m[1]!.length >= fence.length) fence = null;
  }
  if (fence !== null) head += '\n' + fence.slice(0, 7);
  return cut(head, max - marker.length) + marker;
}

const MARKER_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** The hidden HTML comment that identifies the one consolidated comment (GH-002). */
export function commentMarkerTag(marker: string): string {
  if (!MARKER_RE.test(marker)) throw new YomoraiError('invalid_input', 'comment marker must be 1-64 characters of letters, digits, "_", ".", ":" or "-"');
  return `<!-- yomorai:${marker} -->`;
}

/** Body as published: truncated if needed, with the marker always intact at the end. */
export function bodyWithMarker(body: string, marker: string): string {
  const tag = commentMarkerTag(marker);
  return truncateMarkdown(body, COMMENT_BODY_MAX - tag.length - 2) + '\n\n' + tag;
}

export function assertRepository(repository: string): string {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || repository.split('/').some((p) => p === '.' || p === '..')) {
    throw new YomoraiError('invalid_input', 'repository must be "owner/name"');
  }
  return repository;
}

/** Conservative subset of `git check-ref-format` for branch names. */
export function isValidBranchName(name: string): boolean {
  if (!name || name.length > 200) return false;
  if (!/^[A-Za-z0-9._\-/]+$/.test(name)) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.endsWith('.lock')) return false;
  if (name.includes('..') || name.includes('//') || name.includes('/.')) return false;
  return !name.startsWith('.') && name !== 'HEAD';
}

export interface NewPullRequestInput {
  repository: string;
  baseBranch: string;
  newBranch: string;
  title: string;
  body: string;
  files: { path: string; content: string }[];
}

/** Static checks for opening a pull request on a new branch (TESTGEN-004). */
export function assertNewPullRequestInput(input: NewPullRequestInput): void {
  assertRepository(input.repository);
  if (!isValidBranchName(input.baseBranch) || !isValidBranchName(input.newBranch)) {
    throw new YomoraiError('invalid_input', 'branch names must be plain git branch names');
  }
  if (input.newBranch === input.baseBranch) {
    throw new YomoraiError('invalid_input', 'the new branch must differ from the base branch; existing branches are never written to');
  }
  if (!input.title.trim()) throw new YomoraiError('invalid_input', 'pull request title is empty');
  if (input.files.length === 0) throw new YomoraiError('invalid_input', 'no files to add');
  const seen = new Set<string>();
  for (const f of input.files) {
    const segments = f.path.split('/');
    const bad = !f.path || f.path.startsWith('/') || f.path.includes('\\') || f.path.includes('\0') ||
      segments.some((s) => s === '' || s === '.' || s === '..') || segments[0] === '.git';
    if (bad) throw new YomoraiError('invalid_input', 'file paths must be relative paths inside the repository', { details: { path: f.path.slice(0, 200) } });
    if (seen.has(f.path)) throw new YomoraiError('invalid_input', 'duplicate file path', { details: { path: f.path.slice(0, 200) } });
    seen.add(f.path);
  }
}

export interface NormalizedCheckOutput {
  summary: string;
  text: string | undefined;
  actions: { label: string; description: string; identifier: string }[];
}

/** Apply GitHub's documented check-run limits (GH-001). */
export function normalizeCheckRun(input: {
  status: string;
  conclusion?: string;
  summary: string;
  text?: string;
  actions?: { label: string; description: string; identifier: string }[];
}): NormalizedCheckOutput {
  if (input.status === 'completed' && !input.conclusion) throw new YomoraiError('invalid_input', 'a completed check run needs a conclusion');
  if (input.status !== 'completed' && input.conclusion) throw new YomoraiError('invalid_input', 'only a completed check run may carry a conclusion');
  const actions = (input.actions ?? []).slice(0, CHECK_ACTIONS_MAX).map((a) => {
    // The identifier is echoed back by the requested_action webhook, so it is never shortened silently.
    if (!a.identifier || a.identifier.length > CHECK_ACTION_IDENTIFIER_MAX) {
      throw new YomoraiError('invalid_input', `check run action identifier must be 1-${CHECK_ACTION_IDENTIFIER_MAX} characters`);
    }
    return {
      label: truncateText(a.label, CHECK_ACTION_LABEL_MAX, '…'),
      description: truncateText(a.description, CHECK_ACTION_DESCRIPTION_MAX, '…'),
      identifier: a.identifier,
    };
  });
  return {
    summary: truncateMarkdown(input.summary, CHECK_OUTPUT_MAX),
    text: input.text === undefined ? undefined : truncateMarkdown(input.text, CHECK_OUTPUT_MAX),
    actions,
  };
}
