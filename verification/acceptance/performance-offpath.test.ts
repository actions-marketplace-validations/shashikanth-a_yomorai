import { describe, expect, it } from 'vitest';
import { encodePng } from '@yomorai/analysis-visual';
import { ManualClock, SequentialIds, type BrowserProvider, type ExecutionRequest, type ExecutionResult, type GitHubPort, type PerformanceProvider } from '@yomorai/core';
import { ScriptedModel } from '@yomorai/ai';
import { runReview } from '@yomorai/engine';
import { publisher } from '@yomorai/reporting';
import { RepoConfig, type DomSnapshot, type PerfMeasurement, type PullRequestInfo, type ReviewReport } from '@yomorai/schemas';
import { createLocalEngine } from '../../packages/adapters-node/src/local.ts';

/**
 * PERF-006: performance measurement starts once the deployments are known, runs beside the browser and
 * comparison stages, and never holds back the other results. A report that is ready first is published
 * with performance pending and updated, on the same check run, when the measurement finishes.
 */

const AT = '2026-11-30T10:00:00.000Z';
const SHA_PROD = 'a'.repeat(40);
const SHA_PREV = 'b'.repeat(40);
const png = encodePng({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(200) });
const dom: DomSnapshot = {
  url: 'http://x/',
  title: 'Shop',
  viewport: { width: 1440, height: 900 },
  document: { width: 1440, height: 900 },
  nodes: [
    {
      id: 0,
      parent: null,
      depth: 0,
      tag: 'body',
      attrs: {},
      text: '',
      box: { x: 0, y: 0, width: 100, height: 100 },
      visible: true,
      interactive: false,
      role: null,
      name: null,
      styles: {},
      path: 'html>body',
    },
  ],
  truncated: false,
};

function browser(log: string[]): BrowserProvider {
  return {
    name: 'scripted',
    async execute(req: ExecutionRequest): Promise<ExecutionResult> {
      log.push('browser:' + req.environment);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const runtime = req.environment === 'preview' ? [{ type: 'page_error' as const, message: 'TypeError: totals is undefined', url: req.baseUrl + '/', stepIndex: 0, timestamp: AT }] : [];
      return {
        executionId: req.executionId,
        environment: req.environment,
        scenarioId: req.scenario.id,
        browserProvider: 'scripted',
        browserVersion: '1.0',
        startedAt: AT,
        endedAt: AT,
        steps: {
          steps: req.scenario.steps.map((s, index) => ({ index, action: s.action, outcome: 'succeeded' as const, url: req.baseUrl + '/', dialogOpen: false, durationMs: 1 })),
          completed: true,
          stoppedBefore: null,
        },
        checkpoints: [{ name: 'final', afterStep: req.scenario.steps.length - 1, screenshot: png, dom, axTree: { nodes: [] }, focusOrder: null, axe: null, missing: [] }],
        runtime,
        resources: { entries: [] },
        blocked: [],
        firstGuardedStep: null,
        authChallenge: null,
        browserSeconds: 1,
        capture: req.capture ?? 'full',
      };
    },
    async close() {},
  };
}

const measurement = (url: string, formFactor: 'desktop' | 'mobile', lcp: number): PerfMeasurement =>
  ({
    url,
    formFactor,
    provider: 'scripted-lighthouse',
    lighthouseVersion: '13.0.0',
    settingsKey: 'navigation:' + formFactor,
    chromeVersion: '1.0',
    runs: [
      {
        index: 0,
        ok: true,
        metrics: { lcp, cls: 0, fcp: 100, tbt: 0, speedIndex: 200, inp: null, transferBytes: 1000, requestCount: 3, jsBytes: 100, imageBytes: 10 },
        requestsByType: { document: 1, script: 2 },
      },
    ],
  }) as unknown as PerfMeasurement;

/** A performance provider that measures only once released, and records the order of its calls. */
function gatedPerformance(calls: string[]): { provider: PerformanceProvider; release(): void; started: Promise<void> } {
  let release!: () => void;
  let markStarted!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  return {
    provider: {
      name: 'scripted-lighthouse',
      async measure(input) {
        calls.push((input.url.includes('preview') ? 'preview' : 'production') + ':' + input.formFactor);
        markStarted();
        await gate;
        return measurement(input.url, input.formFactor, input.url.includes('preview') ? 2600 : 1200);
      },
    },
    release: () => release(),
    started,
  };
}

