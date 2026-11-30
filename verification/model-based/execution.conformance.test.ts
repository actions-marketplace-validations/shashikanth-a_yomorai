import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STAGES } from '@yomorai/schemas';
import { harness, sha, type Harness } from '../../packages/core/src/testing.ts';
import {
  EXEC_TERMINAL, executionInit, executionInvariants, executionStep, type ExecReview, type ExecutionAction, type ExecutionConstants,
  type ExecutionState,
} from './models.ts';

/**
 * Conformance of the coordinator to formal/execution/Execution.tla.
 *
 * The model abstracts approval away, so the harness approves every review as
 * soon as it is created. Model stages are the implementation's stages before
 * `publish`. Mapping:
 *   Push          (GitHub only; the implementation learns of it through Deliver)
 *   Deliver(d)    handlePullRequestEvent with delivery id d
 *   Start         startExecution
 *   StageOk       stageStarted + stageFinished(succeeded)
 *   StageRetry    stageStarted (the attempt then fails transiently)
 *   StageFail     stageStarted + stageFinished(failed) + fail
 *   Restart       nothing: only in-flight attempt state is lost
 *   Cancel        cancel
 *   Publish       authorizePublication + complete
 */

const WORK = STAGES.filter((s) => s !== 'publish');
const K: ExecutionConstants = { maxSha: 4, nStages: WORK.length, maxRetry: 2 };
const PR = 7;
const idx = (s: string) => parseInt(s.slice(0, 2), 16);
/** 0 means "the newest head the orchestrator has accepted", resolved against the model at run time. */
const shaArb = fc.oneof({ weight: 5, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: K.maxSha }) });
const deliverSha = fc.integer({ min: 1, max: K.maxSha });
const resolve = (a: ExecutionAction, known: number): ExecutionAction => (a.type !== 'push' && a.type !== 'deliver' && a.sha === 0 ? { ...a, sha: known || 1 } : a);
const on = (type: Exclude<ExecutionAction['type'], 'push' | 'deliver'>, weight: number) => ({ weight, arbitrary: shaArb.map((s) => ({ type, sha: s }) as ExecutionAction) });

const action: fc.Arbitrary<ExecutionAction> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<ExecutionAction>({ type: 'push' }) },
  { weight: 8, arbitrary: fc.record({ type: fc.constant('deliver' as const), sha: deliverSha, k: fc.constantFrom(1 as const, 2 as const) }) },
  on('start', 6),
  on('stageOk', 30),
  on('stageRetry', 3),
  on('stageFail', 1),
  on('restart', 1),
  on('cancel', 1),
  on('publish', 6),
);

type Compared = Pick<ExecutionState, 'known' | 'review' | 'stage' | 'runs' | 'pubLog'>;

function abstract(h: Harness): Compared {
  const shas = Array.from({ length: K.maxSha }, (_, i) => i + 1);
  const pr = h.c.getPr(PR);
  const reviews = h.c.listReviews(PR);
  const snapshot = h.c.snapshot();
  const review: Record<number, ExecReview> = {};
  const stage: Record<number, number> = {};
  const runs: Record<number, number> = {};
  for (const s of shas) {
    const r = reviews.find((x) => x.target.headSha === sha(s));
    review[s] = !r ? 'none' : ((r.state === 'pending_approval' ? 'queued' : r.state) as ExecReview);
    stage[s] = r ? r.stages.filter((st) => st.stage !== 'publish' && st.status === 'succeeded').length : 0;
    runs[s] = h.audit.filter((a) => a.action === 'execution_started' && a.target.sha === sha(s)).length;
  }
  return {
    known: pr ? idx(pr.headSha) : 0,
    review,
    stage,
    runs,
    pubLog: snapshot.publications.map((p) => idx(p.sha) + ':' + idx(p.headAtPublication)).sort(),
  };
}

const project = (s: ExecutionState): Compared => ({ known: s.known, review: s.review, stage: s.stage, runs: s.runs, pubLog: s.pubLog });

