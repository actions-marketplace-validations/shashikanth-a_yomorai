/**
 * Test candidates from a real review of the sample application, approved and
 * exported as a pull request through the HTTP API of `yomorai serve`, with
 * GitHub played by FakeGitHub (which applies the REST client's input rules).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGitHub } from '@yomorai/github';
import { ApiError, type TestCandidate, type TestExportResponse } from '@yomorai/schemas';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { startLocalServer, type LocalServer } from '../../packages/adapters-node/src/server.ts';
import type { BrowserProvider } from '@yomorai/core';
import { fixtureModel } from './fixture-model.ts';
import { reviewVariant, type VariantReview } from './review.ts';

const REPO = 'larkspur/shop';
const MAIN_FILES = { 'package.json': '{"name":"larkspur"}', 'tests/smoke.spec.ts': '// existing test' };

let browser: BrowserProvider;
let review: VariantReview;
let server: LocalServer;
let github: FakeGitHub;
let candidates: TestCandidate[];

async function api<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(server.url + path, {
    method,
    headers: { authorization: 'Bearer ' + server.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as T };
}

beforeAll(async () => {
  browser = localChromiumProvider();
  review = await reviewVariant('intended-visual', { browser, models: { reasoning: fixtureModel('intended-visual') }, only: { routes: ['/products'] }, tests: true });
  expect(review.outcome.status, review.outcome.reason).toBe('succeeded');
  github = new FakeGitHub().setRepository(REPO, { defaultBranch: 'main' }).setFiles(REPO, 'main', MAIN_FILES).addBranch(REPO, 'main');
  // The engine's GitHub client: the same one the export uses.
  review.engine.deps.github = github;
  server = await startLocalServer({ engine: review.engine, port: 0, actor: 'local:maintainer' });
  candidates = (await api<TestCandidate[]>('GET', '/api/repos/larkspur/shop/tests?reviewId=' + review.outcome.reviewId)).body;
}, 400_000);

afterAll(async () => {
  await server?.close();
  await review?.close();
  await browser?.close();
});

describe('exporting approved test candidates', () => {
  it('[TESTGEN-004] candidates start proposed; export refuses anything not approved and the default branch, before touching GitHub', async () => {
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(candidates.every((c) => c.state === 'proposed')).toBe(true);
    const first = candidates[0]!;

    // Nothing approved yet: nothing to export, and GitHub is not called.
    const none = await api<unknown>('POST', '/api/repos/larkspur/shop/tests/export', { candidateIds: [first.id], mode: 'pull_request', branch: 'yomorai/tests-early' });
    expect(none.status).toBe(422);
    expect(ApiError.parse(none.body).code).toBe('invalid_input');

    const approved = await api<TestCandidate>('POST', '/api/tests/' + first.id + '/decision', { decision: 'approve' });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ id: first.id, state: 'approved', decidedBy: 'local:maintainer' });

    // The default branch, by name, is refused.
    const onMain = await api<unknown>('POST', '/api/repos/larkspur/shop/tests/export', { candidateIds: [first.id], mode: 'pull_request', branch: 'main' });
    expect(onMain.status).toBe(422);
    expect(ApiError.parse(onMain.body).message).toMatch(/new branch/);
    expect(github.openedPullRequests).toEqual([]);
    expect(github.branchesOf(REPO)).toEqual(['main']);
  });

  it('[TESTGEN-004] export as a pull request creates a new branch and opens a pull request against the default branch, without merging or changing it', async () => {
    const approvedIds = (await api<TestCandidate[]>('GET', '/api/repos/larkspur/shop/tests?reviewId=' + review.outcome.reviewId)).body.filter((c) => c.state === 'approved').map((c) => c.id);
    expect(approvedIds).toHaveLength(1);
    // A candidate nobody approved is named in the request too; it must be left out.
    const proposedId = candidates.find((c) => !approvedIds.includes(c.id))!.id;

    const callsBefore = github.calls.length;
    const res = await api<TestExportResponse>('POST', '/api/repos/larkspur/shop/tests/export', { candidateIds: [...approvedIds, proposedId], mode: 'pull_request', branch: 'yomorai/tests-products' });
    expect(res.status).toBe(200);
    expect(res.body.pullRequest).toMatchObject({ branch: 'yomorai/tests-products', url: expect.stringContaining('https://github.com/larkspur/shop/pull/') });
    // Only the approved candidate is exported; the proposed one is left out and stays proposed.
    expect(res.body.candidates.map((c) => [c.id, c.state])).toEqual([[approvedIds[0], 'exported']]);

    const opened = github.openedPullRequests;
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ repository: REPO, baseBranch: 'main', newBranch: 'yomorai/tests-products' });
    expect(opened[0]!.body).toContain('Nothing is merged automatically');
    expect(opened[0]!.files.map((f) => f.path)).toEqual(res.body.files.map((f) => f.path));
    expect(opened[0]!.files.every((f) => f.path.startsWith('tests/yomorai/') && f.content.includes("from '@playwright/test'"))).toBe(true);
    // GitHub saw a repository read and one pull request: no merge, no write to an existing branch.
    expect(github.calls.slice(callsBefore)).toEqual(['getRepository', 'openPullRequestWithFiles']);
    expect(github.branchesOf(REPO).sort()).toEqual(['main', 'yomorai/tests-products']);
    expect(await github.listFiles(REPO, 'main')).toEqual(Object.keys(MAIN_FILES));
    for (const [path, content] of Object.entries(MAIN_FILES)) expect(await github.getFile(REPO, path, 'main')).toBe(content);
    expect((await github.listFiles(REPO, 'yomorai/tests-products')).sort()).toEqual([...Object.keys(MAIN_FILES), ...opened[0]!.files.map((f) => f.path)].sort());

    // The stored state and the audit trail say the same.
    const after = (await api<TestCandidate[]>('GET', '/api/repos/larkspur/shop/tests?reviewId=' + review.outcome.reviewId)).body;
    expect(after.find((c) => c.id === approvedIds[0])!.state).toBe('exported');
    expect(after.find((c) => c.id === proposedId)!.state).toBe('proposed');
    const audit = await review.engine.store.listAudit({ limit: 200 });
    expect(audit.filter((a) => a.action === 'test_candidate_exported').map((a) => a.reason)).toEqual([expect.stringMatching(/as pull request #\d+ on new branch yomorai\/tests-products/)]);
    expect(await review.engine.store.verifyAudit()).toMatchObject({ ok: true });
  });

  it('[TESTGEN-004] exporting again onto the branch that now exists is refused: files are only ever added on a new branch', async () => {
    const exported = (await api<TestCandidate[]>('GET', '/api/repos/larkspur/shop/tests?reviewId=' + review.outcome.reviewId)).body.find((c) => c.state === 'exported')!;
    const other = candidates.find((c) => c.id !== exported.id)!;
    expect((await api<TestCandidate>('POST', '/api/tests/' + other.id + '/decision', { decision: 'approve' })).body.state).toBe('approved');
    const before = github.openedPullRequests.length;
    const again = await api<unknown>('POST', '/api/repos/larkspur/shop/tests/export', { candidateIds: [other.id], mode: 'pull_request', branch: 'yomorai/tests-products' });
    expect(again.status).toBe(422);
    expect(ApiError.parse(again.body).message).toMatch(/already exists/);
    expect(github.openedPullRequests).toHaveLength(before);
    expect(await github.listFiles(REPO, 'main')).toEqual(Object.keys(MAIN_FILES));
  });
});