const pr: PullRequestInfo = {
  repository: 'acme/shop',
  number: 9,
  title: 'Totals',
  body: 'Refactor totals.',
  labels: [],
  author: 'dev-ada',
  baseRef: 'main',
  baseSha: SHA_PROD,
  headSha: SHA_PREV,
  isFork: false,
  isDraft: false,
  files: [],
};

const perfConfig = () =>
  RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
      preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'static', url: 'https://preview.example.com' }] },
    },
    routes: { framework: 'none', discover: [], include: [{ path: '/', critical: true, performance: true }] },
    defaultViewports: ['desktop-1440'],
    analysis: { performance: { runs: 2 } },
  });

async function setup(log: string[], perf: PerformanceProvider, publish: Parameters<typeof createLocalEngine>[0]['publish']) {
  return createLocalEngine({
    repository: 'acme/shop',
    config: perfConfig(),
    configVersion: 'test',
    browser: browser(log),
    performance: perf,
    publish,
    clock: new ManualClock(Date.parse(AT)),
    ids: new SequentialIds(),
    actor: 'local:test',
  });
}
const deployments = {
  production: { environment: 'production' as const, url: 'https://app.example.com', provider: 'static', deploymentId: 'p', sha: SHA_PROD, source: 'test', readyAt: null },
  preview: { environment: 'preview' as const, url: 'https://preview.example.com', provider: 'static', deploymentId: 'v', sha: SHA_PREV, source: 'test', readyAt: null },
};

