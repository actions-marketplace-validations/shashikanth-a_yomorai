/**
 * Records evidence fixtures from real runs of the review engine against the
 * sample application (task 5.3).
 *
 *   pnpm exec tsx scripts/record-fixtures.ts           all fixtures
 *   pnpm exec tsx scripts/record-fixtures.ts <name>…   only the named ones
 *
 * Every fixture is what the engine stored for one review: the review record,
 * report, findings, scenarios, deployments, evidence items (with their bytes
 * under blobs/<sha256>), and the audit trail, plus whatever raw input the
 * situation turned on (a /build-id answer, a pull-request delivery sequence,
 * a browser execution result). Nothing is edited by hand afterwards.
 *
 * Fixtures:
 *   missing-evidence   the preview stops answering before performance is measured
 *   stale-deployment   the only preview reports the previous head commit
 *   concurrent-events  a push lands while the review runs, with a redelivery and an out-of-order event
 *   auth-failure       the stored credentials of an authentication profile are wrong
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { systemClock, type BrowserProvider, type ExecutionResult } from '@yomorai/core';
import { createAuthResolver, saveProfileSecret } from '@yomorai/auth-profiles';
import { FakeGitHub } from '@yomorai/github';
import { RepoConfig, type PullRequestInfo, type RepoConfigInput } from '@yomorai/schemas';
import { generateKeyHex } from '@yomorai/security';
import { lighthousePerformanceProvider } from '../apps/perf-runner/src/lighthouse.ts';
import { TEST_EMAIL } from '../apps/sample-app/server/serve.mjs';
import { localChromiumProvider } from '../packages/adapters-node/src/browser.ts';
import { createLocalEngine, type LocalEngine } from '../packages/adapters-node/src/local.ts';
import { runReview } from '@yomorai/engine';
import { serveVariant } from '../verification/e2e/sample.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'fixtures', 'recorded');
const REPO = 'larkspur/shop';
const SHA_BASE = 'a'.repeat(40);
const SHA_HEAD = 'b'.repeat(40);
const SHA_NEXT = 'c'.repeat(40);

export interface ManifestEntry {
  name: string;
  capturedAt: string;
  engine: { version: string; commit: string | null; browser: string };
  command: string;
  demonstrates: string;
  requirements: string[];
  expected: Record<string, unknown>;
}

const pr = (over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  repository: REPO,
  number: 17,
  title: 'Refresh the storefront',
  body: '',
  labels: [],
  author: 'dev-ada',
  baseRef: 'main',
  baseSha: SHA_BASE,
  headSha: SHA_HEAD,
  isFork: false,
  isDraft: false,
  files: [],
  ...over,
});

const config = (production: string, preview: string, over: Partial<RepoConfigInput> = {}): RepoConfig =>
  RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: [new URL(production).origin], discovery: [{ type: 'static', url: production }] },
      preview: { origins: [new URL(preview).origin], discovery: [{ type: 'static', url: preview }] },
    },
    routes: { discover: [], include: [] },
    defaultViewports: ['desktop-1440'],
    ...over,
  });

const deployment = (environment: 'production' | 'preview', url: string, sha: string) => ({
  environment,
  url,
  provider: 'static',
  deploymentId: environment + '-recorded',
  sha,
  source: 'configured',
  readyAt: null,
});

/** Blobs are written once by content hash; JSON refers to them as {"$blob": "<sha256>"}. */
class FixtureWriter {
  readonly dir: string;
  constructor(name: string) {
    this.dir = join(out, name);
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(join(this.dir, 'blobs'), { recursive: true });
  }
  blob(sha256: string, bytes: Uint8Array): void {
    writeFileSync(join(this.dir, 'blobs', sha256), bytes);
  }
  json(file: string, value: unknown): void {
    writeFileSync(join(this.dir, file), JSON.stringify(value, null, 2) + '\n');
  }
}

/** What the engine stored for a review, with every evidence blob. */
async function dumpReview(w: FixtureWriter, engine: LocalEngine, reviewId: string, extra: Record<string, unknown> = {}): Promise<void> {
  await engine.flush();
  const store = engine.store;
  const evidence = await store.listEvidence(reviewId);
  for (const e of evidence) {
    const bytes = await engine.deps.blobs.get(e.sha256);
    if (bytes) w.blob(e.sha256, bytes);
  }
  const review = await store.getReview(reviewId);
  w.json('record.json', {
    config: (await store.getConfig(review!.target.repository))!.config,
    review,
    report: await store.getReport(reviewId),
    findings: await store.listFindings(reviewId),
    scenarios: await store.listScenarios(reviewId),
    deployments: await store.listDeployments(reviewId),
    evidence,
    audit: await store.listAudit({ limit: 500 }),
    ...extra,
  });
}

