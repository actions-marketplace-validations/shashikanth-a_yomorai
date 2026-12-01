/**
 * Recorded-evidence fixtures (fixtures/recorded, written by
 * scripts/record-fixtures.ts from real engine runs against the sample
 * application). Every fixture loads through the published schemas with its
 * evidence bytes matching their hashes, and each is replayed through the
 * analysis or gate its situation turns on.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { comparePerformance } from '@yomorai/analysis-perf';
import { createAuthResolver, saveProfileSecret } from '@yomorai/auth-profiles';
import { Coordinator, emptyState, ManualClock, SequentialIds, type BrowserProvider, type ExecutionResult, type PullRequestEvent } from '@yomorai/core';
import { discoverDeployment } from '@yomorai/deployments';
import { FakeGitHub } from '@yomorai/github';
import {
  AuditRecord,
  AxeResult,
  AxTree,
  Deployment,
  DomSnapshot,
  EvidenceItem,
  Finding,
  FocusOrder,
  PerfMeasurement,
  RepoConfig,
  ResourceTiming,
  Review,
  ReviewReport,
  RuntimeEvents,
  Scenario,
  StepOutcomes,
  YomoraiError,
  type EvidenceKind,
} from '@yomorai/schemas';
import { generateKeyHex, sha256Hex } from '@yomorai/security';
import { SqlMetadataStore } from '@yomorai/storage';
import { nodeSqliteDriver } from '../../packages/adapters-node/src/storage/index.ts';

const dir = fileURLToPath(new URL('../../fixtures/recorded/', import.meta.url));
const NAMES = ['auth-failure', 'concurrent-events', 'missing-evidence', 'stale-deployment'];

const Manifest = z.array(
  z.strictObject({
    name: z.string(),
    capturedAt: z.string().datetime(),
    engine: z.strictObject({ version: z.string(), commit: z.string().nullable(), browser: z.string() }),
    command: z.string().startsWith('pnpm exec tsx scripts/record-fixtures.ts'),
    demonstrates: z.string().min(40),
    requirements: z.array(z.string().regex(/^[A-Z]+-\d{3}$/)).min(1),
    expected: z.record(z.string(), z.unknown()),
  }),
);

const Record_ = z.object({
  config: RepoConfig,
  review: Review,
  report: ReviewReport.nullable(),
  findings: z.array(Finding),
  scenarios: z.array(Scenario),
  deployments: z.array(Deployment),
  evidence: z.array(EvidenceItem),
  audit: z.array(AuditRecord),
  situation: z.record(z.string(), z.unknown()),
});
type Recorded = z.infer<typeof Record_>;

/** The schema each kind of JSON evidence is written with. */
const CONTENT: Partial<Record<EvidenceKind, z.ZodType>> = {
  dom_snapshot: DomSnapshot,
  ax_tree: AxTree,
  axe: AxeResult,
  focus_order: FocusOrder,
  lighthouse: PerfMeasurement,
  runtime_events: RuntimeEvents,
  resource_timing: ResourceTiming,
  step_outcomes: StepOutcomes,
};

const manifest = () => Manifest.parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')));
const load = (name: string): Recorded => Record_.parse(JSON.parse(readFileSync(join(dir, name, 'record.json'), 'utf8')));
const blob = (name: string, sha: string) => new Uint8Array(readFileSync(join(dir, name, 'blobs', sha)));
const jsonBlob = (name: string, sha: string): unknown => JSON.parse(new TextDecoder().decode(blob(name, sha)));
const expected = (name: string) => manifest().find((m) => m.name === name)!.expected;

