import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BudgetLedger } from '@yomorai/core';
import { budgetFits, budgetInit, budgetInvariants, budgetStep, type BudgetAction, type BudgetConstants } from './models.ts';

/**
 * Conformance of the ledger to formal/budget/Budget.tla: several reviews
 * interleave reservations and settlements against one shared budget scope.
 *
 *   Reserve(r,c)  BudgetLedger.reserve; must succeed exactly when the model says it fits
 *   Deny(r)       the refusal returned by reserve
 *   Settle(r,a)   BudgetLedger.settle with actual usage a <= reserved
 */

const K: BudgetConstants = { limit: 5, reviews: ['r1', 'r2', 'r3'], maxCost: 3, maxOps: 4 };
const SCOPE = [{ scope: 'shared', limitUsd: K.limit }];
const review = fc.constantFrom(...K.reviews);

const action: fc.Arbitrary<BudgetAction> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ type: fc.constant('reserve' as const), review, cost: fc.integer({ min: 1, max: K.maxCost }) }) },
  { weight: 3, arbitrary: fc.record({ type: fc.constant('settle' as const), review, actual: fc.integer({ min: 0, max: K.maxCost }) }) },
);

function run(actions: BudgetAction[], plant?: (l: BudgetLedger) => void): void {
  const ledger = new BudgetLedger();
  plant?.(ledger);
  let model = budgetInit(K);
  const opId = (r: string) => r + '-' + model.ops[r];

  for (const a of actions) {
    if (a.type === 'reserve') {
      if (model.phase[a.review] !== 'idle' || model.ops[a.review]! >= K.maxOps) continue;
      const fits = budgetFits(K, model, a.cost);
      const result = ledger.reserve({ opId: opId(a.review), reviewId: a.review, amountUsd: a.cost, scopes: SCOPE });
      expect(result.ok, 'reserve ' + JSON.stringify(a)).toBe(fits);
      model = budgetStep(K, model, fits ? a : { type: 'deny', review: a.review })!;
    } else if (a.type === 'settle') {
      const next = budgetStep(K, model, a);
      if (!next) continue;
      expect(ledger.settle(opId(a.review), a.actual)).toMatchObject({ ok: true, overrun: false });
      model = next;
    }
    const u = ledger.usage('shared');
    const reservedModel = Object.values(model.reserved).reduce((x, y) => x + y, 0);
    expect(u?.committedUsd ?? 0, 'committed').toBeCloseTo(model.committed, 6);
    expect(u?.reservedUsd ?? 0, 'reserved').toBeCloseTo(reservedModel, 6);
    for (const r of K.reviews) {
      const open = ledger.openReservations(r).reduce((x, y) => x + y.amountUsd, 0);
      expect(open, 'reserved by ' + r).toBeCloseTo(model.reserved[r]!, 6);
    }
    for (const [name, holds] of Object.entries(budgetInvariants)) expect(holds(K, model), name).toBe(true);
    expect(ledger.invariantHolds(), 'WithinBudget (implementation)').toBe(true);
    expect((u?.committedUsd ?? 0) + (u?.reservedUsd ?? 0)).toBeLessThanOrEqual(K.limit + 1e-9);
  }
}

describe('budget model conformance', () => {
  it('[BUDGET-002, BUDGET-003, BUDGET-005, VERIFY-004] the ledger follows Budget.tla over interleaved reviews', () => {
    fc.assert(
      fc.property(fc.array(action, { maxLength: 60, size: 'max' }), (actions) => run(actions)),
      { numRuns: 10_000 },
    );
  });

  it('[BUDGET-002, VERIFY-004] detects a ledger that ignores open reservations, with a shrunk counterexample', () => {
    const out = fc.check(
      fc.property(fc.array(action, { maxLength: 60, size: 'max' }), (actions) =>
        run(actions, (l) => {
          // Planted defect: reservations of other operations are not counted.
          (l as unknown as { reservedIn: () => number }).reservedIn = () => 0;
        }),
      ),
      { numRuns: 3000 },
    );
    expect(out.failed).toBe(true);
    expect((out.counterexample![0] as BudgetAction[]).length).toBeLessThanOrEqual(3);
  });
});
