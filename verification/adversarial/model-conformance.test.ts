import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Coordinator } from '../../packages/core/src/coordinator.ts';
import type { Harness } from '../../packages/core/src/testing.ts';
import { action, K, resolve, run } from '../model-based/execution-harness.ts';
import { executionInit, executionStep, type ExecutionAction } from '../model-based/models.ts';

/**
 * Attacks on the conformance suite itself (VERIFY-004). A stateful property
 * test is only as good as the sequences it generates: if duplicates,
 * reordering, retries, failures or cancellations were never generated, a
 * defect that needs one of them would pass unnoticed. Each planted defect
 * below is reachable only through one such event, and the suite must find it
 * with a counterexample that contains that event.
 */

type Feature = 'duplicate' | 'reorder' | 'retry' | 'failure' | 'cancel';

/** The kinds of hostile event a sequence actually exercises, judged by the model (only enabled events count). */
function features(actions: ExecutionAction[]): Set<Feature> {
  let m = executionInit(K);
  const out = new Set<Feature>();
  for (const raw of actions) {
    const a = resolve(raw, m.known);
    const next = executionStep(K, m, a);
    if (a.type === 'deliver' && m.inbox.includes(a.sha + ':' + a.k)) {
      if (m.seen.includes(a.sha + ':' + a.k)) out.add('duplicate');
      else if (a.sha < m.known) out.add('reorder');
    }
    if (next) {
      if (a.type === 'stageRetry') out.add('retry');
      if (a.type === 'stageFail') out.add('failure');
      if (a.type === 'cancel') out.add('cancel');
    }
    m = next ?? m;
  }
  return out;
}

const sequences = fc.array(action, { maxLength: 90, size: 'max' });

function counterexample(plant: (h: Harness) => void): ExecutionAction[] {
  const out = fc.check(
    fc.property(sequences, (actions) => run(actions, plant)),
    { numRuns: 3000, seed: 424242 },
  );
  expect(out.failed, 'the planted defect went unnoticed').toBe(true);
  const shrunk = out.counterexample![0] as ExecutionAction[];
  expect(() => run(shrunk)).not.toThrow();
  return shrunk;
}

type Mutable = { -readonly [K in keyof Coordinator]: Coordinator[K] };

describe('conformance suite under attack', () => {
  it('[VERIFY-004] the generator really produces duplicates, reordering, retries, failures and cancellations', () => {
    const counts: Record<Feature, number> = { duplicate: 0, reorder: 0, retry: 0, failure: 0, cancel: 0 };
    const samples = fc.sample(sequences, { numRuns: 2000, seed: 7 });
    for (const s of samples) for (const f of features(s)) counts[f]++;
    for (const [f, n] of Object.entries(counts)) expect(n, `${f} in ${samples.length} sequences`).toBeGreaterThan(samples.length * 0.05);
  }, 30_000); // 2,000 generated sequences: about 1 s idle, several under a loaded CI runner

  it('[VERIFY-004] a coordinator that forgets delivery ids is caught by a redelivered event', () => {
    const shrunk = counterexample((h) => {
      (h.c as unknown as { deliveryMemory: number }).deliveryMemory = 0;
    });
    expect([...features(shrunk)]).toContain('duplicate');
  });

  it('[VERIFY-004] a coordinator that trusts arrival order is caught by an older head delivered late', () => {
    const shrunk = counterexample((h) => {
      const c = h.c as Mutable;
      const real = c.handlePullRequestEvent.bind(c);
      // Defect: an event for an older head that arrives late is taken as the newest.
      c.handlePullRequestEvent = (e) => {
        const known = c.getPr(e.pr.number);
        return real(known && e.pr.seq < known.seq ? { ...e, pr: { ...e.pr, seq: known.seq + 1 } } : e);
      };
    });
    expect([...features(shrunk)]).toContain('reorder');
  });

  it('[VERIFY-004] a coordinator that refuses to start an attempted stage again is caught by a retry', () => {
    const shrunk = counterexample((h) => {
      const c = h.c as Mutable;
      const real = c.stageStarted.bind(c);
      // Defect: a stage already attempted (status running) cannot be started again, so retries never run.
      c.stageStarted = (id, stage) => (c.getReview(id)?.stages.find((s) => s.stage === stage)?.status === 'running' ? { run: false, reason: 'already_running' } : real(id, stage));
    });
    expect([...features(shrunk)]).toContain('retry');
  });

  it('[VERIFY-004] a coordinator that acknowledges a failure without failing the review is caught by a stage failure', () => {
    const shrunk = counterexample((h) => {
      const c = h.c as Mutable;
      const real = c.fail.bind(c);
      // Defect: a failure in a running stage is acknowledged but the review keeps running.
      c.fail = (id, failure) => (c.getReview(id)?.state === 'running' ? { ok: true } : real(id, failure));
    });
    expect([...features(shrunk)]).toContain('failure');
  });

  it('[VERIFY-004] a coordinator that acknowledges cancelling a running review without stopping it is caught by a cancellation', () => {
    const shrunk = counterexample((h) => {
      const c = h.c as Mutable;
      const real = c.cancel.bind(c);
      c.cancel = (input) => (c.getReview(input.reviewId)?.state === 'running' ? { ok: true } : real(input));
    });
    expect([...features(shrunk)]).toContain('cancel');
  });
});