describe('recorded fixtures load through the evidence schemas', () => {
  it('[BROWSER-005] the manifest lists every fixture with its capture command, engine version and expected outcome', () => {
    const m = manifest();
    expect(m.map((e) => e.name)).toEqual(NAMES);
    expect(
      readdirSync(dir)
        .filter((f) => statSync(join(dir, f)).isDirectory())
        .sort(),
    ).toEqual(NAMES);
    for (const e of m) expect(e.command).toBe('pnpm exec tsx scripts/record-fixtures.ts ' + e.name);
  });

  for (const name of NAMES) {
    it('[BROWSER-005] ' + name + ': records validate, and every evidence item carries complete provenance and matches its bytes', async () => {
      const r = load(name);
      expect(r.review.target.repository).toBe('larkspur/shop');
      for (const e of r.evidence) {
        expect(e.reviewId).toBe(r.review.id);
        expect(e.metadata.repository).toBe(r.review.target.repository);
        expect(e.metadata.prNumber).toBe(r.review.target.prNumber);
        expect(e.metadata.deploymentId.length, e.id).toBeGreaterThan(0);
        expect(r.deployments.map((d) => d.deploymentId)).toContain(e.metadata.deploymentId);
        const bytes = blob(name, e.sha256);
        expect(bytes.byteLength, e.id).toBe(e.bytes);
        expect(await sha256Hex(bytes), e.id).toBe(e.sha256);
        const schema = CONTENT[e.kind];
        if (schema) schema.parse(jsonBlob(name, e.sha256));
        else if (e.kind === 'screenshot') expect(new TextDecoder().decode(bytes.subarray(1, 4))).toBe('PNG');
      }
      // The audit trail is one unbroken hash chain.
      const chain = [...r.audit].sort((a, b) => a.seq - b.seq);
      for (let i = 1; i < chain.length; i++) expect(chain[i]!.prevHash, 'record ' + chain[i]!.seq).toBe(chain[i - 1]!.hash);
    });
  }

  it('[BROWSER-005] the missing-evidence fixture holds every kind the task names: screenshots, DOM, accessibility trees, runtime logs and Lighthouse JSON', () => {
    const kinds = new Set(load('missing-evidence').evidence.map((e) => e.kind));
    for (const k of ['screenshot', 'dom_snapshot', 'ax_tree', 'runtime_events', 'lighthouse'] as const) expect(kinds.has(k), k).toBe(true);
  });
});

