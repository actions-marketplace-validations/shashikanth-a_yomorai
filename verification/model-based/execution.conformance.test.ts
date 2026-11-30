import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { action, K, resolve, run } from './execution-harness.ts';
import { executionInit, executionStep, type ExecutionAction } from './models.ts';

/** Conformance of the coordinator to formal/execution/Execution.tla; the mapping is documented in execution-harness.ts. */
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
