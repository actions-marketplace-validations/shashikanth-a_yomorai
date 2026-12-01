import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BudgetLedger, settleOperation } from '@yomorai/core';
import type { SpendEntryInput } from '@yomorai/schemas';
import { SqlMetadataStore } from '@yomorai/storage';
import { nodeSqliteDriver } from '../../packages/adapters-node/src/storage/index.ts';

/**
 * BUDGET-006 with BUDGET-002/003 (formal/budget/Budget.tla): metered operations of several reviews
 * interleave; each reserves its estimate, then ends ok, truncated and repaired (two attempts, each its own
 * operation), refused, or failed with nothing used. Whatever the interleaving:
 *
 *   - a review's settled total equals the sum of its ledger entries, to the micro-dollar;
 *   - no budget is ever exceeded (the formal model's WithinBudget);
 *   - the ledger's hash chain verifies.
 */

type Outcome = 'ok' | 'truncated_then_ok' | 'refused' | 'error';
interface Op {
  review: number;
  estimate: number;
  actual: number;
  outcome: Outcome;
  delay: number;
}

const op: fc.Arbitrary<Op> = fc.record({
  review: fc.integer({ min: 0, max: 2 }),
  estimate: fc.integer({ min: 1, max: 50_000 }),
  actual: fc.integer({ min: 0, max: 50_000 }),
  outcome: fc.constantFrom<Outcome>('ok', 'truncated_then_ok', 'refused', 'error'),
  delay: fc.integer({ min: 0, max: 3 }),
});

const entry = (reviewId: string, opId: string, status: SpendEntryInput['status'], costMicros: number): SpendEntryInput => ({
  reviewId,
  repository: 'acme/shop',
  installationId: '42',
  opId,
  category: 'model',
  stage: 'classify',
  purpose: 'classify',
  provider: 'workers-ai',
  model: '@cf/qwen/qwen3.8-27b',
  effort: 'low',
  tokens: { input: 100, cachedInput: 0, output: 10, reasoning: 0 },
  quantity: null,
  latencyMs: 5,
  status,
  cached: false,
  costMicros,
  priceTableVersion: '2026-12-01.1',
  profile: null,
});

async function run(ops: Op[]) {
  const driver = nodeSqliteDriver(':memory:');
  const store = new SqlMetadataStore(driver, { clock: { now: () => Date.parse('2026-11-30T10:00:00.000Z') } });
  await store.migrate();
  const ledger = new BudgetLedger();
  const port = { settle: async (opId: string, usd: number) => ledger.settle(opId, usd) };
  const scopes = (r: string) => [
    { scope: 'review:' + r, limitUsd: 0.2 },
    { scope: 'repo:acme/shop', limitUsd: 0.4 },
  ];
  const sleep = (n: number) => new Promise((resolve) => setTimeout(resolve, n));
  await Promise.all(
    ops.map(async (o, i) => {
      const reviewId = 'rev-' + o.review;
      // An attempt never costs more than it reserved (the provider's output limit bounds it).
      const attempt = async (n: number, status: SpendEntryInput['status'], actual: number) => {
        const opId = reviewId + ':op' + i + ':' + n;
        if (!ledger.reserve({ opId, reviewId, amountUsd: o.estimate / 1_000_000, scopes: scopes(reviewId) }).ok) return;
        await sleep(o.delay);
        await settleOperation({ store, ledger: port }, opId, [entry(reviewId, opId, status, Math.min(actual, o.estimate))]);
      };
      if (o.outcome === 'ok') await attempt(1, 'ok', o.actual);
      else if (o.outcome === 'truncated_then_ok') {
        await attempt(1, 'truncated', o.actual);
        await attempt(2, 'ok', Math.floor(o.actual / 2));
      } else if (o.outcome === 'refused') await attempt(1, 'refused', Math.floor(o.actual / 3));
      else await attempt(1, 'error', 0);
    }),
  );
  for (const r of [0, 1, 2]) {
    const sum = (await store.listSpend({ reviewId: 'rev-' + r })).reduce((n, e) => n + e.costMicros, 0);
    const settled = Math.round((ledger.usage('review:rev-' + r)?.committedUsd ?? 0) * 1_000_000);
    expect(sum, 'review ' + r).toBe(settled);
  }
  expect(ledger.invariantHolds()).toBe(true);
  expect(ledger.overruns()).toEqual([]);
  expect((await store.verifySpend()).ok).toBe(true);
  driver.close();
}

describe('spend ledger settlement', () => {
  it('[BUDGET-006] the settled total equals the sum of the entries under interleaved operations, retries and failures, within budget', async () => {
    await fc.assert(fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 20 }), run), { numRuns: 150 });
  });
});