/** An execution result with its screenshots moved to blobs. */
async function storableResult(w: FixtureWriter, r: ExecutionResult): Promise<unknown> {
  const { sha256Hex } = await import('@yomorai/security');
  const checkpoints = [];
  for (const cp of r.checkpoints) {
    let screenshot: unknown = null;
    if (cp.screenshot) {
      const sha = await sha256Hex(cp.screenshot);
      w.blob(sha, cp.screenshot);
      screenshot = { $blob: sha };
    }
    checkpoints.push({ ...cp, screenshot });
  }
  return { ...r, checkpoints };
}

/* ------------------------------------------------------------- fixtures */

async function missingEvidence(browser: BrowserProvider): Promise<Omit<ManifestEntry, 'name' | 'capturedAt' | 'engine' | 'command'>> {
  const [production, preview] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('baseline', SHA_HEAD)]);
  const cfg = config(production.url, preview.url, {
    routes: { discover: [], include: [{ path: '/pricing', critical: true, performance: true }] },
    analysis: { performance: { runs: 1 } } as RepoConfigInput['analysis'],
  });
  const engine = await createLocalEngine({ repository: REPO, config: cfg, configVersion: 'recorded', actor: 'local:recorder', browser, performance: lighthousePerformanceProvider() });
  // The preview deployment is taken down once the browser stages are done, before performance is measured.
  let previewStoppedAt: string | null = null;
  const inner = engine.deps.coordinator;
  engine.deps.coordinator = {
    ...inner,
    stageStarted: async (id, stage) => {
      if (stage === 'measure_performance' && previewStoppedAt === null) {
        await preview.close();
        previewStoppedAt = new Date().toISOString();
      }
      return inner.stageStarted(id, stage);
    },
  };
  try {
    const outcome = await engine.review({
      pr: pr(),
      deployments: { production: deployment('production', production.url, SHA_BASE), preview: deployment('preview', preview.url, SHA_HEAD) },
      files: {},
    });
    const w = new FixtureWriter('missing-evidence');
    await dumpReview(w, engine, outcome.reviewId, { situation: { previewStoppedAt, previewUrl: preview.url, productionUrl: production.url } });
    return {
      demonstrates:
        'Lighthouse succeeded for production and failed for preview, because the preview deployment stopped answering after the browser stages and before performance was measured. Evidence: screenshots, DOM snapshots, accessibility trees, axe results, runtime events and the Lighthouse JSON of both environments (the preview one holding only failed runs).',
      requirements: ['PERF-004', 'BROWSER-004'],
      expected: { performanceRoute: '/pricing', everyMetric: 'incomparable', performanceFindings: 0, reviewState: outcome.status },
    };
  } finally {
    await engine.close();
    await production.close();
  }
}

async function staleDeployment(browser: BrowserProvider): Promise<Omit<ManifestEntry, 'name' | 'capturedAt' | 'engine' | 'command'>> {
  const [production, preview] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('baseline', SHA_BASE)]);
  const cfg = config(production.url, preview.url, {
    environments: {
      production: { origins: [new URL(production.url).origin], discovery: [{ type: 'static', url: production.url }] },
      preview: { origins: [new URL(preview.url).origin], discovery: [{ type: 'static', url: preview.url }], readiness: { buildIdPath: '/build-id', timeoutSeconds: 5 } },
    },
    routes: { discover: [], include: [{ path: '/', critical: true }] },
  });
  const counting = { name: browser.name, executions: 0, execute: (r: Parameters<BrowserProvider['execute']>[0]) => (counting.executions++, browser.execute(r)), close: async () => {} };
  const engine = await createLocalEngine({ repository: REPO, config: cfg, configVersion: 'recorded', actor: 'local:recorder', browser: counting });
  const head = pr();
  engine.deps.github = new FakeGitHub().setRepository(REPO).setPullRequest(head);
  try {
    const buildId = await (await fetch(preview.url + '/build-id')).text();
    // As the orchestrator does: approve, start, and let the engine discover the deployments itself.
    const snapshot = { number: head.number, headSha: head.headSha, baseSha: head.baseSha, baseRef: head.baseRef, author: head.author, isFork: false, isDraft: false, labels: [], seq: 1 };
    const requested = engine.coordinator.requestReview({ pr: snapshot, actor: 'maint-mia', permission: 'admin', trigger: 'api' });
    if (!requested.ok) throw new Error(requested.reason);
    const approved = engine.coordinator.approve({ prNumber: head.number, sha: head.headSha, actor: 'maint-mia', permission: 'admin', channel: 'dashboard' });
    if (!approved.ok) throw new Error(approved.message);
    const started = engine.coordinator.startExecution(requested.reviewId);
    if (!started.ok) throw new Error(started.reason);
    const r = engine.coordinator.getReview(requested.reviewId)!;
    const result = await runReview(engine.deps, { reviewId: r.id, traceId: r.traceId, target: r.target, pr: head, config: cfg, isFork: false, files: {} });
    const outcome = { ...result, reviewId: r.id };
    const w = new FixtureWriter('stale-deployment');
    await dumpReview(w, engine, outcome.reviewId, { situation: { headSha: head.headSha, previewUrl: preview.url, previewBuildIdResponse: buildId, browserExecutions: counting.executions } });
    return {
      demonstrates:
        'The only preview deployment serves the previous head commit (its /build-id answers ' +
        SHA_BASE.slice(0, 7) +
        '… while the pull request head is ' +
        SHA_HEAD.slice(0, 7) +
        '…). Discovery waits until its timeout and the review fails without opening a browser.',
      requirements: ['DEPLOY-002', 'DEPLOY-003'],
      expected: { reviewState: 'failed', failureStage: 'discover_deployments', failureCode: 'preview_not_found_for_sha', browserExecutions: 0, evidenceItems: 0 },
    };
  } finally {
    await engine.close();
    await Promise.all([production.close(), preview.close()]);
  }
}

