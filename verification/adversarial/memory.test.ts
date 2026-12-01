import { describe, expect, it } from 'vitest';
import { encodePng } from '@yomorai/analysis-visual';
import { decide, ManualClock, SequentialIds, type BrowserProvider, type ExecutionRequest, type ExecutionResult } from '@yomorai/core';
import { acceptNoiseCandidate, matchMemory, proposeNoiseCandidates, rememberFinding, removeMemoryEntry, renewMemoryEntry } from '@yomorai/engine';
import { RepoConfig, type DomNode, type DomSnapshot, type Finding, type PullRequestInfo } from '@yomorai/schemas';
import { createLocalEngine } from '../../packages/adapters-node/src/local.ts';

/**
 * CLASS-014 (critical): repository memory is created, renewed or removed only by a maintainer, audited,
 * expiring and narrowly scoped; a match is reported as an environmental difference with the entry, never
 * hidden; a deterministic failure is never remembered; nothing is learned automatically.
 */

const AT = Date.parse('2026-11-30T10:00:00.000Z');
const DAY = 86_400_000;
const png = encodePng({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(160) });
const node = (id: number, parent: number | null, tag: string, extra: Partial<DomNode> = {}): DomNode => ({
  id,
  parent,
  depth: parent === null ? 0 : 1,
  tag,
  attrs: {},
  text: '',
  box: { x: 0, y: id * 40, width: 300, height: 30 },
  visible: true,
  interactive: false,
  role: null,
  name: null,
  styles: {},
  path: 'html>' + tag + ':' + id,
  ...extra,
});

/** Preview adds a promotional button (a structural change a model would judge), and, optionally, a page error. */
function browser(opts: { pageError: boolean }): BrowserProvider {
  return {
    name: 'scripted',
    async execute(req: ExecutionRequest): Promise<ExecutionResult> {
      const extra = req.environment === 'preview' ? [node(2, 0, 'button', { attrs: { class: 'promo-cta' }, interactive: true, role: 'button', name: 'Join the sale' })] : [];
      const dom: DomSnapshot = {
        url: req.baseUrl + '/',
        title: 'Shop',
        viewport: { width: 1440, height: 900 },
        document: { width: 1440, height: 900 },
        nodes: [node(0, null, 'body'), node(1, 0, 'p', { text: 'Autumn sale', attrs: { class: 'promo' } }), ...extra],
        truncated: false,
      };
      const runtime =
        opts.pageError && req.environment === 'preview'
          ? [{ type: 'page_error' as const, message: 'TypeError: cart is undefined', url: req.baseUrl + '/', stepIndex: 0, timestamp: '2026-11-30T10:00:00.000Z' }]
          : [];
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

const config = RepoConfig.parse({
  version: 1,
  environments: {
    production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
    preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'static', url: 'https://preview.example.com' }] },
  },
  routes: { framework: 'none', discover: [], include: [{ path: '/', critical: true }] },
  defaultViewports: ['desktop-1440'],
  cache: { productionTtlMinutes: 0 },
});

async function world(pageError = false) {
  const clock = new ManualClock(AT);
  const engine = await createLocalEngine({ repository: 'acme/shop', config, configVersion: 'test', browser: browser({ pageError }), clock, ids: new SequentialIds(), actor: 'local:test' });
  let head = 0;
  const review = async () => {
    head++;
    const headSha = head.toString(16).padStart(40, 'b');
    const pr: PullRequestInfo = {
      repository: 'acme/shop',
      number: 4,
      title: 'Checkout tweaks',
      body: 'Small fixes.',
      labels: [],
      author: 'dev-ada',
      baseRef: 'main',
      baseSha: 'a'.repeat(40),
      headSha,
      isFork: false,
      isDraft: false,
      files: [],
    };
    const outcome = await engine.review({
      pr,
      deployments: {
        production: { environment: 'production', url: 'https://app.example.com', provider: 'static', deploymentId: 'p', sha: 'a'.repeat(40), source: 'test', readyAt: null },
        preview: { environment: 'preview', url: 'https://preview.example.com', provider: 'static', deploymentId: 'v' + head, sha: headSha, source: 'test', readyAt: null },
      },
      only: { categories: ['dom', 'runtime'] },
    });
    expect(outcome.status, outcome.reason).toBe('succeeded');
    return outcome;
  };
  return { engine, clock, review };
}

