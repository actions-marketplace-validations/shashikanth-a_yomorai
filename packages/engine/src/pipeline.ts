import { describeVisual, inferIntent, proposeClassifications, type CallHooks, type ModelIoRecord, type TaskContext, type VisualItem } from '@yomorai/ai';
import { compareAxe, compareAxTree, compareDom, compareFocusOrder, matchNodes } from '@yomorai/analysis-dom';
import { comparePerformance } from '@yomorai/analysis-perf';
import { compareRuntime, compareSteps } from '@yomorai/analysis-runtime';
import { collectMasks, compareVisual, compareVisualWith, type CompareVisualInput } from '@yomorai/analysis-visual';
import { persistExecution } from '@yomorai/browser';
import {
  buildFinding, conclude, costOf, decide, DEFAULT_PRICES, runStage, scopesFor, skipStage, usageEvents, validVisualDescriptions, type StageHost,
  type UsageLine,
} from '@yomorai/core';
import { discoverDeployment } from '@yomorai/deployments';
import { analyzePullRequest, matchRoutePath, routesFromSitemap } from '@yomorai/intent';
import { applyGuardedStep, countsAsPartial, deriveFromPage, equivalence, limitDerived, planScenarios, profileFor, runnableIn, viewportProfiles, type KnownRoute } from '@yomorai/scenarios';
import {
  AxeResult, AxTree, DomSnapshot, FocusOrder, RuntimeEvents, StepOutcomes, YomoraiError, type ClassificationProposal, type Deployment,
  type Environment, type EvidenceGap, type EvidenceKind, type Finding, type IntentRecord, type Observation, type PerfComparison,
  type PerfMeasurement, type ReviewReport, type Scenario, type StageName, type VisualDescription, type Category,
} from '@yomorai/schemas';
import { createRedactor, sha256Hex, utf8 } from '@yomorai/security';
import { expiryFor, readVerified } from '@yomorai/storage';
import { noopTracer, stableSpanId, type Span } from '@yomorai/telemetry';
import { ALL_CATEGORIES, DEFAULT_EXECUTION_POOL, type EngineDeps, type ReviewInput, type RunRef, type ScenarioRuns } from './context.ts';
import { chooseDerived, derivationPlan } from './derive.ts';
import { derivedIds, Semaphore } from './pool.ts';
import { aggregateObservations } from './aggregate.ts';
import { cropPng } from './crop.ts';
import { attemptMeasurement, performanceStatus, type PerfStageSummary } from './perf.ts';

/**
 * The review pipeline (design D2): twelve durable stages. Each stage returns a
 * small JSON value that is stored, so a restarted orchestrator resumes at the
 * first unfinished stage (LIFE-008). Bulky data lives in the evidence store.
 *
 * Deterministic work comes first. A model is used in three places only, and
 * what it returns is checked by the classification gate before it counts.
 */

export interface ReviewOutcome {
  /** `paused`: the run stopped where `RunOptions` asked it to; the review itself goes on in a later call. */
  status: 'succeeded' | 'stopped' | 'failed' | 'paused';
  reason?: string;
  report: ReviewReport | null;
  /** With `until: 'plan_scenarios'`: the planned scenarios. */
  planned?: Scenario[];
  /** With `batch`: what each visit of the batch found (SCEN-007), by visit id. */
  derived?: Record<string, Scenario[]>;
}

/**
 * How much of a review one call runs (LIFE-013). Without options the whole review runs. The Workflow runs
 * one stage per step (`until`), and the browser work as batch steps (`batch`) before the browser stages.
 */
export interface RunOptions {
  until?: StageName;
  batch?: { scenarios: Scenario[]; generation: string };
}

interface DeploymentsResult {
  production: Deployment;
  preview: Deployment;
  baseline: ReviewReport['baseline'];
}

const dec = new TextDecoder();
const MAX_VISUAL_ITEMS = 8;
const EXECUTION_BUDGET_SECONDS = 90;