describe('performance off the critical path', () => {
  it('[PERF-006] measurement starts with the browser stages, the report is published with performance pending, then updated when it arrives', async () => {
    const log: string[] = [];
    const calls: string[] = [];
    const perf = gatedPerformance(calls);
    const published: { interim: boolean; report: ReviewReport; state: string }[] = [];
    const engine: Awaited<ReturnType<typeof setup>> = await setup(log, perf.provider, async ({ report, interim }) => {
      published.push({ interim: interim === true, report, state: engine.coordinator.getReview(report.reviewId)!.state });
      // The measurement is held back until the rest of the report has gone out.
      if (interim) perf.release();
    });
    const running = engine.review({ pr, deployments });
    await perf.started;
    // Measurement began before the browser stages had finished: it does not wait for them.
    expect(log.length).toBeLessThan(3);
    const outcome = await running;
    expect(outcome.status, outcome.reason).toBe('succeeded');

    expect(published.map((p) => p.interim)).toEqual([true, false]);
    const [first, last] = published as [(typeof published)[number], (typeof published)[number]];
    expect(first.report.categories.performance).toEqual({ status: 'pending', reason: 'performance measurement is still running' });
    expect(first.report.performance).toEqual([]);
    // Everything else was already there: the runtime regression is in the first publication.
    expect(first.report.findings.map((f) => f.observation.kind)).toContain('introduced_page_error');
    expect(first.state).toBe('running');
    expect(last.report.categories.performance).toEqual({ status: 'completed' });
    expect(last.report.performance.map((c) => c.formFactor).sort()).toEqual(['desktop', 'mobile']);
    // The performance findings continue the numbering of the others.
    const ids = last.report.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(last.report.findings.slice(0, first.report.findings.length).map((f) => f.id)).toEqual(first.report.findings.map((f) => f.id));
    expect(last.report.findings.some((f) => f.category === 'performance')).toBe(true);
    expect(engine.coordinator.getReview(outcome.reviewId)!.state).toBe('succeeded');
    expect((await engine.store.getReport(outcome.reviewId))!.categories.performance!.status).toBe('completed');
    // PERF-003 is unchanged: within a route and form factor, runs alternate between the environments.
    expect(calls).toEqual(['production:desktop', 'preview:desktop', 'production:desktop', 'preview:desktop', 'production:mobile', 'preview:mobile', 'production:mobile', 'preview:mobile']);
    await engine.close();
  });

  it('[PERF-006, MODEL-007] the run that only measures performance never starts the intent call; the intent stage beside it owns that', async () => {
    const fast: PerformanceProvider = { name: 'scripted-lighthouse', measure: async (input) => measurement(input.url, input.formFactor, 1200) };
    const engine = await setup([], fast, async () => {});
    const model = new ScriptedModel('scripted-intent', [new Error('the intent model must not be called')]);
    engine.deps.models = { ...engine.deps.models, reasoning: model };
    const snapshot = { number: pr.number, headSha: pr.headSha, baseSha: pr.baseSha, baseRef: pr.baseRef, author: pr.author, isFork: false, isDraft: false, labels: [], seq: 1 };
    const created = engine.coordinator.requestReview({ pr: snapshot, actor: 'local:test', permission: 'admin', trigger: 'cli' });
    if (!created.ok) throw new Error(created.reason);
    expect(engine.coordinator.approve({ prNumber: pr.number, sha: pr.headSha, actor: 'local:test', permission: 'admin', channel: 'cli' }).ok).toBe(true);
    expect(engine.coordinator.startExecution(created.reviewId).ok).toBe(true);
    const review = engine.coordinator.getReview(created.reviewId)!;
    const input = { reviewId: review.id, traceId: review.traceId, target: review.target, pr, config: perfConfig(), isFork: false, files: {}, deployments };
    await runReview(engine.deps, input, { performance: true });
    expect(model.requests).toEqual([]);
    await engine.close();
  });

  it('[PERF-006] a measurement that finishes first is published once, with no pending state', async () => {
    const calls: string[] = [];
    const fast: PerformanceProvider = { name: 'scripted-lighthouse', measure: async (input) => (calls.push(input.formFactor), measurement(input.url, input.formFactor, 1200)) };
    const published: boolean[] = [];
    // The browser is slow: performance is ready long before the comparison.
    const slow = browser([]);
    const engine = await setup([], fast, async ({ interim }) => void published.push(interim === true));
    engine.deps.browser = { ...slow, execute: async (r) => (await new Promise((resolve) => setTimeout(resolve, 60)), slow.execute(r)) };
    const outcome = await engine.review({ pr, deployments });
    expect(outcome.status, outcome.reason).toBe('succeeded');
    expect(published).toEqual([false]);
    expect(outcome.report!.categories.performance).toEqual({ status: 'completed' });
    await engine.close();
  });

  it('[PERF-006] an interim publication keeps the check in progress without a conclusion; the final one completes the same check run', async () => {
    const checks: { externalId: string; status: string; conclusion?: string; title: string }[] = [];
    const github = {
      upsertCheckRun: async (c: { externalId: string; status: string; conclusion?: string; title: string }) => (checks.push(c), 1),
      upsertComment: async () => 1,
    } as unknown as GitHubPort;
    const log: string[] = [];
    const calls: string[] = [];
    const perf = gatedPerformance(calls);
    const publish = publisher(github);
    const engine = await setup(log, perf.provider, async (input) => {
      await publish(input);
      if (input.interim) perf.release();
    });
    const outcome = await engine.review({ pr, deployments });
    expect(outcome.status).toBe('succeeded');
    expect(checks).toHaveLength(2);
    expect(checks[0]).toMatchObject({ status: 'in_progress', title: 'Performance measurement still running' });
    expect(checks[0]!.conclusion).toBeUndefined();
    expect(checks[1]).toMatchObject({ status: 'completed', conclusion: 'failure' });
    expect(checks[1]!.externalId).toBe(checks[0]!.externalId);
    await engine.close();
  });

  it('[PERF-006] the coordinator permits an interim publication only while performance alone is unfinished, and only a final one completes the review', async () => {
    const calls: string[] = [];
    const perf = gatedPerformance(calls);
    const permits: { interim: boolean; ok: boolean; completeOk?: boolean }[] = [];
    const engine: Awaited<ReturnType<typeof setup>> = await setup([], perf.provider, async ({ reviewId, interim }) => {
      if (interim) {
        // Completing now would claim a finished review while performance still runs.
        permits.push({ interim: true, ok: true, completeOk: engine.coordinator.complete(reviewId).ok });
        perf.release();
      }
    });
    const outcome = await engine.review({ pr, deployments });
    expect(outcome.status).toBe('succeeded');
    expect(permits).toEqual([{ interim: true, ok: true, completeOk: false }]);
    const audit = await engine.store.listAudit({ repository: 'acme/shop', limit: 200 });
    expect(
      audit
        .filter((a) => a.action === 'result_published')
        .map((a) => a.reason)
        .sort(),
    ).toEqual(['interim_publication_authorized', 'publication_authorized']);
    await engine.close();
  });
});
