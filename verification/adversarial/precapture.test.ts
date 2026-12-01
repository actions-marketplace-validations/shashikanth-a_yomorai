import { describe, expect, it } from 'vitest';
import { encodePng } from '@yomorai/analysis-visual';
import { ManualClock, SequentialIds, type BrowserProvider, type ExecutionRequest, type ExecutionResult } from '@yomorai/core';
import { precaptureProduction, setPrecapture } from '@yomorai/engine';
import { RepoConfig, type DomSnapshot, type PullRequestInfo, type RepoConfigInput } from '@yomorai/schemas';
import { createLocalEngine } from '../../packages/adapters-node/src/local.ts';
import { precaptureDecision } from '../../apps/worker/src/webhook.ts';

/**
 * AUTHZ-008 (critical): the production-baseline pre-capture is off by default, only a maintainer can turn it
 * on (audited, as is a refusal), it runs only configured production scenarios at the deployed default-branch
 * commit under the production guard and the budget, and it never opens a preview or runs pull-request code.
 */

const AT = Date.parse('2026-11-30T10:00:00.000Z');
const DEPLOYED = 'abc123'.padEnd(40, '0');
const png = encodePng({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(140) });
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
      text: 'Shop',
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

function recordingBrowser(requests: ExecutionRequest[]): BrowserProvider {
  return {
    name: 'scripted',
    async execute(req): Promise<ExecutionResult> {
      requests.push(req);
      return {
        executionId: req.executionId,
        environment: req.environment,
        scenarioId: req.scenario.id,
        browserProvider: 'scripted',
        browserVersion: '131.0',
        startedAt: '2026-11-30T10:00:00.000Z',
        endedAt: '2026-11-30T10:00:01.000Z',
        steps: {
          steps: req.scenario.steps.map((s, index) => ({ index, action: s.action, outcome: 'succeeded' as const, url: req.baseUrl + '/', dialogOpen: false, durationMs: 1 })),
          completed: true,
          stoppedBefore: null,
        },
        checkpoints: [{ name: 'final', afterStep: req.scenario.steps.length - 1, screenshot: png, dom, axTree: { nodes: [] }, focusOrder: null, axe: null, missing: [] }],
        runtime: [],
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

const configOf = (over: Partial<RepoConfigInput> = {}) =>
  RepoConfig.parse({
    version: 1,
    environments: {
      production: {
        origins: ['https://app.example.com'],
        discovery: [{ type: 'static', url: 'https://app.example.com' }],
        readiness: { buildIdPath: '/build-id' },
        safeRequests: [{ method: 'POST', url: 'https://app.example.com/api/search*', reason: 'read-only search' }],
      },
      preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'static', url: 'https://preview.example.com' }], readiness: { buildIdPath: '/build-id' } },
    },
    routes: {
      framework: 'none',
      discover: [],
      include: [
        { path: '/', critical: true },
        { path: '/products', critical: true },
      ],
    },
    defaultViewports: ['desktop-1440'],
    ...over,
  });

async function setup(config = configOf()) {
  const requests: ExecutionRequest[] = [];
  const clock = new ManualClock(AT);
  const engine = await createLocalEngine({ repository: 'acme/shop', config, configVersion: 'test', browser: recordingBrowser(requests), clock, ids: new SequentialIds(), actor: 'local:test' });
  const fetched: string[] = [];
  engine.deps.fetch = (async (input: Parameters<typeof fetch>[0]) => (fetched.push(String(input)), new Response(DEPLOYED))) as typeof fetch;
  const deps = { store: engine.store, blobs: engine.deps.blobs, browser: engine.deps.browser, ledger: engine.deps.ledger, clock, fetch: engine.deps.fetch, installationId: 'local', secretValues: [] };
  const deployment = { repository: 'acme/shop', config, commit: DEPLOYED, productionUrl: 'https://app.example.com', ref: 'main', defaultBranch: 'main' };
  return { engine, requests, fetched, deps, deployment, clock };
}

const enable = (store: Parameters<typeof setPrecapture>[0]['store'], maintainer: boolean, actor = 'ana') =>
  setPrecapture({ store, repository: 'acme/shop', enabled: true, actor, permission: maintainer ? 'maintain' : 'write', maintainer, nowIso: '2026-11-30T09:00:00.000Z' });

describe('opt-in production-baseline pre-capture (adversarial)', () => {
  it('[AUTHZ-008] by default nothing is executed when the default branch deploys', async () => {
    const s = await setup();
    expect((await s.engine.store.getRepoSettings('acme/shop')).precapture.enabled).toBe(false);
    expect(await precaptureProduction(s.deps, s.deployment)).toEqual({ status: 'not_enabled' });
    expect(s.requests).toEqual([]);
    expect(s.fetched).toEqual([]);
    // The Worker does not even start one.
    expect(precaptureDecision({ state: 'success', ref: 'main', defaultBranch: 'main', environmentUrl: 'https://app.example.com', installationId: 42 }, false)).toBe('disabled');
  });

  it('[AUTHZ-008] a user without maintainer permission cannot enable it, and the refusal is audited', async () => {
    const s = await setup();
    expect(await enable(s.engine.store, false, 'dev-dan')).toEqual({ ok: false, reason: 'not_maintainer' });
    expect((await s.engine.store.getRepoSettings('acme/shop')).precapture.enabled).toBe(false);
    const audit = await s.engine.store.listAudit({ repository: 'acme/shop' });
    expect(audit.find((a) => a.action === 'precapture_setting_changed')).toMatchObject({ actor: { id: 'dev-dan' }, outcome: 'denied', reason: 'not_maintainer:write' });
    expect(await precaptureProduction(s.deps, s.deployment)).toEqual({ status: 'not_enabled' });
    expect(s.requests).toEqual([]);
  });

  it('[AUTHZ-008] enabled by a maintainer: configured production scenarios run at the deployed commit under the production guard, audited with who enabled it', async () => {
    const s = await setup();
    expect((await enable(s.engine.store, true)).ok).toBe(true);
    const r = await precaptureProduction(s.deps, s.deployment);
    expect(r).toMatchObject({ status: 'captured', scenarios: 2, executions: 4, cached: 4 });
    // Only production, only through the guard's allowlists, never a preview.
    for (const q of s.requests) {
      expect(q.environment).toBe('production');
      expect(q.baseUrl).toBe('https://app.example.com');
      expect(q.allowedOrigins).toEqual(['https://app.example.com']);
      expect(q.safeRequests).toEqual(s.deployment.config.environments.production.safeRequests);
      expect(q.auth).toBeNull();
    }
    expect(s.fetched.every((u) => u.startsWith('https://app.example.com/'))).toBe(true);
    const audit = await s.engine.store.listAudit({ repository: 'acme/shop' });
    expect(audit.find((a) => a.action === 'precapture_setting_changed' && a.outcome === 'success')).toMatchObject({ actor: { id: 'ana' } });
    expect(audit.find((a) => a.action === 'precapture_executed')).toMatchObject({ target: { sha: DEPLOYED }, reason: 'enabled_by:ana' });
    // Its cost is in the spend ledger, charged to no review.
    const spend = await s.engine.store.listSpend({ repository: 'acme/shop' });
    expect(spend.length).toBeGreaterThan(0);
    expect(spend.every((e) => e.reviewId === null && e.stage === 'precapture')).toBe(true);
  });

  it('[AUTHZ-008] a later review whose production reports that commit reuses the pre-captured executions, under the cache rules', async () => {
    const s = await setup();
    await enable(s.engine.store, true);
    await precaptureProduction(s.deps, s.deployment);
    s.requests.length = 0;
    const pr: PullRequestInfo = {
      repository: 'acme/shop',
      number: 3,
      title: 'Copy',
      body: 'Copy only.',
      labels: [],
      author: 'dev-ada',
      baseRef: 'main',
      baseSha: DEPLOYED,
      headSha: 'f'.repeat(40),
      isFork: false,
      isDraft: false,
      files: [],
    };
    const outcome = await s.engine.review({
      pr,
      deployments: {
        production: { environment: 'production', url: 'https://app.example.com', provider: 'static', deploymentId: 'p', sha: DEPLOYED, source: 'test', readyAt: null },
        preview: { environment: 'preview', url: 'https://preview.example.com', provider: 'static', deploymentId: 'v', sha: 'f'.repeat(40), source: 'test', readyAt: null },
      },
    });
    expect(outcome.status, outcome.reason).toBe('succeeded');
    expect(s.requests.filter((q) => q.environment === 'production')).toEqual([]);
    expect(outcome.report!.scenarios.every((sc) => sc.notes.some((n) => n.startsWith('production reused from review pre_abc123')))).toBe(true);
  });

  it('[AUTHZ-008] never pull-request code: a deployment of another branch, a non-production URL, or another commit is not captured', async () => {
    const s = await setup();
    await enable(s.engine.store, true);
    expect(precaptureDecision({ state: 'success', ref: 'feature/checkout', defaultBranch: 'main', environmentUrl: 'https://preview.example.com', installationId: 42 }, true)).toBe(
      'not_default_branch',
    );
    expect(await precaptureProduction(s.deps, { ...s.deployment, ref: 'feature/checkout' })).toEqual({ status: 'skipped', reason: 'not_default_branch' });
    expect(await precaptureProduction(s.deps, { ...s.deployment, productionUrl: 'https://preview.example.com' })).toEqual({ status: 'skipped', reason: 'not_production' });
    // Production does not (yet) report the deployed commit: nothing is captured under it.
    expect(await precaptureProduction(s.deps, { ...s.deployment, commit: 'e'.repeat(40) })).toEqual({ status: 'skipped', reason: 'commit_mismatch' });
    expect(s.requests).toEqual([]);
    expect(precaptureDecision({ state: 'failure', ref: 'main', defaultBranch: 'main', environmentUrl: 'https://app.example.com', installationId: 42 }, true)).toBe('not_success');
  });

  it('[AUTHZ-008] the budget applies: when it cannot cover a capture, nothing runs', async () => {
    const s = await setup(configOf({ budgets: { perReviewUsd: 0.000001 } }));
    await enable(s.engine.store, true);
    await expect(precaptureProduction(s.deps, { ...s.deployment, config: configOf({ budgets: { perReviewUsd: 0.000001 } }) })).rejects.toMatchObject({ code: 'budget_exhausted' });
    expect(s.requests).toEqual([]);
  });
});
