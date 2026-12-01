/**
 * TESTGEN-004: proposed → approved | rejected → exported. Only a maintainer
 * decides. Export produces files, a patch, or a pull request on a NEW branch;
 * nothing here can write to an existing branch.
 */
import type { GitHubPort } from '@yomorai/core';
import { permissionAtLeast, YomoraiError, type AuditInput, type Permission, type TestCandidate } from '@yomorai/schemas';
import { escapeMarkdown } from '@yomorai/security';

export interface DecisionInput {
  decision: 'approve' | 'reject';
  /** Login of the person deciding. */
  actor: string;
  /** The actor's live permission on the repository. */
  permission: Permission;
  /** Minimum permission that may decide. Default `maintain`. */
  minPermission?: Permission;
  /** ISO-8601 UTC time of the decision. */
  now: string;
  repository?: string;
}

export type DecisionResult =
  | { ok: true; candidate: TestCandidate; audit: AuditInput }
  | { ok: false; code: 'not_authorized' | 'invalid_state'; reason: string; candidate: TestCandidate; audit: AuditInput };

/** Apply a maintainer's decision. Returns the audit record for the caller to append, also when the decision is refused. */
export function decide(candidate: TestCandidate, input: DecisionInput): DecisionResult {
  const min = input.minPermission ?? 'maintain';
  const action = input.decision === 'approve' ? 'test_candidate_approved' : 'test_candidate_rejected';
  const audit = (outcome: AuditInput['outcome'], reason: string): AuditInput => ({
    timestamp: input.now,
    actor: { type: 'user', id: input.actor },
    action,
    target: { ...(input.repository ? { repository: input.repository } : {}), reviewId: candidate.reviewId, subject: candidate.id },
    outcome,
    reason,
  });
  if (input.decision !== 'approve' && input.decision !== 'reject') {
    const reason = 'the decision must be "approve" or "reject"';
    return { ok: false, code: 'invalid_state', reason, candidate, audit: audit('denied', reason) };
  }
  if (!input.actor.trim() || !permissionAtLeast(input.permission, min)) {
    const reason = `deciding a test candidate needs ${min} permission; ${input.actor || 'the actor'} has ${input.permission}`;
    return { ok: false, code: 'not_authorized', reason, candidate, audit: audit('denied', reason) };
  }
  if (candidate.state !== 'proposed') {
    const reason = `only a proposed candidate can be decided; this one is ${candidate.state}`;
    return { ok: false, code: 'invalid_state', reason, candidate, audit: audit('denied', reason) };
  }
  if (input.decision === 'approve' && candidate.selfCheck.status !== 'passed') {
    const reason = `only a candidate whose self-check passed can be approved; this one is ${candidate.selfCheck.status}`;
    return { ok: false, code: 'invalid_state', reason, candidate, audit: audit('denied', reason) };
  }
  const state = input.decision === 'approve' ? 'approved' : 'rejected';
  return {
    ok: true,
    candidate: { ...candidate, state, decidedBy: input.actor, decidedAt: input.now },
    audit: audit('success', `candidate ${state} by ${input.actor} (${input.permission})`),
  };
}

/* -------------------------------------------------------------------- export */

export interface ExportFile {
  path: string;
  content: string;
}

export interface ExportInput {
  candidates: TestCandidate[];
  mode: 'files' | 'patch' | 'pull_request';
  /** Repository-relative directory for the test files, e.g. `tests/yomorai`. */
  directory: string;
  github?: GitHubPort;
  repository?: string;
  /** Branch the pull request targets. Defaults to the repository's default branch. */
  baseBranch?: string;
  /** The NEW branch that receives the files. Never the base or default branch. */
  branch?: string;
  /** Who asked for the export, for the audit record. */
  actor?: string;
}

export interface ExportResult {
  mode: ExportInput['mode'];
  /** The files of the approved candidates. */
  files: ExportFile[];
  /** A unified diff adding `files` (mode `patch`). */
  patch: string | null;
  pullRequest: { number: number; url: string; branch: string; baseBranch: string } | null;
  /** The candidates that were exported; marked `exported` once a pull request exists. */
  candidates: TestCandidate[];
  /** `test_candidate_exported`, for the caller to append; null when nothing was exported. */
  audit: AuditInput | null;
}

const slug = (s: string, max = 48): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '') || 'test';