export async function runReview(deps: EngineDeps, input: ReviewInput, opts: RunOptions = {}): Promise<ReviewOutcome> {
  const { config, reviewId, target } = input;
  const redactor = createRedactor(deps.secretValues);
  const prices = config.budgets.prices ?? DEFAULT_PRICES;
  const tracer = deps.tracer ?? noopTracer;
  const root = tracer.startTrace({
    traceId: input.traceId,
    rootSpanId: await stableSpanId(input.traceId, 'root'),
    name: 'review ' + target.repository + '#' + target.prNumber,
    sessionId: target.repository + '#' + target.prNumber,
    tags: ['yomorai'],
    metadata: { reviewId, headSha: target.headSha, repository: target.repository },
    input: { repository: target.repository, prNumber: target.prNumber, headSha: target.headSha, baseSha: target.baseSha },
  });
  const log = deps.logger.child({ traceId: input.traceId, reviewId });
  const host: StageHost = {
    coordinator: deps.coordinator,
    results: deps.store,
    clock: deps.clock,
    sleep: deps.sleep,
    logger: log,
    metrics: deps.metrics,
    trace: root,
    deadlineMs: deps.clock.now() + config.budgets.limits.maxDurationMinutes * 60_000,
  };
  const wants = (c: Category) => !input.only?.categories || input.only.categories.includes(c);
  /** BUDGET-001: usage is recorded as it happens, so a restarted review keeps what it already spent. */
  const addUsage = async (lines: UsageLine[]) => {
    const events = usageEvents({ reviewId, lines, prices, clock: deps.clock, ids: deps.ids });
    if (events.length) await deps.store.appendUsage(events, target.repository);
  };

  /* --------------------------------------------------------------- budget */

  const scopes = () => scopesFor({ reviewId, repository: target.repository, installationId: deps.installationId, nowMs: deps.clock.now(), budgets: config.budgets });
  /**
   * BUDGET-002/003: reserve the estimated maximum, run, settle with what was used.
   * LIFE-014: an operation is keyed by stable identifiers (review, stage, scenario, environment, pass,
   * batch), never by a counter, so a retried stage reserves and settles each operation under the key its
   * first attempt used: a reservation the first attempt left open is settled by the retry, not held twice.
   */
  async function metered<T>(name: string, estimateUsd: number, run: () => Promise<{ value: T; lines: UsageLine[] }>): Promise<T> {
    const opId = reviewId + ':' + name;
    const reserved = await deps.ledger.reserve({ opId, reviewId, amountUsd: estimateUsd, scopes: scopes() });
    if (!reserved.ok) {
      throw new YomoraiError('budget_exhausted', 'The ' + reserved.scope.split(':')[0] + ' budget cannot cover ' + name + ' (needs up to $' + reserved.requestedUsd.toFixed(4) + ', $' + reserved.remainingUsd.toFixed(4) + ' left).');
    }
    try {
      const { value, lines } = await run();
      await addUsage(lines);
      await deps.ledger.settle(opId, lines.reduce((sum, l) => sum + costOf(prices, l.meter, l.subject, l.quantity), 0));
      return value;
    } catch (error) {
      await deps.ledger.settle(opId, 0);
      throw error;
    }
  }
  /** Hooks for one model operation (`intent`, `classify:b2`, ...); each try of the call (MODEL-003) is reserved on its own. */
  const modelHooks = (name: string): CallHooks => {
    let tries = 0;
    return {
      reserve: async (e) => {
        const opId = reviewId + ':model:' + name + ':' + ++tries;
        const amountUsd = costOf(prices, 'model_input_tokens', e.model, e.inputTokens) + costOf(prices, 'model_output_tokens', e.model, e.outputTokens);
        const r = await deps.ledger.reserve({ opId, reviewId, amountUsd, scopes: scopes() });
        if (!r.ok) throw new YomoraiError('budget_exhausted', 'The ' + r.scope.split(':')[0] + ' budget cannot cover a model call.');
        return opId;
      },
      settle: async (opId, u) => {
        if (!opId) return;
        await addUsage([{ meter: 'model_input_tokens', subject: u.model, quantity: u.inputTokens }, { meter: 'model_output_tokens', subject: u.model, quantity: u.outputTokens }]);
        await deps.ledger.settle(opId, costOf(prices, 'model_input_tokens', u.model, u.inputTokens) + costOf(prices, 'model_output_tokens', u.model, u.outputTokens));
      },
    };
  };
  const taskContext = (provider: NonNullable<EngineDeps['models']['reasoning']>, role: 'visual' | 'reasoning', name: string, span?: Span): TaskContext => ({
    provider,
    redactor,
    maxRetries: config.models.maxRetries,
    retention: config.models.retention,
    maxOutputTokens: config.models[role]?.maxOutputTokens ?? 2000,
    hooks: modelHooks(name),
    span,
  });

  /* ------------------------------------------------------------- evidence */

  const expiresAt = (kind: EvidenceKind) => expiryFor(kind, config.retention, deps.clock.now());
  const evidenceIds = async () => new Set((await deps.store.listEvidence(reviewId)).map((e) => e.id));
  const bytesOf = async (evidenceId: string | undefined): Promise<Uint8Array | null> => {
    if (!evidenceId) return null;
    const item = await deps.store.getEvidence(evidenceId);
    // STORE-002: evidence is read back through its hash; a mismatch is an integrity failure, not data.
    return item ? readVerified(deps.blobs, item.sha256) : null;
  };
  const jsonOf = async <T>(evidenceId: string | undefined, parse: (v: unknown) => T): Promise<T | null> => {
    const b = await bytesOf(evidenceId);
    return b ? parse(JSON.parse(dec.decode(b))) : null;
  };
  async function storeJson(kind: EvidenceKind, value: unknown, meta: { environment: Environment; route: string; viewport: string; scenarioId: string; checkpoint: string; deployment: Deployment; contentType?: string; bytes?: Uint8Array; ids?: { next(prefix: string): string } }): Promise<string> {
    const data = meta.bytes ?? utf8(JSON.stringify(redactor.redactValue(value)));
    const sha256 = await sha256Hex(data);
    const id = (meta.ids ?? deps.ids).next('ev');
    await deps.blobs.put(sha256, data, meta.contentType ?? 'application/json');
    await deps.store.putEvidence({
      id,
      reviewId,
      kind,
      sha256,
      bytes: data.byteLength,
      contentType: meta.contentType ?? 'application/json',
      metadata: {
        repository: target.repository,
        prNumber: target.prNumber,
        commitSha: meta.deployment.sha ?? target.headSha,
        deploymentId: meta.deployment.deploymentId,
        environment: meta.environment,
        route: meta.route,
        viewport: meta.viewport,
        browserProvider: 'engine',
        browserVersion: 'n/a',
        timestamp: new Date(deps.clock.now()).toISOString(),
        scenarioId: meta.scenarioId,
        executionId: 'engine',
        checkpoint: meta.checkpoint,
        pass: 1,
        attempt: 1,
      },
      expiresAt: expiresAt(kind),
    });
    await addUsage([{ meter: 'storage_bytes', subject: 'evidence', quantity: data.byteLength }]);
    return id;
  }
  const saveModelIo = async (io: ModelIoRecord[], d: DeploymentsResult) => {
    if (config.models.retention === 'none') return;
    for (const record of io) await storeJson('model_io', record, { environment: 'preview', route: '/', viewport: 'none', scenarioId: 'model', checkpoint: record.task.replace(/[^a-z]+/gi, '-'), deployment: d.preview });
  };

  /* ------------------------------------------------------------ execution */

  const profiles = viewportProfiles(config);
  let affectedPaths: string[] = [];
  const intentPaths = () => affectedPaths;

  /** One browser execution as later stages see it. `dom` stays in memory; the stored record keeps its evidence id. */
  interface ExecOut {
    ref: RunRef;
    gaps: EvidenceGap[];
    domEvidence: string | null;
    dom?: DomSnapshot | null;
  }

  async function execute(scenario: Scenario, environment: Environment, d: DeploymentsResult, opts: { pass: number; attempt: number; stopBefore: number | null; guardPreview: boolean; key: string; seed: string; signal: AbortSignal; span?: Span }): Promise<ExecOut> {
    const deployment = d[environment];
    const env = config.environments[environment];
    // Identifiers derive from the execution's own key, so concurrent executions get the same identifiers
    // whatever order they finish in, and the report does not depend on scheduling.
    const ids = derivedIds(opts.seed);
    const executionId = 'ex_' + ids.token;
    const profileId = profileFor(scenario, environment, config);
    const auth = profileId && deps.auth ? await deps.auth.stateFor({ reviewId, repository: target.repository, environment, profileId, baseUrl: deployment.url, executionId }) : null;
    const span = opts.span?.child('browser: ' + scenario.name + ' (' + environment + ')', { type: 'tool', input: { scenario: scenario.id, viewport: scenario.viewport, environment, pass: opts.pass } });
    const estimate = costOf(prices, 'browser_seconds', deps.browser.name, EXECUTION_BUDGET_SECONDS);
    try {
      const result = await metered('browser:' + opts.key, estimate, async () => {
        const r = await deps.browser.execute({
          executionId,
          environment,
          baseUrl: deployment.url,
          scenario,
          viewport: profiles[scenario.viewport]!,
          viewportName: scenario.viewport,
          allowedOrigins: env.origins,
          safeRequests: env.safeRequests,
          analysis: config.analysis,
          stopBefore: opts.stopBefore,
          auth,
          ...(opts.guardPreview ? { guardPreview: { productionOrigin: new URL(d.production.url).origin, safeRequests: config.environments.production.safeRequests } } : {}),
          ...(environment === 'preview' && scenario.productionStopBefore !== null ? { checkpointBefore: [scenario.productionStopBefore] } : {}),
          // BROWSER-013: the second production pass captures only what self-variance compares.
          audits: { axe: wants('accessibility') && opts.pass === 1, focusOrder: wants('accessibility') && opts.pass === 1 },
          ...(opts.pass === 2 ? { capture: 'variance' as const } : {}),
          signal: opts.signal,
          span,
        });
        return { value: r, lines: [{ meter: 'browser_seconds' as const, subject: r.browserProvider, quantity: r.browserSeconds }] };
      });
      const persisted = await persistExecution({
        result,
        provenance: { reviewId, repository: target.repository, prNumber: target.prNumber, commitSha: deployment.sha ?? (environment === 'preview' ? target.headSha : target.baseSha), deploymentId: deployment.deploymentId, route: scenario.route, viewport: scenario.viewport, pass: opts.pass, attempt: opts.attempt },
        blobs: deps.blobs,
        store: deps.store,
        ids,
        redactor,
        expiresAt,
      });
      await addUsage([{ meter: 'storage_bytes', subject: 'evidence', quantity: persisted.bytes }]);
      for (const b of result.blocked) {
        await deps.store.appendAudit({
          actor: { type: 'system', id: 'browser' },
          action: b.blockedBy === 'navigation_allowlist' ? 'navigation_blocked' : 'production_request_blocked',
          target: { repository: target.repository, prNumber: target.prNumber, sha: target.headSha, reviewId, executionId, subject: (b.method ?? '') + ' ' + redactor.redact(b.url).slice(0, 200) },
          outcome: 'denied',
          reason: b.blockedBy ?? 'blocked',
        });
      }
      span?.end({ output: { completed: result.steps.completed, checkpoints: result.checkpoints.map((c) => c.name), blocked: result.blocked.length, runtimeEvents: result.runtime.length } });
      const nav = result.steps.steps.find((s) => s.action === 'navigate');
      const last = result.checkpoints.at(-1);
      return {
        ref: {
          executionId,
          index: persisted.index,
          checkpoints: result.checkpoints.map((c) => c.name),
          firstGuardedStep: result.firstGuardedStep,
          browserVersion: result.browserVersion,
          authenticated: auth !== null,
          completed: result.steps.completed,
          stoppedBefore: result.steps.stoppedBefore,
          authChallenge: result.authChallenge,
          navigationFailed: Boolean(nav && nav.outcome !== 'succeeded'),
        },
        gaps: persisted.gaps,
        domEvidence: last ? persisted.index[last.name + ':dom_snapshot'] ?? null : null,
        dom: last?.dom ?? null,
      };
    } catch (error) {
      span?.end({ level: 'ERROR', statusMessage: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  /*
   * BROWSER-009: one bounded, dependency-driven pool for the review's executions. A scenario's production
   * passes start as soon as its own preview has finished (SCEN-008) while previews of other scenarios fill
   * the free slots; pass 2 follows pass 1 (CLASS-010); each scenario is compared as soon as its executions
   * have landed (VISUAL-006). Every finished execution and comparison is recorded as a part of its stage,
   * so a restarted review repeats only unfinished work (LIFE-008). Results are assembled in plan order,
   * never in completion order, and identifiers derive from stable keys, so the report does not depend on
   * how the pool happened to schedule the work.
   */
  const pool = new Semaphore(config.budgets.limits.maxConcurrentExecutions ?? deps.concurrency?.executions ?? DEFAULT_EXECUTION_POOL);
  const halted = new AbortController();
  let haltReason: string | null = null;
  /** Aborted when a stage fails, so that nothing it started keeps running behind the failure. */
  let wave = new AbortController();
  const executions = new Map<string, Promise<ExecOut>>();
  const failedKeys = new Set<string>();
  const launches = new Map<string, number>();
  /** Fixed by the first stage of this invocation that launches anything; part of every derived identifier. */
  let generation: string | null = null;
  const seedOf = (key: string) => {
    const n = launches.get(key) ?? 0;
    launches.set(key, n + 1);
    return reviewId + '|' + key + '|' + generation + '|' + n;
  };
  const halt = async (reason: string, cancel: boolean) => {
    if (haltReason) return;
    haltReason = reason;
    halted.abort();
    // BUDGET-004: the review is cancelled with the reason, and executions in flight are stopped; their contexts close as they end.
    if (cancel) await deps.coordinator.cancel({ reviewId, reason, actor: { type: 'system', id: 'orchestrator' } });
  };
  const haltError = () => new YomoraiError('cancelled', 'The review stopped: ' + (haltReason ?? 'cancelled') + '.', { details: { reason: haltReason } });
  const deadlineTimer = host.deadlineMs === undefined ? null : setTimeout(() => void halt('duration_limit', true).catch(() => {}), Math.max(0, host.deadlineMs - deps.clock.now()));
  (deadlineTimer as { unref?: () => void } | null)?.unref?.();

  /** Before every execution: nothing starts after a stop, a supersession or the duration limit. */
  async function admit(): Promise<void> {
    if (halted.signal.aborted) throw haltError();
    if (host.deadlineMs !== undefined && deps.clock.now() > host.deadlineMs) {
      await halt('duration_limit', true);
      throw haltError();
    }
    const cp = await deps.coordinator.checkpoint(reviewId);
    if (cp.action !== 'continue') {
      await halt(cp.reason, false);
      throw haltError();
    }
  }

  const execKey = (scenario: Scenario, environment: Environment, pass: number) => scenario.id + ':' + environment + ':' + pass;
  function launch(stage: 'execute_preview' | 'execute_production', key: string, ctx: { attempt: number }, run: (seed: string, signal: AbortSignal) => Promise<ExecOut>): Promise<ExecOut> {
    const known = executions.get(key);
    if (known) return known;
    generation ??= stage + ':' + ctx.attempt;
    const signal = AbortSignal.any([halted.signal, wave.signal]);
    const promise = (async () => {
      const stored = await deps.store.getPart?.(reviewId, stage, key);
      if (stored) return stored.value as ExecOut;
      const out = await pool.run(async () => {
        await admit();
        return run(seedOf(key), signal);
      });
      const { dom: _inMemory, ...record } = out;
      await deps.store.putPart?.(reviewId, stage, key, record);
      return out;
    })();
    executions.set(key, promise);
    promise.catch(() => failedKeys.add(key));
    return promise;
  }
  /** A retried stage starts again what failed in an earlier attempt. */
  const forgetFailures = () => {
    for (const key of failedKeys) executions.delete(key);
    failedKeys.clear();
  };
  /** Awaits `work`; on a failure, stops everything else this attempt started before rethrowing. */
  async function together<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      wave.abort();
      await Promise.allSettled([...executions.values(), ...comparisons.values(), ...productions.values()]);
      wave = new AbortController();
      throw error;
    }
  }

  /** A scenario after its production passes (stage 5's result for it), with production's capture gaps. */
  const productions = new Map<string, Promise<{ run: ScenarioRuns; gaps: EvidenceGap[] }>>();
  function produce(run: ScenarioRuns, d: DeploymentsResult, ctx: { attempt: number; span?: Span }): Promise<{ run: ScenarioRuns; gaps: EvidenceGap[] }> {
    const known = productions.get(run.scenario.id);
    if (known) return known;
    const promise = (async () => {
      if (!run.preview) return { run, gaps: [] };
      const can = runnableIn(run.scenario, 'production', config, { isFork: input.isFork });
      if (!can.run) return { run: { ...run, scenario: { ...run.scenario, status: can.status, notes: [...run.scenario.notes, can.reason] }, skipped: { ...run.skipped, production: { status: can.status, reason: can.reason } } }, gaps: [] };
      const stopBefore = run.scenario.productionStopBefore;
      const pass = (n: number) => {
        const key = execKey(run.scenario, 'production', n);
        return launch('execute_production', key, ctx, (seed, signal) => execute(run.scenario, 'production', d, { pass: n, attempt: ctx.attempt, stopBefore, guardPreview: false, key, seed, signal, span: ctx.span }));
      };
      const first = await pass(1);
      let second: RunRef | null = null;
      if (wants('visual') && !first.ref.navigationFailed) second = (await pass(2)).ref;
      const same = equivalence(
        { scenarioId: run.scenario.id, viewport: run.scenario.viewport, browserVersion: first.ref.browserVersion, authenticated: first.ref.authenticated },
        { scenarioId: run.scenario.id, viewport: run.scenario.viewport, browserVersion: run.preview.browserVersion, authenticated: run.preview.authenticated },
      );
      // SCEN-002: a route that only exists in preview, or runs that are not equivalent, are not compared.
      const status: Scenario['status'] = first.ref.navigationFailed || !same.comparable ? 'preview_only' : run.scenario.status === 'planned' ? 'compared' : run.scenario.status;
      const notes = !same.comparable ? [...run.scenario.notes, 'not compared: ' + same.reason] : first.ref.navigationFailed ? [...run.scenario.notes, 'not compared: the route could not be opened in production'] : run.scenario.notes;
      return { run: { ...run, scenario: { ...run.scenario, status, notes }, production: status === 'preview_only' ? null : first.ref, productionSecond: status === 'preview_only' ? null : second }, gaps: first.gaps };
    })();
    productions.set(run.scenario.id, promise);
    promise.catch(() => productions.delete(run.scenario.id));
    return promise;
  }

  /** One scenario's deterministic comparison (stage 6's result for it). */
  interface ScenarioComparison {
    observations: Observation[];
    gaps: EvidenceGap[];
    ignored: { key: string; message: string; rule: string; count: number }[];
    masked: ReviewReport['maskedRegions'];
    diffMasks: Record<string, string>;
  }
  const comparisons = new Map<string, Promise<ScenarioComparison>>();
  function compared(run: ScenarioRuns, d: DeploymentsResult): Promise<ScenarioComparison> {
    const known = comparisons.get(run.scenario.id);
    if (known) return known;
    const promise = (async () => {
      const key = 'scenario:' + run.scenario.id;
      const stored = await deps.store.getPart?.(reviewId, 'compare', key);
      if (stored) return stored.value as ScenarioComparison;
      generation ??= 'compare';
      const value = await compareScenario(run, d, derivedIds(seedOf(key)));
      await deps.store.putPart?.(reviewId, 'compare', key, value);
      return value;
    })();
    comparisons.set(run.scenario.id, promise);
    promise.catch(() => comparisons.delete(run.scenario.id));
    return promise;
  }

  async function compareScenario(run: ScenarioRuns, d: DeploymentsResult, ids: { next(prefix: string): string }): Promise<ScenarioComparison> {
    const observations: Observation[] = [];
    const gaps: EvidenceGap[] = [];
    const ignored = new Map<string, { key: string; message: string; rule: string; count: number }>();
    const masked: ReviewReport['maskedRegions'] = [];
    const diffMasks: Record<string, string> = {};
    const { scenario, preview, production, productionSecond } = run;
    if (!preview) return { observations, gaps, ignored: [], masked, diffMasks };
    const prefix = 'obs-' + scenario.id;
    const final = (ref: RunRef | null) => ref?.checkpoints.at(-1) ?? 'final';
    const refs = (cp: string, kinds: EvidenceKind[]) => ({
      productionEvidence: kinds.map((k) => production?.index[cp + ':' + k]).filter((x): x is string => Boolean(x)),
      previewEvidence: kinds.map((k) => preview.index[cp + ':' + k]).filter((x): x is string => Boolean(x)),
    });
    const addGaps = (list: { kind: EvidenceKind; environment: Environment; reason: string }[], checkpoint: string) => {
      // A scenario that did not run in production has no production evidence by design, not by failure.
      for (const g of list) if (production || g.environment === 'preview') gaps.push({ ...g, scenarioId: scenario.id, checkpoint });
    };

    // Checkpoints both environments captured are compared; the rest is preview-only.
    const common = production ? preview.checkpoints.filter((c) => production.checkpoints.includes(c)) : [];
    for (const cp of common) {
      const context = { route: scenario.route, viewport: scenario.viewport, scenarioId: scenario.id, checkpoint: cp };
      const id = (kind: string) => prefix + '-' + cp + '-' + kind;
      const [prodDom, prevDom] = [await jsonOf(production!.index[cp + ':dom_snapshot'], (v) => DomSnapshot.parse(v)), await jsonOf(preview.index[cp + ':dom_snapshot'], (v) => DomSnapshot.parse(v))];

      if (wants('visual')) {
        const second = productionSecond?.checkpoints.includes(cp) ? productionSecond : null;
        const visualInput: CompareVisualInput = {
          production: { png: await bytesOf(production!.index[cp + ':screenshot']), dom: prodDom },
          productionSecondPass: second ? { png: await bytesOf(second.index[cp + ':screenshot']), dom: await jsonOf(second.index[cp + ':dom_snapshot'], (x) => DomSnapshot.parse(x)) } : null,
          preview: { png: await bytesOf(preview.index[cp + ':screenshot']), dom: prevDom },
          config: config.analysis.visual,
          context,
          evidence: refs(cp, ['screenshot', 'dom_snapshot']),
          idPrefix: id('visual'),
        };
        // VISUAL-006: where the host asks for it (the Worker), the pixels are compared inside the browser.
        const v = deps.comparePixelsInBrowser && deps.browser.diffImages ? await compareVisualWith(visualInput, (r) => deps.browser.diffImages!(r)) : compareVisual(visualInput);
        addGaps(v.gaps, cp);
        for (const m of v.masked) masked.push({ route: scenario.route, viewport: scenario.viewport, selector: m.selector, reason: m.reason });
        // VISUAL-006: the difference mask is encoded only when it is stored.
        if (v.observations.length && v.diffMask) {
          const maskId = await storeJson('diff_mask', null, { environment: 'preview', route: scenario.route, viewport: scenario.viewport, scenarioId: scenario.id, checkpoint: cp, deployment: d.preview, contentType: 'image/png', bytes: v.diffMask(), ids });
          diffMasks[scenario.id + ':' + cp] = maskId;
          for (const o of v.observations) o.previewEvidence = [...o.previewEvidence, maskId];
        }
        observations.push(...v.observations);
      }
      // VISUAL-002 applies to structure as well: a change inside a masked or dynamic region is not a finding about the PR.
      const maskBoxes = [prodDom, prevDom].flatMap((dom) => (dom ? collectMasks(dom, config.analysis.visual).masked.map((m) => m.box) : []));
      const dynamic = (list: Observation[]) => list.map((o) => (o.region && !o.environmentalCause && maskBoxes.some((m) => inside(o.region!, m)) ? { ...o, environmentalCause: 'masked_dynamic' as const, severityHint: 'info' as const, deterministicFailure: false } : o));
      if (wants('dom')) {
        const r = compareDom({ production: prodDom, preview: prevDom, context, evidence: refs(cp, ['dom_snapshot']), idPrefix: id('dom') });
        addGaps(r.gaps, cp);
        observations.push(...dynamic(r.observations));
      }
      if (wants('accessibility')) {
        const pairs = prodDom && prevDom ? matchNodes(prodDom, prevDom).pairs : undefined;
        const ax = compareAxTree({ production: await jsonOf(production!.index[cp + ':ax_tree'], (v) => AxTree.parse(v)), preview: await jsonOf(preview.index[cp + ':ax_tree'], (v) => AxTree.parse(v)), ...(pairs ? { domPairs: pairs } : {}), context, evidence: refs(cp, ['ax_tree']), idPrefix: id('ax') });
        const axe = compareAxe({ production: await jsonOf(production!.index[cp + ':axe'], (v) => AxeResult.parse(v)), preview: await jsonOf(preview.index[cp + ':axe'], (v) => AxeResult.parse(v)), context, evidence: refs(cp, ['axe']), idPrefix: id('axe') });
        addGaps([...ax.gaps, ...axe.gaps], cp);
        observations.push(...dynamic(ax.observations), ...axe.observations.filter((o) => o.kind !== 'axe_violation_resolved'));
        if (production!.index[cp + ':focus_order'] && preview.index[cp + ':focus_order']) {
          const f = compareFocusOrder({ production: await jsonOf(production!.index[cp + ':focus_order'], (v) => FocusOrder.parse(v)), preview: await jsonOf(preview.index[cp + ':focus_order'], (v) => FocusOrder.parse(v)), context, evidence: refs(cp, ['focus_order']), idPrefix: id('focus') });
          observations.push(...f.observations);
        }
      }
    }

    const cpP = final(preview);
    const context = { route: scenario.route, viewport: scenario.viewport, scenarioId: scenario.id, checkpoint: cpP };
    const exec = (ref: RunRef | null, kind: EvidenceKind) => (ref ? ref.index[final(ref) + ':' + kind] : undefined);
    const execRefs = (kind: EvidenceKind) => ({ productionEvidence: [exec(production, kind)].filter((x): x is string => Boolean(x)), previewEvidence: [exec(preview, kind)].filter((x): x is string => Boolean(x)) });
    const previewEvents = await jsonOf(exec(preview, 'runtime_events'), (v) => RuntimeEvents.parse(v).events);
    if (wants('runtime') && production) {
      const r = compareRuntime({
        production: await jsonOf(exec(production, 'runtime_events'), (v) => RuntimeEvents.parse(v).events),
        preview: previewEvents,
        ignore: config.analysis.runtime.ignore,
        productionStoppedBefore: production.stoppedBefore,
        context,
        evidence: execRefs('runtime_events'),
        idPrefix: prefix + '-runtime',
      });
      addGaps(r.gaps, cpP);
      observations.push(...r.observations.filter((o) => !o.kind.startsWith('resolved_')));
      for (const g of r.ignored) {
        const key = g.rule + '|' + g.message;
        ignored.set(key, { key, message: g.message, rule: g.rule, count: (ignored.get(key)?.count ?? 0) + g.count });
      }
    }
    if (wants('functional') && production) {
      const r = compareSteps({
        production: await jsonOf(exec(production, 'step_outcomes'), (v) => StepOutcomes.parse(v)),
        preview: await jsonOf(exec(preview, 'step_outcomes'), (v) => StepOutcomes.parse(v)),
        scenario,
        previewRuntime: previewEvents,
        context,
        evidence: execRefs('step_outcomes'),
        idPrefix: prefix + '-steps',
      });
      addGaps(r.gaps, cpP);
      observations.push(...r.observations.filter((o) => o.kind !== 'resolved_interaction'));
    }
    // When an interaction itself failed, what differs afterwards (controls that never appeared,
    // focus stops that are gone) is a consequence of that failure, not a set of separate findings.
    const failure = observations.find((o) => o.category === 'functional' && o.deterministicFailure && !o.previewOnly);
    if (failure) {
      for (let i = 0; i < observations.length; i++) {
        const o = observations[i]!;
        if (o.category === 'functional' || o.category === 'runtime' || o.environmentalCause) continue;
        observations[i] = { ...o, severityHint: 'info', deterministicFailure: false, summary: 'After the failed interaction: ' + o.summary, facts: { ...o.facts, consequenceOf: failure.kind } };
      }
    }
    return { observations, gaps, ignored: [...ignored.values()], masked, diffMasks };
  }

  /**
   * The preview of one scenario, then (without waiting for them) its production passes and comparison.
   * A visit that is the first of its route and viewport derives further scenarios from its page (SCEN-007),
   * at most `maxDerivedPerRoute` of them (SCEN-010), and reports them through `onFound`.
   */
  function previewAndFollow(scenario: Scenario, d: DeploymentsResult, ctx: { attempt: number; span?: Span }, planned: Scenario[], onFound: (visit: Scenario, kept: Scenario[], omitted: Scenario[]) => void, follow: Promise<unknown>[]): Promise<ScenarioRuns> {
    const can = runnableIn(scenario, 'preview', config, { isFork: input.isFork });
    if (!can.run) return Promise.resolve({ scenario: { ...scenario, status: can.status, notes: [...scenario.notes, can.reason] }, preview: null, production: null, productionSecond: null, skipped: { preview: { status: can.status, reason: can.reason } } });
    const key = execKey(scenario, 'preview', 1);
    return launch('execute_preview', key, ctx, (seed, signal) => execute(scenario, 'preview', d, { pass: 1, attempt: ctx.attempt, stopBefore: null, guardPreview: true, key, seed, signal, span: ctx.span })).then(async (out) => {
      const run: ScenarioRuns = { scenario: applyGuardedStep(scenario, out.ref.firstGuardedStep), preview: out.ref, production: null, productionSecond: null, skipped: {} };
      // Production and comparison of this scenario proceed now; stages 5 and 6 collect their results.
      const after = produce(run, d, ctx).then((p) => compared(p.run, d));
      after.catch(() => {});
      follow.push(after);
      const { visits } = derivationPlan(planned, config.budgets.limits);
      if (wants('functional') && scenario.steps.length === 1 && visits.get(scenario.route + '|' + scenario.viewport) === scenario.id) {
        const dom = out.dom ?? (await jsonOf(out.domEvidence ?? undefined, (v) => DomSnapshot.parse(v)));
        if (dom) {
          const plannedIds = new Set(planned.map((s) => s.id));
          const derived = deriveFromPage({ base: scenario, dom, config, affectedPaths: intentPaths() }).filter((x) => !plannedIds.has(x.id));
          const limited = limitDerived(derived, config.budgets.limits.maxDerivedPerRoute);
          onFound(scenario, limited.kept, limited.omitted);
        }
      }
      return run;
    });
  }

  /* =============================================================== stages */

  try {
    // MODEL-007: intent inference needs only the pull request and the known routes, so it starts beside
    // deployment discovery. With sitemap discovery the known routes come from the preview, so it waits.
    type IntentCall = { ok: true; r: Awaited<ReturnType<typeof inferIntent>> } | { ok: false; error: unknown };
    let earlyIntent: Promise<IntentCall> | null = null;
    if (deps.models.reasoning && !config.routes.discover.includes('sitemap') && opts.until !== 'discover_deployments' && !opts.batch && !(await deps.store.get(reviewId, 'analyze_intent'))) {
      const first = analyzePullRequest({ pr: input.pr, files: input.files, routesConfig: config.routes });
      earlyIntent = inferIntent(taskContext(deps.models.reasoning, 'reasoning', 'intent', root), {
        pr: input.pr,
        knownRoutes: knownRoutes(config, first.routes.map((r) => r.path)).map((k) => k.path),
        directRoutes: first.intent.affectedRoutes.filter((x) => x.impact === 'direct').map((x) => x.path),
      }).then((r): IntentCall => ({ ok: true, r }), (error: unknown): IntentCall => ({ ok: false, error }));
    }

    // 1. Deployments
    const s1 = await runStage<DeploymentsResult>(host, reviewId, 'discover_deployments', async () => {
      if (input.deployments) return { ...input.deployments, baseline: input.deployments.production.sha === null ? 'unknown' : input.deployments.production.sha === target.baseSha ? 'matches_base' : 'differs_from_base' };
      if (!deps.github) throw new YomoraiError('invalid_config', 'Deployment discovery needs GitHub access; pass the production and preview URLs instead.');
      const find = (environment: Environment) =>
        discoverDeployment(
          { repository: target.repository, prNumber: target.prNumber, headSha: target.headSha, baseSha: target.baseSha, environment, config: config.environments[environment], github: deps.github!, secrets: deps.secrets, fetch: deps.fetch },
          {
            clock: deps.clock,
            sleep: deps.sleep,
            ...(deps.deploymentProviders ? { providers: deps.deploymentProviders } : {}),
            onRejected: (candidate, reason) =>
              void deps.store.appendAudit({ actor: { type: 'system', id: 'discovery' }, action: 'deployment_url_rejected', target: { repository: target.repository, prNumber: target.prNumber, sha: target.headSha, reviewId, subject: redactor.redact(candidate.url).slice(0, 200) }, outcome: 'denied', reason: String(reason) }),
          },
        );
      const [preview, production] = [await find('preview'), await find('production')];
      const result: DeploymentsResult = { preview: preview.deployment, production: production.deployment, baseline: production.baseline ?? 'unknown' };
      await deps.store.saveDeployments(reviewId, [result.production, result.preview]);
      return result;
    });
    if (s1.status !== 'succeeded') return finish(s1);
    if (opts.until === 'discover_deployments') return pause();
    const d = s1.value;
    if (input.deployments) await deps.store.saveDeployments(reviewId, [d.production, d.preview]);

    // 2. Intent
    const s2 = await runStage<{ intent: IntentRecord; routes: KnownRoute[]; note: string | null }>(host, reviewId, 'analyze_intent', async ({ span }) => {
      let sitemapPaths: string[] | undefined;
      if (config.routes.discover.includes('sitemap')) {
        try {
          const res = await deps.fetch(d.preview.url.replace(/\/+$/, '') + '/sitemap.xml', { redirect: 'manual' });
          if (res.ok) sitemapPaths = routesFromSitemap(await res.text(), config.environments.preview.origins);
        } catch {
          sitemapPaths = undefined;
        }
      }
      const first = analyzePullRequest({ pr: input.pr, files: input.files, routesConfig: config.routes, ...(sitemapPaths ? { sitemapPaths } : {}) });
      const known = knownRoutes(config, first.routes.map((r) => r.path));
      let analysis = first;
      let note: string | null = null;
      if (deps.models.reasoning) {
        try {
          const early = earlyIntent ? await earlyIntent : null;
          earlyIntent = null;
          if (early && !early.ok) throw early.error;
          const r = early?.ok ? early.r : await inferIntent(taskContext(deps.models.reasoning, 'reasoning', 'intent', span), {
            pr: input.pr,
            knownRoutes: known.map((k) => k.path),
            directRoutes: first.intent.affectedRoutes.filter((x) => x.impact === 'direct').map((x) => x.path),
          });
          await saveModelIo([r.io], d);
          analysis = analyzePullRequest({ pr: input.pr, files: input.files, routesConfig: config.routes, modelOutput: r.value, model: { model: r.io.model, promptVersion: r.io.promptVersion }, ...(sitemapPaths ? { sitemapPaths } : {}) });
        } catch (error) {
          // MODEL-003: an unusable reply leaves the deterministic record, with its higher uncertainty.
          if (!(error instanceof YomoraiError) || (error.code !== 'invalid_model_output' && error.code !== 'model_unavailable')) throw error;
          note = 'intent was not assessed by a model: ' + error.code;
        }
      }
      await deps.store.saveIntent(reviewId, analysis.intent);
      return { intent: analysis.intent, routes: known, note };
    });
    if (s2.status !== 'succeeded') return finish(s2);
    if (opts.until === 'analyze_intent') return pause();
    const { intent, routes } = s2.value;
    affectedPaths = intent.affectedRoutes.map((r) => r.path);

    // 3. Scenarios
    const s3 = await runStage<{ scenarios: Scenario[]; omitted: Scenario[] }>(host, reviewId, 'plan_scenarios', async () => {
      // An affected route pattern such as /products/:id is visited through a configured concrete path.
      const concrete: IntentRecord = {
        ...intent,
        affectedRoutes: intent.affectedRoutes.flatMap((r) => {
          if (!r.path.includes(':') && !r.path.includes('*')) return [r];
          return routes.filter((k) => !k.path.includes(':') && matchRoutePath(r.path, k.path) >= 0).slice(0, 2).map((k) => ({ ...r, path: k.path }));
        }),
      };
      let plan = planScenarios({ config, intent: concrete, routes });
      let scenarios = plan.scenarios;
      if (input.only?.routes) scenarios = scenarios.filter((s) => input.only!.routes!.includes(s.route));
      if (input.only?.viewports) scenarios = scenarios.filter((s) => input.only!.viewports!.includes(s.viewport));
      plan = { ...plan, scenarios };
      await deps.store.saveScenarios(reviewId, [...plan.scenarios, ...plan.omitted]);
      return { scenarios: plan.scenarios, omitted: plan.omitted };
    });
    if (s3.status !== 'succeeded') return finish(s3);
    if (opts.until === 'plan_scenarios') return pause({ planned: s3.value.scenarios });

    // Workflow batch step (LIFE-013): run these scenarios' executions and comparisons, record them, report
    // what visits found, and leave every stage to its own step.
    if (opts.batch) {
      generation = opts.batch.generation;
      const found: Record<string, Scenario[]> = {};
      const follow: Promise<unknown>[] = [];
      await together(Promise.all(opts.batch.scenarios.map((scenario) =>
        previewAndFollow(scenario, d, { attempt: 1 }, s3.value.scenarios, (visit, kept) => void (found[visit.id] = kept), follow),
      )));
      await together(Promise.all(follow));
      return pause({ derived: found });
    }

    // 4. Preview. It runs first: it shows which step changes state, so production can stop before it (SCEN-008).
    //    Each scenario's production passes and comparison follow its preview at once, beside other previews.
    const s4 = await runStage<{ runs: ScenarioRuns[]; omitted: Scenario[]; gaps: EvidenceGap[] }>(host, reviewId, 'execute_preview', async ({ attempt, span }) => {
      forgetFailures();
      const ctx = { attempt, span };
      const planned = s3.value.scenarios;
      const { fitsAlways } = derivationPlan(planned, config.budgets.limits);
      const found: Record<string, Scenario[]> = {};
      const perRoute = new Map<string, Scenario[]>();
      const previews = new Map<string, Promise<ScenarioRuns>>();
      const start = (scenario: Scenario) => {
        if (!previews.has(scenario.id)) previews.set(scenario.id, previewAndFollow(scenario, d, ctx, planned, onFound, []));
        return previews.get(scenario.id)!;
      };
      const onFound = (visit: Scenario, kept: Scenario[], omitted: Scenario[]) => {
        found[visit.id] = kept;
        perRoute.set(visit.id, omitted);
        if (fitsAlways) kept.forEach(start);
      };
      await together(Promise.all(planned.map(start)));
      // SCEN-005/010: derived scenarios that do not all fit are chosen by priority once every visit has run.
      const chosen = chooseDerived(planned, found, config.budgets.limits);
      chosen.run.forEach(start);
      const all = await together(Promise.all([...previews.values()]));
      // Plan order: by priority, then id; never by completion order.
      const runs = all.sort((x, y) => y.scenario.priority - x.scenario.priority || x.scenario.id.localeCompare(y.scenario.id));
      const omitted = [...s3.value.omitted, ...planned.flatMap((s) => perRoute.get(s.id) ?? []), ...chosen.omitted];
      const gaps = (await Promise.all(runs.map((r) => (r.preview ? executions.get(execKey(r.scenario, 'preview', 1)) : undefined)))).flatMap((o) => o?.gaps ?? []);
      await deps.store.saveScenarios(reviewId, [...runs.map((r) => r.scenario), ...omitted]);
      return { runs, omitted, gaps };
    });
    if (s4.status !== 'succeeded') return finish(s4);
    if (opts.until === 'execute_preview') return pause();

    // 5. Production, twice: the second pass measures what varies without any change (CLASS-010).
    const s5 = await runStage<{ runs: ScenarioRuns[]; gaps: EvidenceGap[] }>(host, reviewId, 'execute_production', async ({ attempt, span }) => {
      forgetFailures();
      const produced = await together(Promise.all(s4.value.runs.map((run) => produce(run, d, { attempt, span }))));
      const runs = produced.map((p) => p.run);
      await deps.store.saveScenarios(reviewId, [...runs.map((r) => r.scenario), ...s4.value.omitted]);
      return { runs, gaps: produced.flatMap((p) => p.gaps) };
    });
    if (s5.status !== 'succeeded') return finish(s5);
    if (opts.until === 'execute_production') return pause();
    const runs = s5.value.runs;

    // 6. Deterministic comparison, assembled in scenario order whatever order the comparisons finished in.
    const s6 = await runStage<{ observations: Observation[]; gaps: EvidenceGap[]; ignored: ReviewReport['ignoredRuntimeEvents']; masked: ReviewReport['maskedRegions']; diffMasks: Record<string, string> }>(host, reviewId, 'compare', async () => {
      const results = await together(Promise.all(runs.map((run) => compared(run, d))));
      const observations = results.flatMap((r) => r.observations);
      const gaps: EvidenceGap[] = [...s4.value.gaps, ...s5.value.gaps, ...results.flatMap((r) => r.gaps)];
      const ignored = new Map<string, { message: string; rule: string; count: number }>();
      for (const g of results.flatMap((r) => r.ignored)) ignored.set(g.key, { message: g.message, rule: g.rule, count: (ignored.get(g.key)?.count ?? 0) + g.count });
      // Ids must be unique across the review; analyses number within their own prefix.
      const seen = new Set<string>();
      const unique = aggregateObservations(observations.filter((o) => (seen.has(o.id) ? false : Boolean(seen.add(o.id))))).map((o, i) => ({ ...o, id: 'O-' + String(i + 1).padStart(3, '0') }));
      return { observations: unique, gaps: dedupeGaps(gaps), ignored: [...ignored.values()], masked: dedupeMasked(results.flatMap((r) => r.masked)), diffMasks: Object.assign({}, ...results.map((r) => r.diffMasks)) as Record<string, string> };
    });
    if (s6.status !== 'succeeded') return finish(s6);
    if (opts.until === 'compare') return pause();

    // 7. Performance (separate provider, PERF-005)
    const perfRoutes = config.routes.include.filter((r) => r.performance).slice(0, config.budgets.limits.maxPerformanceRoutes);
    let perf: { comparisons: PerfComparison[]; observations: Observation[]; failed: string | null; okRuns?: number; errors?: string[] } = { comparisons: [], observations: [], failed: null };
    if (!wants('performance') || perfRoutes.length === 0 || !deps.performance) {
      await skipStage(host, reviewId, 'measure_performance', !wants('performance') ? 'not requested' : perfRoutes.length === 0 ? 'no routes are configured for performance measurement' : 'no performance provider is configured');
    } else {
      const provider = deps.performance;
      const s7 = await runStage<typeof perf>(host, reviewId, 'measure_performance', async ({ span }) => {
        const comparisons: PerfComparison[] = [];
        const observations: Observation[] = [];
        const summary: PerfStageSummary = { okRuns: 0, errors: [] };
        const runsPerEnv = config.analysis.performance.runs;
        for (const route of perfRoutes) {
          for (const formFactor of ['desktop', 'mobile'] as const) {
            const measured: Record<Environment, PerfMeasurement | null> = { production: null, preview: null };
            const tool = span?.child('lighthouse ' + route.path + ' (' + formFactor + ')', { type: 'tool', input: { route: route.path, formFactor, runs: runsPerEnv } });
            // PERF-003: runs alternate between the environments so that drift affects both alike.
            for (let i = 0; i < runsPerEnv; i++) {
              for (const environment of ['production', 'preview'] as const) {
                const url = d[environment].url.replace(/\/+$/, '') + route.path;
                const one = await metered('perf:' + route.path + ':' + formFactor + ':' + environment + ':' + i, costOf(prices, 'perf_runner_seconds', provider.name, 90), async () => {
                  const t0 = deps.clock.now();
                  const tried = await attemptMeasurement(provider, { url, formFactor, runs: 1, ...(route.interactionForInp ? { interaction: route.interactionForInp } : {}) });
                  summary.okRuns += tried.okRuns;
                  summary.errors.push(...tried.errors);
                  for (const message of tried.errors) log.warn('performance_run_failed', { route: route.path, environment, message });
                  const m = tried.measurement;
                  return { value: m, lines: [{ meter: 'perf_runner_seconds' as const, subject: provider.name, quantity: (deps.clock.now() - t0) / 1000 }] };
                });
                if (one) measured[environment] = measured[environment] ? { ...measured[environment]!, runs: [...measured[environment]!.runs, ...one.runs.map((r) => ({ ...r, index: i }))] } : { ...one, runs: one.runs.map((r) => ({ ...r, index: i })) };
              }
            }
            const meta = { route: route.path, viewport: formFactor, scenarioId: 'perf', checkpoint: 'lighthouse-' + formFactor };
            const ids = {
              productionEvidence: measured.production ? [await storeJson('lighthouse', measured.production, { ...meta, environment: 'production', deployment: d.production })] : [],
              previewEvidence: measured.preview ? [await storeJson('lighthouse', measured.preview, { ...meta, environment: 'preview', deployment: d.preview })] : [],
            };
            const r = comparePerformance({ production: measured.production, preview: measured.preview, route: route.path, thresholds: config.analysis.performance.thresholds, context: meta, evidence: ids, idPrefix: 'obs-perf-' + route.path.replace(/[^a-z0-9]+/gi, '-') + '-' + formFactor });
            tool?.end({ output: { verdicts: r.comparison.metrics.map((m) => m.metric + ':' + m.verdict) } });
            comparisons.push(r.comparison);
            observations.push(...r.observations.filter((o) => o.kind !== 'perf_improvement'));
          }
        }
        const status = performanceStatus(provider.name, summary);
        return { comparisons, observations: observations.map((o, i) => ({ ...o, id: 'OP-' + String(i + 1).padStart(3, '0') })), failed: status.status === 'failed' ? status.reason ?? null : null, okRuns: summary.okRuns, errors: summary.errors };
      });
      if (s7.status === 'succeeded') perf = s7.value;
      else if (s7.status === 'stopped') return finish(s7);
      else return finish(s7);
    }
    if (opts.until === 'measure_performance') return pause();
    const observations = [...s6.value.observations, ...perf.observations];

    // 8. Visual description (a model describes; it does not judge, VISUAL-004)
    let descriptions: VisualDescription[] = [];
    let visualNote: string | null = null;
    const visualObs = observations.filter((o) => o.category === 'visual' && !o.environmentalCause && o.region).slice(0, MAX_VISUAL_ITEMS);
    if (!deps.models.visual || visualObs.length === 0) {
      await skipStage(host, reviewId, 'describe_visual', !deps.models.visual ? 'no visual model is configured' : 'no visual differences to describe');
    } else {
      const model = deps.models.visual;
      const s8 = await runStage<{ descriptions: VisualDescription[]; rejected: number; note: string | null }>(host, reviewId, 'describe_visual', async ({ span }) => {
        const items: VisualItem[] = [];
        for (const o of visualObs) {
          const [prodId, prevId] = [o.productionEvidence[0], o.previewEvidence[0]];
          const prevPng = await bytesOf(prevId);
          if (!prevId || !prevPng) continue;
          const prodPng = await bytesOf(prodId);
          const scale = profiles[o.viewport]?.deviceScaleFactor ?? 1;
          items.push({
            observation: o,
            production: prodId && prodPng ? { evidenceId: prodId, png: cropPng(prodPng, o.region!, scale) } : null,
            preview: { evidenceId: prevId, png: cropPng(prevPng, o.region!, scale) },
            diff: null,
          });
        }
        if (!items.length) return { descriptions: [], rejected: 0, note: null };
        try {
          const r = await describeVisual(taskContext(model, 'visual', 'visual', span), items);
          await saveModelIo([r.io], d);
          // VISUAL-005: a description may cite only evidence that exists for this review.
          const checked = validVisualDescriptions(r.value, new Set(items.map((i) => i.observation.id)), await evidenceIds());
          for (const x of checked.rejected) log.warn('invalid_model_output', { stage: 'describe_visual', reason: x.reason, observationId: x.description.observationId });
          return { descriptions: checked.valid, rejected: checked.rejected.length, note: null };
        } catch (error) {
          if (!(error instanceof YomoraiError) || (error.code !== 'invalid_model_output' && error.code !== 'model_unavailable')) throw error;
          // The deterministic visual results stand on their own (MODEL-002).
          return { descriptions: [], rejected: 0, note: 'visual differences were not described by a model: ' + error.code };
        }
      });
      if (s8.status !== 'succeeded') return finish(s8);
      descriptions = s8.value.descriptions;
      visualNote = s8.value.note;
    }

    if (opts.until === 'describe_visual') return pause();

    // 9. Classification: a model proposes, the gate decides (CLASS-003)
    const s9 = await runStage<{ findings: Finding[]; unassessed: number }>(host, reviewId, 'classify', async ({ span }) => {
      const proposals = new Map<string, ClassificationProposal>();
      let source: { model: string; promptVersion: string } | null = null;
      let unassessed = 0;
      if (deps.models.reasoning && observations.length) {
        try {
          // MODEL-007: batches run concurrently up to the per-role bound, each reserved and recorded on its own.
          const r = await proposeClassifications(taskContext(deps.models.reasoning, 'reasoning', 'classify', span), { observations, intent, visual: descriptions }, { concurrency: config.models.maxConcurrentCalls, hooksFor: (batch) => modelHooks('classify:b' + batch) });
          await saveModelIo(r.io, d);
          for (const p of r.proposals) proposals.set(p.observationId, p);
          unassessed = r.failedObservationIds.length;
          const last = r.io.at(-1);
          source = last ? { model: last.model, promptVersion: last.promptVersion } : { model: deps.models.reasoning.model, promptVersion: 'classify-v1' };
        } catch (error) {
          if (!(error instanceof YomoraiError) || error.code !== 'model_unavailable') throw error;
          unassessed = observations.length;
        }
      } else unassessed = observations.length;

      const known = await evidenceIds();
      const observationIds = new Set(observations.map((o) => o.id));
      const byObservation = new Map(descriptions.map((v) => [v.observationId, v]));
      const findings = observations.map((observation, i) => {
        const proposal = proposals.get(observation.id) ?? null;
        const decision = decide({ observation, proposal, intent, evidenceIds: known, observationIds, baseline: d.baseline, thresholds: config.report, pullRequest: input.pr });
        const gate = span?.child('gate ' + observation.id, { type: 'guardrail', input: { proposed: proposal?.classification ?? null, kind: observation.kind } });
        gate?.end({ output: { decided: decision.classification, severity: decision.severity, rules: decision.rules } });
        return buildFinding({ id: 'F-' + String(i + 1).padStart(3, '0'), observation, decision, originalProposal: proposal, visualDescription: byObservation.get(observation.id) ?? null, source: source ?? (byObservation.has(observation.id) && deps.models.visual ? { model: deps.models.visual.model, promptVersion: 'visual-v1' } : null) });
      });
      await deps.store.saveFindings(reviewId, findings);
      return { findings, unassessed };
    });
    if (s9.status !== 'succeeded') return finish(s9);
    if (opts.until === 'classify') return pause();
    const findings = s9.value.findings;

    // 10. Test candidates are produced by the host's generator when one is supplied.
    let testCandidates = 0;
    if (!deps.generateTests) await skipStage(host, reviewId, 'generate_tests', 'no test generator is configured');
    else {
      const s10 = await runStage<{ count: number }>(host, reviewId, 'generate_tests', async () => {
        // TESTGEN-001: a test preserves verified behaviour. A route with a difference that is not
        // intended or environmental is not verified, so nothing on it becomes a test candidate.
        const unsettled = new Set(findings.filter((f) => f.classification !== 'intended_change' && f.classification !== 'environmental_difference').map((f) => f.route + '|' + f.viewport));
        const eligible = runs.filter((r) => r.preview && r.production && !unsettled.has(r.scenario.route + '|' + r.scenario.viewport));
        return { count: await deps.generateTests!({ input, runs: eligible, deployments: d }) };
      });
      if (s10.status !== 'succeeded') return finish(s10);
      testCandidates = s10.value.count;
    }

    if (opts.until === 'generate_tests') return pause();

    // 11. Report
    const s11 = await runStage<ReviewReport>(host, reviewId, 'report', async () => {
      // SCEN-010: routes the pull request does not affect, and derived scenarios beyond the per-route limit, are
      // listed with their reason; they are scoping by design and do not make the review partial. Scenarios
      // left out by the scenario limit do.
      const leftOut = s4.value.omitted.filter(countsAsPartial);
      const skippedScenarios = runs.filter((r) => !r.preview || !r.production).length + leftOut.length;
      const gapCount = s6.value.gaps.length;
      const partialReasons: string[] = [];
      if (s2.value.note) partialReasons.push(s2.value.note);
      if (visualNote) partialReasons.push(visualNote);
      if (s9.value.unassessed && deps.models.reasoning) partialReasons.push(s9.value.unassessed + ' difference(s) were decided without a model assessment');
      const notCompared = runs.filter((r) => !r.preview || !r.production).length;
      if (notCompared) partialReasons.push(notCompared + ' scenario(s) did not run in both environments');
      // Source files of the application changed, yet nothing was compared: that is not a clean result.
      if (!runs.some((r) => r.preview && r.production) && intent.affectedComponents.length > 0) partialReasons.push('application files changed but no scenario could be compared; configure routes or scenarios for them');
      const partial = partialReasons.length > 0 || gapCount > 0 || skippedScenarios > 0;
      if (gapCount) partialReasons.push(gapCount + ' piece(s) of evidence could not be captured');
      if (leftOut.length) partialReasons.push(leftOut.length + ' scenario(s) were left out by the scenario limit');
      const spent = (await deps.store.usageSummary(target.repository, new Date(deps.clock.now()).toISOString().slice(0, 7))).byReview.find((r) => r.reviewId === reviewId)?.costUsd ?? 0;
      const categories: ReviewReport['categories'] = {};
      for (const c of ALL_CATEGORIES) {
        if (!wants(c)) categories[c] = { status: 'not_requested' };
        else if (c === 'performance') categories[c] = !deps.performance ? { status: 'skipped', reason: 'no performance provider is configured' } : perfRoutes.length === 0 ? { status: 'skipped', reason: 'no routes are configured for performance measurement' } : performanceStatus(deps.performance.name, { okRuns: perf.okRuns ?? 0, errors: perf.errors ?? [] });
        else categories[c] = { status: runs.some((r) => r.preview && r.production) ? (gapCount ? 'partial' : 'completed') : 'partial', ...(runs.some((r) => r.preview && r.production) ? {} : { reason: 'no scenario ran in both environments' }) };
      }
      const report: ReviewReport = {
        reviewId,
        target,
        generatedAt: new Date(deps.clock.now()).toISOString(),
        deployments: [d.production, d.preview],
        baseline: d.baseline,
        intent,
        scenarios: [...runs.map((r) => r.scenario), ...s4.value.omitted],
        findings,
        evidenceGaps: s6.value.gaps,
        performance: perf.comparisons,
        categories,
        ignoredRuntimeEvents: s6.value.ignored,
        maskedRegions: s6.value.masked,
        testCandidates,
        partial,
        partialReasons: [...new Set(partialReasons)],
        conclusion: conclude(findings, { failOn: config.report.failOn, partial }),
        costUsd: spent,
      };
      await deps.store.saveGaps(reviewId, report.evidenceGaps);
      await deps.store.saveReport(report);
      if (partial) await deps.coordinator.setPartial(reviewId);
      return report;
    });
    if (s11.status !== 'succeeded') return finish(s11);
    if (opts.until === 'report') return pause();
    const report = s11.value;

    // 12. Publication: only with the coordinator's permit, and only from here (LIFE-007, GH-003).
    const cp = await deps.coordinator.checkpoint(reviewId);
    if (cp.action !== 'continue') return finish({ status: 'stopped', reason: cp.reason });
    const started = await deps.coordinator.stageStarted(reviewId, 'publish');
    if (!started.run && started.reason !== 'already_completed') return finish({ status: 'stopped', reason: started.reason });
    const permit = await deps.coordinator.authorizePublication(reviewId);
    if (!permit.ok) {
      await deps.coordinator.stageFinished(reviewId, 'publish', { status: 'skipped', message: 'not published: ' + permit.reason });
      return finish({ status: 'stopped', reason: permit.reason });
    }
    await deps.publish({ report, reviewId, target, partial: report.partial });
    await deps.coordinator.stageFinished(reviewId, 'publish', { status: 'succeeded' });
    await deps.coordinator.complete(reviewId, { partial: report.partial });
    if (deadlineTimer) clearTimeout(deadlineTimer);
    root.end({ output: { conclusion: report.conclusion, findings: findings.length, partial: report.partial, costUsd: report.costUsd } });
    await tracer.flush();
    return { status: 'succeeded', report };
  } catch (error) {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    root.end({ level: 'ERROR', statusMessage: error instanceof Error ? error.message : String(error) });
    await deps.ledger.releaseAll(reviewId).catch(() => {});
    await tracer.flush();
    throw error;
  }

  async function pause(extra: Pick<ReviewOutcome, 'planned' | 'derived'> = {}): Promise<ReviewOutcome> {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    await Promise.allSettled([...executions.values(), ...comparisons.values(), ...productions.values()]);
    root.end({ output: { status: 'paused', until: opts.until ?? 'batch' } });
    await tracer.flush();
    return { status: 'paused', report: null, ...extra };
  }

  async function finish(result: { status: 'stopped'; reason: string } | { status: 'failed'; code: string; message: string } | { status: 'succeeded' }): Promise<ReviewOutcome> {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    // Nothing this review started keeps running behind a stop or a failure (BROWSER-006, LIFE-006).
    wave.abort();
    await Promise.allSettled([...executions.values(), ...comparisons.values(), ...productions.values()]);
    // A stopped or failed review releases whatever it still holds reserved (BUDGET-003).
    await deps.ledger.releaseAll(reviewId).catch(() => {});
    const reason = result.status === 'stopped' ? result.reason : result.status === 'failed' ? result.code + ': ' + result.message : '';
    root.end({ level: result.status === 'failed' ? 'ERROR' : 'WARNING', statusMessage: reason, output: { status: result.status } });
    await tracer.flush();
    return { status: result.status === 'failed' ? 'failed' : 'stopped', reason, report: null };
  }
}

/** Configured routes plus discovered ones; a configured route keeps its settings. */
export function knownRoutes(config: ReviewInput['config'], discovered: string[]): KnownRoute[] {
  const out = new Map<string, KnownRoute>();
  for (const r of config.routes.include) out.set(r.path, { path: r.path, authProfile: r.authProfile, viewports: r.viewports, critical: r.critical, requires: r.requires });
  for (const path of discovered) if (!out.has(path)) out.set(path, { path });
  return [...out.values()];
}

const inside = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;

function dedupeGaps(gaps: EvidenceGap[]): EvidenceGap[] {
  const seen = new Set<string>();
  return gaps.filter((g) => {
    const k = [g.kind, g.environment, g.scenarioId, g.checkpoint].join('|');
    return seen.has(k) ? false : Boolean(seen.add(k));
  });
}

function dedupeMasked(masked: ReviewReport['maskedRegions']): ReviewReport['maskedRegions'] {
  const seen = new Set<string>();
  return masked.filter((m) => {
    const k = [m.route, m.viewport, m.selector].join('|');
    return seen.has(k) ? false : Boolean(seen.add(k));
  });
}
