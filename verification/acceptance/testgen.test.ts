/**
 * Acceptance tests for the test-generation capability: one test per scenario of
 * openspec/changes/yomorai-v0-0-1/specs/test-generation/spec.md.
 */
import { describe, expect, it } from 'vitest';
import { ManualClock, SequentialIds } from '@yomorai/core';
import type { ReviewInput, RunRef, ScenarioRuns } from '@yomorai/engine';
import { FakeGitHub } from '@yomorai/github';
import { RepoConfig, TestCandidate, type Deployment, type Scenario } from '@yomorai/schemas';
import { createTestGenerator, decide, exportCandidates, locatorKind } from '@yomorai/testgen';
import { sampleConfig, sampleTarget } from '../../packages/schemas/src/testing.ts';
import { typecheckCandidate } from '../../packages/testgen/src/node.ts';
import { checkoutScenario, EVIDENCE_INDEX, FakeBrowser, FakeEvidence, PREVIEW_URL, successfulOutcomes } from '../../packages/testgen/src/testing.ts';

const REVIEW = 'rev_1';
const REPO = 'acme/shop';
const preview: Deployment = { environment: 'preview', url: PREVIEW_URL, provider: 'static', deploymentId: 'dep-1', sha: 'b'.repeat(40), source: 'test', readyAt: null };
const production: Deployment = { ...preview, environment: 'production', url: 'https://app.example.com', sha: null };
const input: ReviewInput = {
  reviewId: REVIEW,
  traceId: 'trace-1',
  target: sampleTarget(),
  pr: {
    repository: REPO,
    number: 7,
    title: 'Checkout',
    body: '',
    labels: [],
    author: 'dev-ada',
    baseRef: 'main',
    baseSha: 'a'.repeat(40),
    headSha: 'b'.repeat(40),
    isFork: false,
    isDraft: false,
    files: [],
  },
  config: RepoConfig.parse(sampleConfig()),
  isFork: false,
  files: {},
};

const runOf = (scenario: Scenario, stepsEvidence: string, over: Partial<RunRef> = {}): ScenarioRuns => ({
  scenario,
  preview: {
    executionId: 'ex-0',
    index: { ...EVIDENCE_INDEX, 'final:step_outcomes': stepsEvidence },
    checkpoints: ['paid', 'final'],
    firstGuardedStep: null,
    browserVersion: '140',
    authenticated: false,
    completed: true,
    stoppedBefore: null,
    authChallenge: null,
    navigationFailed: false,
    ...over,
  },
  production: null,
  productionSecond: null,
  skipped: {},
});

async function world() {
  const evidence = new FakeEvidence();
  const browser = new FakeBrowser();
  const generate = createTestGenerator({ store: evidence.store, blobs: evidence.blobs, browser, ids: new SequentialIds(), clock: new ManualClock(0), typecheck: typecheckCandidate });
  return { evidence, browser, generate: (runs: ScenarioRuns[]) => generate({ input, runs, deployments: { production, preview } }) };
}