describe('recorded fixtures replayed through the analyses and gates', () => {
  it('[PERF-004] missing-evidence: Lighthouse failed for preview and succeeded for production, so every metric is incomparable and nothing is called a regression or improvement', () => {
    const r = load('missing-evidence');
    const lighthouse = r.evidence.filter((e) => e.kind === 'lighthouse');
    expect(lighthouse.length).toBeGreaterThan(0);
    for (const formFactor of ['desktop', 'mobile'] as const) {
      const of = (environment: string) => lighthouse.find((e) => e.metadata.environment === environment && e.metadata.checkpoint === 'lighthouse-' + formFactor);
      const production = PerfMeasurement.parse(jsonBlob('missing-evidence', of('production')!.sha256));
      const preview = PerfMeasurement.parse(jsonBlob('missing-evidence', of('preview')!.sha256));
      // What was recorded: real metrics in production, only failed runs in preview.
      expect(production.runs.some((run) => run.ok && run.metrics.lcp !== null)).toBe(true);
      expect(preview.runs.length).toBeGreaterThan(0);
      expect(preview.runs.every((run) => !run.ok && run.error)).toBe(true);

      const replay = comparePerformance({
        production,
        preview,
        route: '/pricing',
        thresholds: r.config.analysis.performance.thresholds,
        context: { route: '/pricing', viewport: formFactor, scenarioId: 'perf', checkpoint: 'lighthouse-' + formFactor },
        evidence: { productionEvidence: [], previewEvidence: [] },
        idPrefix: 'replay',
      });
      expect(replay.comparison.metrics.map((m) => m.verdict)).toEqual(replay.comparison.metrics.map(() => 'incomparable'));
      expect(replay.observations).toEqual([]);
      expect(replay.gaps.map((g) => g.environment)).toEqual(['preview']);
      // The engine reported the same, and no finding about performance.
      const reported = r.report!.performance.find((p) => p.formFactor === formFactor && p.route === '/pricing')!;
      expect(reported.metrics.map((m) => m.verdict)).toEqual(replay.comparison.metrics.map((m) => m.verdict));
    }
    expect(r.findings.filter((f) => f.category === 'performance')).toEqual([]);
    expect(r.report!.categories.performance!.status).not.toBe('completed');
    expect(expected('missing-evidence')).toMatchObject({ everyMetric: 'incomparable', performanceFindings: 0 });
  });

  it('[DEPLOY-002] stale-deployment: the recorded build id names the previous head, discovery rejects it and times out with preview_not_found_for_sha', async () => {
    const r = load('stale-deployment');
    const s = r.situation as { headSha: string; previewUrl: string; previewBuildIdResponse: string; browserExecutions: number };
    expect(r.review.state).toBe('failed');
    expect(r.review.failure).toMatchObject({ code: 'preview_not_found_for_sha', stage: 'discover_deployments' });
    expect(s.browserExecutions).toBe(0);
    expect(r.evidence).toEqual([]);
    expect(r.audit.find((a) => a.action === 'deployment_url_rejected')).toMatchObject({ outcome: 'denied', reason: 'build_id_mismatch' });

    const discover = async (buildId: string) => {
      const clock = new ManualClock();
      const rejected: string[] = [];
      // The deployment as recorded: it answers, and its /build-id says what it said.
      const replayFetch = (async (url: string) => (new URL(url).pathname === '/build-id' ? new Response(buildId, { status: 200 }) : new Response('<!doctype html>', { status: 200 }))) as typeof fetch;
      const github = new FakeGitHub().setRepository('larkspur/shop');
      const run = discoverDeployment(
        {
          repository: 'larkspur/shop',
          prNumber: r.review.target.prNumber,
          headSha: s.headSha,
          baseSha: r.review.target.baseSha,
          environment: 'preview',
          config: r.config.environments.preview,
          github,
          secrets: { get: async () => null },
          fetch: replayFetch,
        },
        { clock, sleep: async (ms) => clock.advance(ms), onRejected: (_c, reason) => void rejected.push(reason) },
      );
      return {
        result: await run.then(
          (v) => v,
          (e: unknown) => e,
        ),
        rejected,
      };
    };
    const stale = await discover(s.previewBuildIdResponse);
    expect(stale.result).toBeInstanceOf(YomoraiError);
    expect((stale.result as YomoraiError).code).toBe('preview_not_found_for_sha');
    expect(stale.rejected).toContain('build_id_mismatch');
    // The same replay with the head commit's id is accepted: the recorded answer is what made the difference.
    const fresh = await discover(s.previewBuildIdResponse.replace(r.review.target.baseSha, s.headSha));
    expect(fresh.result).toMatchObject({ deployment: { url: s.previewUrl, environment: 'preview', sha: s.headSha } });
  });

  it('[LIFE-004, LIFE-007] concurrent-events: replaying the recorded deliveries supersedes the running review, ignores the redelivery and the late event, and permits no publication', () => {
    const r = load('concurrent-events');
    const s = r.situation as {
      head: { number: number; headSha: string; baseSha: string; author: string };
      deliveries: PullRequestEvent[];
      deliveryResults: { outcome: string }[];
      reviewsAfter: Review[];
      published: string[];
    };
    expect(r.review.state).toBe('superseded');
    expect(s.published).toEqual([]);
    expect(r.report).toBeNull();

    const coordinator = new Coordinator(
      emptyState('larkspur/shop', false),
      { triggers: r.config.triggers, trust: r.config.trust },
      { clock: new ManualClock(), ids: new SequentialIds(), configVersion: 'replay', audit: () => {} },
    );
    const pr = { number: s.head.number, headSha: s.head.headSha, baseSha: s.head.baseSha, baseRef: 'main', author: s.head.author, isFork: false, isDraft: false, labels: [], seq: 1000 };
    const requested = coordinator.requestReview({ pr, actor: 'maint-mia', permission: 'admin', trigger: 'cli' });
    if (!requested.ok) throw new Error(requested.reason);
    expect(coordinator.approve({ prNumber: pr.number, sha: pr.headSha, actor: 'maint-mia', permission: 'admin', channel: 'cli' }).ok).toBe(true);
    expect(coordinator.startExecution(requested.reviewId).ok).toBe(true);

    const outcomes = s.deliveries.map((d) => coordinator.handlePullRequestEvent(d).outcome);
    expect(outcomes).toEqual(s.deliveryResults.map((x) => x.outcome));
    expect(outcomes).toEqual(['created', 'duplicate', 'stale']);
    // The same end state as the recorded run: the reviewed head superseded, one new review waiting for its own approval.
    const states = (list: Review[]) => list.map((v) => v.target.headSha + ':' + v.state).sort();
    expect(states(coordinator.listReviews(pr.number))).toEqual(states(s.reviewsAfter));
    expect(coordinator.checkpoint(requested.reviewId)).toMatchObject({ action: 'stop' });
    expect(coordinator.authorizePublication(requested.reviewId).ok).toBe(false);
    const fresh = coordinator.listReviews(pr.number).find((v) => v.id !== requested.reviewId)!;
    expect(fresh.state).toBe('pending_approval');
    expect(coordinator.authorizePublication(fresh.id).ok).toBe(false);
  });

  it('[AUTH-001, AUDIT-001] auth-failure: the recorded sign-in replayed through the profile resolver is refused as not signed in, audited without the secret', async () => {
    const r = load('auth-failure');
    const s = r.situation as {
      profileId: string;
      previewUrl: string;
      loginExecutions: (Omit<ExecutionResult, 'checkpoints'> & { checkpoints: (Omit<ExecutionResult['checkpoints'][number], 'screenshot'> & { screenshot: { $blob: string } | null })[] })[];
      secretSha256: string;
    };
    const WRONG = 'not-the-password-0451';
    expect(await sha256Hex(new TextEncoder().encode(WRONG))).toBe(s.secretSha256);
    // The secret is nowhere in the fixture.
    const files = [join(dir, 'auth-failure', 'record.json'), ...readdirSync(join(dir, 'auth-failure', 'blobs')).map((f) => join(dir, 'auth-failure', 'blobs', f))];
    for (const f of files) expect(readFileSync(f).includes(WRONG), f).toBe(false);

    expect(r.review).toMatchObject({ state: 'failed', failure: { code: 'not_authorized', stage: 'execute_preview' } });
    // The scenario that needed the profile is not reported as run, compared or passed.
    expect(r.scenarios.find((x) => x.authProfile === s.profileId)!.status).not.toBe('compared');
    const load_ = r.audit.find((a) => a.action === 'credential_accessed')!;
    expect(load_.target).toMatchObject({ reviewId: r.review.id, subject: 'auth-profile:' + s.profileId + ':preview', executionId: expect.any(String) });
    expect(JSON.stringify(load_)).not.toContain(WRONG);

    // Replay: the resolver gets the recorded browser results for the same login flow.
    const results = s.loginExecutions.map(
      (x) => ({ ...x, checkpoints: x.checkpoints.map((c) => ({ ...c, screenshot: c.screenshot ? blob('auth-failure', c.screenshot.$blob) : null })) }) as ExecutionResult,
    );
    expect(results.at(-1)!.steps.steps.at(-1)).toMatchObject({ action: 'waitFor', outcome: 'element_not_found' });
    let n = 0;
    const replay: BrowserProvider = { name: 'replay', execute: async (req) => ({ ...results[n++]!, executionId: req.executionId }), close: async () => {} };
    const store = new SqlMetadataStore(nodeSqliteDriver(':memory:'), { clock: new ManualClock() });
    await store.migrate();
    const key = generateKeyHex();
    await saveProfileSecret({
      store,
      keyHex: key,
      keyVersion: 'k1',
      repository: 'larkspur/shop',
      environment: 'preview',
      profileId: s.profileId,
      payload: { credentials: { email: 'tester@larkspur.example', password: WRONG } },
      clock: new ManualClock(),
    });
    const audits: AuditRecord[] = [];
    const resolver = createAuthResolver({
      config: r.config,
      store,
      secrets: { get: async (k) => (k === 'YOMORAI_PROFILE_KEY' ? key : null) },
      browser: replay,
      coordinator: { awaitHumanAuth: async () => ({ ok: true }) },
      audit: async (a) => void audits.push(a as AuditRecord),
      clock: new ManualClock(),
      sleep: async () => {},
      analysis: r.config.analysis,
    });
    const refused = await resolver
      .stateFor({ reviewId: 'rev-replay', repository: 'larkspur/shop', environment: 'preview', profileId: s.profileId, baseUrl: s.previewUrl, executionId: 'ex-replay' })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(refused).toBeInstanceOf(YomoraiError);
    expect((refused as YomoraiError).code).toBe('not_authorized');
    expect((refused as YomoraiError).message).toContain('the success selector did not appear');
    expect(n).toBe(results.length);
    expect(audits.find((a) => a.action === 'credential_accessed')).toMatchObject({ target: { reviewId: 'rev-replay', executionId: 'ex-replay', subject: 'auth-profile:' + s.profileId + ':preview' } });
    expect(JSON.stringify(audits)).not.toContain(WRONG);
    expect(existsSync(join(dir, 'auth-failure', 'blobs'))).toBe(true);
  });
});