async function concurrentEvents(browser: BrowserProvider): Promise<Omit<ManifestEntry, 'name' | 'capturedAt' | 'engine' | 'command'>> {
  const [production, preview] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('baseline', SHA_HEAD)]);
  const cfg = config(production.url, preview.url, { routes: { discover: [], include: [{ path: '/products', critical: true }] } });
  const published: string[] = [];
  const engine = await createLocalEngine({
    repository: REPO,
    config: cfg,
    configVersion: 'recorded',
    actor: 'maint-mia',
    browser,
    publish: async (input) => void published.push(JSON.stringify(input).slice(0, 200)),
  });
  const head = pr();
  // While production is being executed, GitHub delivers a push (twice, as redeliveries happen) and a late event from before the review.
  const deliveries = [
    {
      deliveryId: 'd-push-c',
      action: 'synchronize' as const,
      pr: { number: head.number, headSha: SHA_NEXT, baseSha: SHA_BASE, baseRef: 'main', author: head.author, isFork: false, isDraft: false, labels: [], seq: Number.MAX_SAFE_INTEGER - 10 },
    },
    {
      deliveryId: 'd-push-c',
      action: 'synchronize' as const,
      pr: { number: head.number, headSha: SHA_NEXT, baseSha: SHA_BASE, baseRef: 'main', author: head.author, isFork: false, isDraft: false, labels: [], seq: Number.MAX_SAFE_INTEGER - 10 },
    },
    {
      deliveryId: 'd-late-open',
      action: 'opened' as const,
      pr: { number: head.number, headSha: SHA_BASE, baseSha: SHA_BASE, baseRef: 'main', author: head.author, isFork: false, isDraft: false, labels: [], seq: 1 },
    },
  ];
  const results: unknown[] = [];
  const inner = engine.deps.coordinator;
  let delivered = false;
  engine.deps.coordinator = {
    ...inner,
    stageStarted: async (id, stage) => {
      if (stage === 'execute_production' && !delivered) {
        delivered = true;
        for (const d of deliveries) results.push(engine.coordinator.handlePullRequestEvent(d));
      }
      return inner.stageStarted(id, stage);
    },
  };
  try {
    const outcome = await engine.review({
      pr: head,
      deployments: { production: deployment('production', production.url, SHA_BASE), preview: deployment('preview', preview.url, SHA_HEAD) },
      files: {},
    });
    const w = new FixtureWriter('concurrent-events');
    const reviews = engine.coordinator.listReviews(head.number);
    await dumpReview(w, engine, outcome.reviewId, {
      situation: { head: { number: head.number, headSha: head.headSha, baseSha: head.baseSha, author: head.author }, deliveries, deliveryResults: results, reviewsAfter: reviews, published },
    });
    return {
      demonstrates:
        'A push to the pull request arrives while the review of the previous head is executing production, together with a redelivery of the same event and an older event delivered late. The running review is superseded and stops; nothing is published for either commit; the redelivery and the late event change nothing.',
      requirements: ['LIFE-004', 'LIFE-007'],
      expected: { reviewedHead: SHA_HEAD, reviewState: 'superseded', newHead: SHA_NEXT, newReviewState: 'pending_approval', deliveryOutcomes: ['created', 'duplicate', 'stale'], published: 0 },
    };
  } finally {
    await engine.close();
    await Promise.all([production.close(), preview.close()]);
  }
}