describe('test-generation', () => {
  it('[TESTGEN-001] Failed scenario: a scenario that failed in preview yields no test candidate', { timeout: 120_000 }, async () => {
    const { evidence, browser, generate } = await world();
    const scenario = checkoutScenario();
    const outcomes = successfulOutcomes(scenario.steps);
    outcomes.steps[2] = { ...outcomes.steps[2]!, outcome: 'element_not_found', message: 'no button named Pay now' };
    for (let i = 3; i < outcomes.steps.length; i++) outcomes.steps[i] = { ...outcomes.steps[i]!, outcome: 'not_run' };
    await evidence.putStepOutcomes('ev-steps', REVIEW, scenario.id, { ...outcomes, completed: false });

    expect(await generate([runOf(scenario, 'ev-steps', { completed: false })])).toBe(0);
    // Even if the run record wrongly said "completed", the stored step outcomes decide.
    expect(await generate([runOf(scenario, 'ev-steps')])).toBe(0);
    expect(evidence.saved).toEqual([]);
    expect(browser.requests).toEqual([]);
  });

  it('[TESTGEN-002] Candidate view: every listed field is present and the code uses stable locators before CSS', { timeout: 120_000 }, async () => {
    const { evidence, generate } = await world();
    const scenario = checkoutScenario({ authProfile: null, requires: ['seed-cart'] });
    await evidence.putStepOutcomes('ev-steps', REVIEW, scenario.id, successfulOutcomes(scenario.steps));
    expect(await generate([runOf(scenario, 'ev-steps')])).toBe(1);

    const candidate = TestCandidate.parse(evidence.saved[0]);
    expect(candidate.name).toBe('Checkout opens the confirmation dialog');
    expect(candidate.route).toBe('/checkout');
    expect(candidate.preconditions).toEqual({ viewport: 'desktop-1440', authProfile: null, seedSets: ['seed-cart'] });
    expect(candidate.steps.length).toBeGreaterThanOrEqual(scenario.steps.length);
    expect(candidate.expectedOutcome).toContain('the page is at /checkout/done');
    expect(candidate.evidenceRefs).toEqual(['ev-steps', 'ev-shot-final', 'ev-dom-final']);
    expect(candidate.preservedBehaviour).toContain('as observed in the preview deployment');
    expect(candidate.code).toContain(`import { expect, test } from '@playwright/test';`);

    // Role, label and test id are used where the scenario has them; there is no CSS locator at all.
    expect(candidate.code).toContain('page.getByRole("button", { name: "Pay now" })');
    expect(candidate.code).toContain('page.getByLabel("Email")');
    expect(candidate.code).toContain('page.getByTestId("order-summary")');
    expect(candidate.code).not.toContain('page.locator(');
    const kinds = scenario.steps.flatMap((s) => ('target' in s && s.target ? [locatorKind(s.target)] : s.action === 'assert' && 'target' in s.expect ? [locatorKind(s.expect.target)] : []));
    expect(kinds).toEqual(['label', 'role', 'testId']);
  });

  it('[TESTGEN-003] Candidate self-check: a generated candidate is type-checked, run against preview and shown with its result', { timeout: 120_000 }, async () => {
    const { evidence, browser, generate } = await world();
    const passing = checkoutScenario({ id: 'sc-pass' });
    const failing = checkoutScenario({ id: 'sc-fail', name: 'Checkout that no longer works' });
    await evidence.putStepOutcomes('ev-pass', REVIEW, passing.id, successfulOutcomes(passing.steps));
    await evidence.putStepOutcomes('ev-fail', REVIEW, failing.id, successfulOutcomes(failing.steps));
    const execute = browser.execute.bind(browser);
    browser.execute = async (request) => {
      browser.failAt = request.scenario.id === 'sc-fail' ? { index: 3, outcome: 'assertion_failed', message: 'expected element to be visible' } : null;
      return execute(request);
    };

    expect(await generate([runOf(passing, 'ev-pass'), runOf(failing, 'ev-fail')])).toBe(2);
    const [ok, bad] = evidence.saved;
    expect(typecheckCandidate(ok!.code)).toEqual({ ok: true, errors: [] });
    expect(ok).toMatchObject({ state: 'proposed', selfCheck: { status: 'passed' } });
    expect(bad).toMatchObject({ state: 'invalid', selfCheck: { status: 'failed', message: 'step 4 (assert) ended as assertion_failed: expected element to be visible' } });
    expect(browser.requests.map((r) => [r.environment, r.baseUrl])).toEqual([
      ['preview', PREVIEW_URL],
      ['preview', PREVIEW_URL],
    ]);
    // An invalid candidate cannot be approved, so it is never exported.
    expect(decide(bad!, { decision: 'approve', actor: 'maint-grace', permission: 'admin', now: '2026-11-30T12:00:00.000Z' }).ok).toBe(false);
  });

  it('[TESTGEN-004] Export as PR: a maintainer exports approved candidates on a new branch as a pull request against the default branch, unmerged', { timeout: 120_000 }, async () => {
    const { evidence, generate } = await world();
    const scenario = checkoutScenario();
    await evidence.putStepOutcomes('ev-steps', REVIEW, scenario.id, successfulOutcomes(scenario.steps));
    await generate([runOf(scenario, 'ev-steps')]);
    const proposed = evidence.saved[0]!;

    const github = new FakeGitHub();
    github.setRepository(REPO, { defaultBranch: 'main' }).addBranch(REPO, 'main').setFiles(REPO, 'main', { 'README.md': '# shop' });
    github.setPermission(REPO, 'dev-ada', 'write').setPermission(REPO, 'maint-grace', 'maintain');
    const now = '2026-11-30T12:00:00.000Z';

    // A contributor with write access cannot approve.
    const denied = decide(proposed, { decision: 'approve', actor: 'dev-ada', permission: await github.getPermission(REPO, 'dev-ada'), minPermission: 'maintain', now });
    expect(denied).toMatchObject({ ok: false, code: 'not_authorized', audit: { action: 'test_candidate_approved', outcome: 'denied' } });
    expect((await exportCandidates({ candidates: [denied.candidate], mode: 'files', directory: 'tests/yomorai' })).files).toEqual([]);

    const approved = decide(proposed, { decision: 'approve', actor: 'maint-grace', permission: await github.getPermission(REPO, 'maint-grace'), minPermission: 'maintain', now, repository: REPO });
    expect(approved).toMatchObject({ ok: true, candidate: { state: 'approved', decidedBy: 'maint-grace' }, audit: { action: 'test_candidate_approved', outcome: 'success' } });

    // Targeting the default branch itself is refused before anything reaches GitHub.
    await expect(
      exportCandidates({ candidates: [approved.candidate], mode: 'pull_request', directory: 'tests/yomorai', github, repository: REPO, baseBranch: 'main', branch: 'main' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(github.calls).not.toContain('openPullRequestWithFiles');
    expect(github.branchesOf(REPO)).toEqual(['main']);

    const result = await exportCandidates({ candidates: [approved.candidate], mode: 'pull_request', directory: 'tests/yomorai', github, repository: REPO, actor: 'maint-grace' });
    expect(github.openedPullRequests).toHaveLength(1);
    const pr = github.openedPullRequests[0]!;
    expect(pr.baseBranch).toBe('main');
    expect(pr.newBranch).not.toBe('main');
    expect(github.branchesOf(REPO)).toEqual(['main', pr.newBranch]);
    expect(pr.files).toEqual([{ path: 'tests/yomorai/checkout-opens-the-confirmation-dialog-tc-1.spec.ts', content: proposed.code }]);
    // Nothing was merged: the default branch has only what it had.
    expect(await github.listFiles(REPO, 'main')).toEqual(['README.md']);
    expect(result.candidates.map((c) => c.state)).toEqual(['exported']);
    expect(result.audit).toMatchObject({ action: 'test_candidate_exported', outcome: 'success', actor: { type: 'user', id: 'maint-grace' } });
    expect(result.pullRequest).toMatchObject({ number: pr.number, baseBranch: 'main', branch: pr.newBranch });
  });
});