function run(actions: ExecutionAction[], plant?: (h: Harness) => void): void {
  const h = harness();
  plant?.(h);
  let model = executionInit(K);
  const completions = new Map<string, number>();
  const idOf = (s: number) => h.c.listReviews(PR).find((r) => r.target.headSha === sha(s))?.id;

  for (const raw of actions) {
    const a = resolve(raw, model.known);
    const before = abstract(h);
    const next = executionStep(K, model, a);
    if (a.type === 'push') {
      if (next) model = next;
      continue;
    }
    if (a.type === 'deliver') {
      const d = a.sha + ':' + a.k;
      if (!model.inbox.includes(d)) continue; // GitHub has not produced this delivery yet
      const result = h.deliver(d, 'synchronize', h.pr(PR, a.sha, { seq: a.sha }));
      if (!next) expect(result.outcome, 'redelivery of ' + d).toBe('duplicate');
      else if (result.outcome === 'created') expect(h.approve(PR, a.sha, 'u2', 'maintain').ok).toBe(true);
    } else {
      const id = idOf(a.sha);
      const enabled = next !== null;
      switch (a.type) {
        case 'start':
          if (id) expect(h.c.startExecution(id).ok, 'start').toBe(enabled);
          else expect(enabled).toBe(false);
          break;
        case 'stageOk':
        case 'stageRetry':
        case 'stageFail': {
          if (!id) {
            expect(enabled).toBe(false);
            break;
          }
          const done = model.stage[a.sha]!;
          if (done >= K.nStages) break; // only `publish` is left; not a model stage
          const stage = WORK[done]!;
          if (a.type === 'stageRetry' && !enabled) break; // retry budget is the orchestrator's, not the coordinator's
          const started = h.c.stageStarted(id, stage);
          expect(started.run, a.type + ' on ' + stage).toBe(enabled);
          if (!enabled || a.type === 'stageRetry') break;
          if (a.type === 'stageOk') {
            expect(h.c.stageFinished(id, stage, { status: 'succeeded' }).ok).toBe(true);
            const key = a.sha + ':' + stage;
            completions.set(key, (completions.get(key) ?? 0) + 1);
          } else {
            h.c.stageFinished(id, stage, { status: 'failed', errorCode: 'internal', message: 'boom' });
            expect(h.c.fail(id, { code: 'internal', message: 'boom', stage }).ok).toBe(true);
          }
          break;
        }
        case 'restart':
          break;
        case 'cancel':
          if (id) expect(h.c.cancel({ reviewId: id, reason: 'manual', actor: { type: 'user', id: 'u2' } }).ok, 'cancel').toBe(enabled);
          else expect(enabled).toBe(false);
          break;
        case 'publish':
          if (!id) {
            expect(enabled).toBe(false);
            break;
          }
          expect(h.c.authorizePublication(id).ok, 'publish').toBe(enabled);
          if (enabled) expect(h.c.complete(id).ok).toBe(true);
          break;
      }
    }
    if (next) model = next;
    const impl = abstract(h);
    expect(impl, 'after ' + JSON.stringify(a)).toEqual(project(model));

    // Invariants of the model, checked on the implementation's own state.
    const asModel = { ...model, ...impl } as ExecutionState;
    expect(executionInvariants.AtMostOneExecPerTarget!(asModel), 'AtMostOneExecPerTarget').toBe(true);
    expect(executionInvariants.NoPublishWhenStale!(asModel), 'NoPublishWhenStale').toBe(true);
    expect(executionInvariants.AtMostOneLive!(asModel), 'AtMostOneLive').toBe(true);
    expect([...completions.values()].every((n) => n <= 1), 'CompletedStageNotReRun').toBe(true);
    for (const s of Object.keys(before.review).map(Number)) {
      if (EXEC_TERMINAL.includes(before.review[s]!)) expect(impl.review[s], 'TerminalIsFinal').toBe(before.review[s]);
      if (before.review[s] === 'cancelled' || before.review[s] === 'superseded') expect(impl.stage[s], 'NoStageAfterCancel').toBe(before.stage[s]);
    }
  }
}

describe('execution model conformance', () => {
  it('[LIFE-001, LIFE-002, LIFE-004, LIFE-006, LIFE-007, LIFE-008, VERIFY-004] the coordinator follows Execution.tla under duplicates, reordering, retries, failures and cancellation', () => {
    fc.assert(fc.property(fc.array(action, { maxLength: 90, size: 'max' }), (actions) => run(actions)), { numRuns: 10_000 });
  });

  it('[LIFE-005, VERIFY-004] sequences that reach publication are actually generated', () => {
    let published = 0;
    let superseded = 0;
    fc.assert(
      fc.property(fc.array(action, { maxLength: 90, size: 'max' }), (actions) => {
        let m = executionInit(K);
        for (const raw of actions) m = executionStep(K, m, resolve(raw, m.known)) ?? m;
        if (m.pubLog.length) published++;
        if (Object.values(m.review).includes('superseded')) superseded++;
      }),
      { numRuns: 3000 },
    );
    expect(published).toBeGreaterThan(20);
    expect(superseded).toBeGreaterThan(20);
  });

  it('[LIFE-007, VERIFY-004] detects an implementation that publishes a stale result, with a shrunk counterexample', () => {
    const out = fc.check(
      fc.property(fc.array(action, { maxLength: 90, size: 'max' }), (actions) =>
        run(actions, (h) => {
          // Planted defect: newer heads no longer supersede, and publication no longer checks the head.
          const c = h.c as unknown as { supersede: () => void; authorized: () => boolean };
          c.supersede = () => {};
          c.authorized = () => true;
        }),
      ),
      { numRuns: 3000 },
    );
    expect(out.failed).toBe(true);
    expect((out.counterexample![0] as ExecutionAction[]).length).toBeLessThanOrEqual(6);
  });

  it('[LIFE-004, VERIFY-004] detects an implementation that forgets delivery ids', () => {
    const out = fc.check(
      fc.property(fc.array(action, { maxLength: 90, size: 'max' }), (actions) =>
        run(actions, (h) => {
          // Planted defect: deduplication memory of zero deliveries.
          (h.c as unknown as { deliveryMemory: number }).deliveryMemory = 0;
        }),
      ),
      { numRuns: 3000 },
    );
    expect(out.failed).toBe(true);
  });
});