function cleanDirectory(directory: string): string {
  const d = directory.trim().replace(/^\.\//, '').replace(/\/+$/, '');
  const segments = d.split('/');
  if (!d || d.startsWith('/') || d.includes('\\') || segments.some((s) => s === '' || s === '.' || s === '..' || !/^[A-Za-z0-9._@-]+$/.test(s)) || segments[0] === '.git') {
    throw new YomoraiError('invalid_input', 'the export directory must be a plain relative path inside the repository');
  }
  return d;
}

/** One `.spec.ts` file per approved candidate, with a file name that cannot collide. */
export function candidateFiles(candidates: readonly TestCandidate[], directory: string): ExportFile[] {
  const dir = cleanDirectory(directory);
  const seen = new Set<string>();
  return candidates.map((c) => {
    let path = `${dir}/${slug(c.name)}-${slug(c.id, 32)}.spec.ts`;
    for (let n = 2; seen.has(path); n++) path = `${dir}/${slug(c.name)}-${slug(c.id, 32)}-${n}.spec.ts`;
    seen.add(path);
    return { path, content: c.code.endsWith('\n') ? c.code : c.code + '\n' };
  });
}

/** A unified diff that adds the files; applies with `git apply`. */
export function patchFor(files: readonly ExportFile[]): string {
  return files
    .map((f) => {
      const endsWithNewline = f.content.endsWith('\n');
      const lines = (endsWithNewline ? f.content.slice(0, -1) : f.content).split('\n');
      return (
        [
          `diff --git a/${f.path} b/${f.path}`,
          'new file mode 100644',
          '--- /dev/null',
          `+++ b/${f.path}`,
          `@@ -0,0 +1,${lines.length} @@`,
          ...lines.map((l) => '+' + l),
          ...(endsWithNewline ? [] : ['\\ No newline at end of file']),
        ].join('\n') + '\n'
      );
    })
    .join('');
}

/**
 * Export approved candidates. Candidates in any other state are left out.
 * Every refusal happens before anything is sent to GitHub.
 */
export async function exportCandidates(input: ExportInput): Promise<ExportResult> {
  const approved = input.candidates.filter((c) => c.state === 'approved');
  const files = candidateFiles(approved, input.directory);
  const empty: ExportResult = { mode: input.mode, files, patch: null, pullRequest: null, candidates: approved, audit: null };
  const audit = (reason: string, sha?: string): AuditInput => ({
    actor: input.actor ? { type: 'user', id: input.actor } : { type: 'system', id: 'yomorai' },
    action: 'test_candidate_exported',
    target: {
      ...(input.repository ? { repository: input.repository } : {}),
      ...(approved[0] ? { reviewId: approved[0].reviewId } : {}),
      subject: approved
        .map((c) => c.id)
        .join(',')
        .slice(0, 500),
      ...(sha ? { sha } : {}),
    },
    outcome: 'success',
    reason,
  });

  if (input.mode === 'files') return approved.length ? { ...empty, audit: audit(`${approved.length} candidate(s) exported as files`) } : empty;
  if (input.mode === 'patch') return approved.length ? { ...empty, patch: patchFor(files), audit: audit(`${approved.length} candidate(s) exported as a patch`) } : { ...empty, patch: '' };
  if (input.mode !== 'pull_request') throw new YomoraiError('invalid_input', 'the export mode must be "files", "patch" or "pull_request"');

  if (!input.github || !input.repository) throw new YomoraiError('invalid_input', 'exporting as a pull request needs a GitHub connection and a repository');
  if (approved.length === 0) throw new YomoraiError('invalid_input', 'there are no approved candidates to export');
  const { defaultBranch } = await input.github.getRepository(input.repository);
  const baseBranch = input.baseBranch ?? defaultBranch;
  const branch = input.branch ?? `yomorai/tests-${slug(approved[0]!.reviewId, 40)}-${slug(approved[0]!.id, 24)}`;
  if (branch === baseBranch || branch === defaultBranch) {
    throw new YomoraiError('invalid_input', 'tests are exported only on a new branch, never on the base or default branch', { details: { branch } });
  }
  const list = approved.map(
    (c, i) =>
      `- ${escapeMarkdown(c.name, 200)}: ${escapeMarkdown(files[i]!.path, 300)} (self-check ${c.selfCheck.status === 'passed' ? 'passed against the preview' : c.selfCheck.status.replace('_', ' ')})`,
  );
  const opened = await input.github.openPullRequestWithFiles({
    repository: input.repository,
    baseBranch,
    newBranch: branch,
    title: `Add ${approved.length} Playwright test${approved.length === 1 ? '' : 's'} from Yomorai`,
    body: [
      'These tests were generated from behaviour observed in a preview deployment and approved by a maintainer.',
      '',
      ...list,
      '',
      'Nothing is merged automatically. Review the tests and merge this pull request when they are right for the repository.',
    ].join('\n'),
    files,
  });
  return {
    mode: 'pull_request',
    files,
    patch: null,
    pullRequest: { ...opened, branch, baseBranch },
    candidates: approved.map((c) => ({ ...c, state: 'exported' as const })),
    audit: audit(`${approved.length} candidate(s) exported as pull request #${opened.number} on new branch ${branch}`),
  };
}