async function authFailure(browser: BrowserProvider): Promise<Omit<ManifestEntry, 'name' | 'capturedAt' | 'engine' | 'command'>> {
  const [production, preview] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('baseline', SHA_HEAD)]);
  const key = generateKeyHex();
  const WRONG_PASSWORD = 'not-the-password-0451';
  const cfg = config(production.url, preview.url, {
    authProfiles: {
      tester: {
        mode: 'authenticated',
        environment: 'preview',
        origins: [new URL(preview.url).origin],
        login: {
          path: '/login',
          steps: [
            { action: 'type', target: { label: 'Email' }, text: '{{credentials.email}}' },
            { action: 'type', target: { label: 'Password' }, text: '{{credentials.password}}' },
            { action: 'click', target: { role: 'button', name: 'Sign in' } },
          ],
          success: '#account',
        },
      },
    },
    scenarios: [{ id: 'account', route: '/account', authProfile: 'tester', steps: [{ action: 'navigate', path: '/account' }] }],
  });
  // The resolver's browser calls (the sign-in attempt) are kept as raw execution results.
  const logins: ExecutionResult[] = [];
  const recordingBrowser: BrowserProvider = {
    name: browser.name,
    execute: async (r) => {
      const res = await browser.execute(r);
      if (r.scenario.id.startsWith('auth-login-')) logins.push(structuredClone(res));
      return res;
    },
    close: async () => {},
  };
  const engine = await createLocalEngine({
    repository: REPO,
    config: cfg,
    configVersion: 'recorded',
    actor: 'local:recorder',
    browser: recordingBrowser,
    secrets: { get: async (name) => (name === 'YOMORAI_PROFILE_KEY' ? key : null) },
    secretValues: [WRONG_PASSWORD],
  });
  await saveProfileSecret({
    store: engine.store,
    keyHex: key,
    keyVersion: 'k1',
    repository: REPO,
    environment: 'preview',
    profileId: 'tester',
    payload: { credentials: { email: TEST_EMAIL, password: WRONG_PASSWORD } },
    clock: systemClock,
  });
  engine.deps.auth = createAuthResolver({
    config: cfg,
    store: engine.store,
    secrets: engine.deps.secrets,
    browser: recordingBrowser,
    coordinator: engine.deps.coordinator,
    audit: async (r) => void (await engine.store.appendAudit(r)),
    clock: systemClock,
    sleep: engine.deps.sleep,
    analysis: cfg.analysis,
  });
  try {
    const outcome = await engine.review({
      pr: pr(),
      deployments: { production: deployment('production', production.url, SHA_BASE), preview: deployment('preview', preview.url, SHA_HEAD) },
      files: {},
    });
    const w = new FixtureWriter('auth-failure');
    const stored = [];
    for (const l of logins) stored.push(await storableResult(w, l));
    await dumpReview(w, engine, outcome.reviewId, {
      situation: {
        profileId: 'tester',
        previewUrl: preview.url,
        loginFlow: cfg.authProfiles.tester!.login,
        loginExecutions: stored,
        secretPlanted: 'the wrong password is not stored in this fixture; tests check its absence by its sha256 below',
        secretSha256: await (await import('@yomorai/security')).sha256Hex(new TextEncoder().encode(WRONG_PASSWORD)),
      },
    });
    return {
      demonstrates:
        'An authenticated profile whose stored password is wrong: the sign-in flow runs, the success selector never appears, and the scenario that needs the profile is not reported as passed or compared. The credential load is audited without the secret.',
      requirements: ['AUTH-001', 'AUDIT-001', 'CLASS-007'],
      expected: { loginOutcome: 'success selector did not appear', errorCode: 'not_authorized', reviewState: outcome.status, secretInFixture: false },
    };
  } finally {
    await engine.close();
    await Promise.all([production.close(), preview.close()]);
  }
}

const RECORDERS = { 'missing-evidence': missingEvidence, 'stale-deployment': staleDeployment, 'concurrent-events': concurrentEvents, 'auth-failure': authFailure } as const;

async function main(): Promise<void> {
  const wanted = process.argv.slice(2);
  const names = (wanted.length ? wanted : Object.keys(RECORDERS)) as (keyof typeof RECORDERS)[];
  mkdirSync(out, { recursive: true });
  const manifestPath = join(out, 'manifest.json');
  let manifest: ManifestEntry[] = [];
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestEntry[];
  } catch {
    manifest = [];
  }
  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    commit = null;
  }
  const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
  const browser = localChromiumProvider();
  try {
    for (const name of names) {
      const recorder = RECORDERS[name];
      if (!recorder) throw new Error('unknown fixture ' + name);
      console.log('recording ' + name + ' …');
      const entry = await recorder(browser);
      const record: ManifestEntry = {
        name,
        capturedAt: new Date().toISOString(),
        engine: { version, commit, browser: browser.name },
        command: 'pnpm exec tsx scripts/record-fixtures.ts ' + name,
        ...entry,
      };
      manifest = [...manifest.filter((m) => m.name !== name), record].sort((a, b) => a.name.localeCompare(b.name));
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