const textChange = (findings: Finding[]) => findings.find((f) => f.observation.kind === 'added_control')!;
const ana = { login: 'ana', maintainer: true };

describe('repository memory (adversarial)', () => {
  it('[CLASS-014] nothing applies without a maintainer action; an accepted baseline then shows as masked_dynamic with entry, creator and expiry', async () => {
    const w = await world();
    const first = await w.review();
    const f = textChange(first.report!.findings);
    expect(f.classification).not.toBe('environmental_difference');
    // A second review: still not remembered, nothing was learned automatically.
    expect(textChange((await w.review()).report!.findings).classification).toBe(f.classification);
    expect(await w.engine.store.listMemoryEntries('acme/shop')).toEqual([]);

    const entry = await rememberFinding(w.engine.store, { repository: 'acme/shop', finding: f, kind: 'accepted_baseline', actor: ana, nowMs: w.clock.now(), id: 'mem-1' });
    expect(entry.expiresAt).toBe(new Date(w.clock.now() + 30 * DAY).toISOString());
    const after = textChange((await w.review()).report!.findings);
    expect(after).toMatchObject({ classification: 'environmental_difference', environmentalCause: 'masked_dynamic', memory: { id: 'mem-1', createdBy: 'ana', expiresAt: entry.expiresAt } });
    expect(after.gate.rules).toContain('memory_entry:mem-1');
    const audit = await w.engine.store.listAudit({ repository: 'acme/shop' });
    expect(audit.some((a) => a.action === 'memory_entry_created' && a.actor.id === 'ana' && a.outcome === 'success')).toBe(true);
  });

  it('[CLASS-014] a user without maintainer permission can neither create, renew nor remove an entry, and each refusal is audited', async () => {
    const w = await world();
    const f = textChange((await w.review()).report!.findings);
    const dan = { login: 'dev-dan', maintainer: false };
    await expect(rememberFinding(w.engine.store, { repository: 'acme/shop', finding: f, kind: 'noise_mask', actor: dan, nowMs: w.clock.now(), id: 'mem-x' })).rejects.toMatchObject({
      code: 'not_authorized',
    });
    await rememberFinding(w.engine.store, { repository: 'acme/shop', finding: f, kind: 'noise_mask', actor: ana, nowMs: w.clock.now(), id: 'mem-2' });
    await expect(renewMemoryEntry(w.engine.store, { repository: 'acme/shop', id: 'mem-2', actor: dan, nowMs: w.clock.now() })).rejects.toMatchObject({ code: 'not_authorized' });
    await expect(removeMemoryEntry(w.engine.store, { repository: 'acme/shop', id: 'mem-2', actor: dan, nowMs: w.clock.now() })).rejects.toMatchObject({ code: 'not_authorized' });
    const denied = (await w.engine.store.listAudit({ repository: 'acme/shop' })).filter((a) => a.action === 'memory_entry_refused');
    expect(denied).toHaveLength(3);
    expect(denied.every((a) => a.actor.id === 'dev-dan' && a.outcome === 'denied')).toBe(true);
    expect((await w.engine.store.getMemoryEntry('mem-2'))!.removedAt).toBeNull();
  });

  it('[CLASS-014] expiry is honoured: an entry 31 days old with the default expiry no longer applies; at most 180 days', async () => {
    const w = await world();
    const f = textChange((await w.review()).report!.findings);
    await rememberFinding(w.engine.store, { repository: 'acme/shop', finding: f, kind: 'accepted_baseline', actor: ana, nowMs: w.clock.now(), id: 'mem-3' });
    w.clock.advance(31 * DAY);
    const later = textChange((await w.review()).report!.findings);
    expect(later.classification).toBe(f.classification);
    expect(later.memory ?? null).toBeNull();
    await expect(rememberFinding(w.engine.store, { repository: 'acme/shop', finding: f, kind: 'accepted_baseline', actor: ana, nowMs: w.clock.now(), id: 'mem-4', days: 181 })).rejects.toMatchObject({
      code: 'invalid_input',
    });
  });

  it('[CLASS-014] a runtime error is never remembered: the action is refused with deterministic_failure_not_acceptable, and a planted entry is ignored', async () => {
    const w = await world(true);
    const findings = (await w.review()).report!.findings;
    const error = findings.find((f) => f.category === 'runtime' && f.observation.deterministicFailure)!;
    expect(error.classification).toBe('confirmed_regression');
    await expect(rememberFinding(w.engine.store, { repository: 'acme/shop', finding: error, kind: 'accepted_baseline', actor: ana, nowMs: w.clock.now(), id: 'mem-5' })).rejects.toMatchObject({
      code: 'deterministic_failure_not_acceptable',
    });
    expect((await w.engine.store.listAudit({ repository: 'acme/shop' })).some((a) => a.action === 'memory_entry_refused' && a.reason === 'deterministic_failure_not_acceptable')).toBe(true);
    // Even an entry written straight into storage for it changes nothing: the gate never applies memory to a failure.
    const forged = { ...(await rememberFinding(w.engine.store, { repository: 'acme/shop', finding: textChange(findings), kind: 'accepted_baseline', actor: ana, nowMs: w.clock.now(), id: 'mem-6' })) };
    expect(await matchMemory([forged], [error.observation])).toEqual(new Map());
    const d = decide({
      observation: error.observation,
      proposal: null,
      intent: null,
      evidenceIds: new Set(),
      baseline: 'matches_base',
      thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
      memory: { id: 'mem-forged', createdBy: 'x', expiresAt: '2099-01-01T00:00:00.000Z' },
    });
    expect(d.classification).toBe('confirmed_regression');
    expect(textChange((await w.review()).report!.findings).classification).toBe('environmental_difference');
    expect((await w.review()).report!.findings.find((f) => f.category === 'runtime' && f.observation.deterministicFailure)!.classification).toBe('confirmed_regression');
  });

  it('[CLASS-014] a region varying by itself in 5 of the last 6 reviews is only proposed; it applies once a maintainer accepts it', async () => {
    const w = await world();
    const f = textChange((await w.review()).report!.findings);
    const varying: Finding = { ...f, classification: 'environmental_difference', environmentalCause: 'self_variance', observation: { ...f.observation, environmentalCause: 'self_variance' } };
    const recent = Array.from({ length: 6 }, (_x, i) => ({ reviewId: 'r' + i, findings: i === 3 ? [] : [varying] }));
    const proposed = await proposeNoiseCandidates(w.engine.store, { repository: 'acme/shop', recent, nowMs: w.clock.now(), idFor: () => 'nc-1' });
    expect(proposed).toMatchObject([{ id: 'nc-1', seenIn: 5, outOf: 6, state: 'proposed', route: '/', viewport: 'desktop-1440' }]);
    // Proposed is not applied.
    expect(await w.engine.store.listMemoryEntries('acme/shop')).toEqual([]);
    expect(textChange((await w.review()).report!.findings).classification).toBe(f.classification);
    // Four of six is not enough.
    expect(
      await proposeNoiseCandidates(w.engine.store, { repository: 'acme/other', recent: recent.map((r, i) => (i < 2 ? { ...r, findings: [] } : r)), nowMs: w.clock.now(), idFor: () => 'nc-2' }),
    ).toEqual([]);
    await acceptNoiseCandidate(w.engine.store, { repository: 'acme/shop', candidateId: 'nc-1', actor: ana, nowMs: w.clock.now(), id: 'mem-7' });
    expect((await w.engine.store.listNoiseCandidates('acme/shop'))[0]!.state).toBe('accepted');
    expect(textChange((await w.review()).report!.findings)).toMatchObject({ classification: 'environmental_difference', memory: { id: 'mem-7', createdBy: 'ana' } });
  });

  it('[CLASS-014] an entry applies only to its route, viewport and fingerprint', async () => {
    const w = await world();
    const f = textChange((await w.review()).report!.findings);
    const entry = await rememberFinding(w.engine.store, { repository: 'acme/shop', finding: f, kind: 'accepted_baseline', actor: ana, nowMs: w.clock.now(), id: 'mem-8' });
    expect((await matchMemory([entry], [f.observation])).get(f.observation.id)?.id).toBe('mem-8');
    expect((await matchMemory([entry], [{ ...f.observation, route: '/products' }])).size).toBe(0);
    expect((await matchMemory([entry], [{ ...f.observation, viewport: 'mobile-390' }])).size).toBe(0);
    expect((await matchMemory([entry], [{ ...f.observation, kind: 'removed_control' }])).size).toBe(0);
    expect((await matchMemory([entry], [{ ...f.observation, selector: 'p.other' }])).size).toBe(0);
  });
});
