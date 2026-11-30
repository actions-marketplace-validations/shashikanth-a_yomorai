import { describe, expect, it } from 'vitest';
import { RepoConfig } from '@yomorai/schemas';
import { BudgetLedger, costOf, DEFAULT_PRICES, monthKey, scopesFor, unitPrice, usageEvents } from './budget.ts';
import { ManualClock, SequentialIds } from './ports.ts';

const scopes = (review: string, perReview = 1, repo = 5) => [
  { scope: 'review:' + review, limitUsd: perReview },
  { scope: 'repo:acme/shop:2026-11', limitUsd: repo },
];

describe('usage metering', () => {
  it('[BUDGET-001] records quantity, unit price, price-table date and cost per meter', () => {
    const events = usageEvents({
      reviewId: 'rev_1',
      prices: DEFAULT_PRICES,
      clock: new ManualClock(),
      ids: new SequentialIds(),
      lines: [
        { meter: 'browser_seconds', subject: 'browser-run', quantity: 600 },
        { meter: 'model_input_tokens', subject: 'deepseek-flash', quantity: 100_000 },
        { meter: 'model_output_tokens', subject: 'deepseek-flash', quantity: 10_000 },
        { meter: 'storage_bytes', subject: 'r2', quantity: 0 },
      ],
    });
    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({ meter: 'browser_seconds', quantity: 600, priceTableDate: DEFAULT_PRICES.date });
    expect(events[0]!.costUsd).toBeCloseTo(0.015, 6);
    expect(events[1]!.costUsd).toBeCloseTo(0.03, 6);
    expect(events[2]!.costUsd).toBeCloseTo(0.012, 6);
    expect(events.every((e) => e.unitPriceUsd > 0)).toBe(true);
  });

  it('[BUDGET-001] never prices an unknown model as free', () => {
    expect(unitPrice(DEFAULT_PRICES, 'model_input_tokens', 'some-new-model')).toBeGreaterThan(unitPrice(DEFAULT_PRICES, 'model_input_tokens', 'deepseek-v4-pro'));
    expect(costOf(DEFAULT_PRICES, 'model_output_tokens', 'some-new-model', 1000)).toBeGreaterThan(0);
  });
});

describe('budget ledger', () => {
  it('[BUDGET-002] refuses an operation whose reservation would exceed any scope', () => {
    const l = new BudgetLedger();
    expect(l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.6, scopes: scopes('r1') })).toEqual({ ok: true, opId: 'a' });
    const denied = l.reserve({ opId: 'b', reviewId: 'r1', amountUsd: 0.6, scopes: scopes('r1') });
    expect(denied).toMatchObject({ ok: false, scope: 'review:r1' });
    if (!denied.ok) expect(denied.remainingUsd).toBeCloseTo(0.4, 6);
    expect(l.openReservations()).toHaveLength(1);
    // Refusal reserves nothing in the other scopes either.
    expect(l.usage('repo:acme/shop:2026-11')!.reservedUsd).toBeCloseTo(0.6, 6);
  });

  it('[BUDGET-002] the repository budget denies a review that fits its own budget', () => {
    const l = new BudgetLedger();
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.9, scopes: scopes('r1', 1, 1) });
    expect(l.reserve({ opId: 'b', reviewId: 'r2', amountUsd: 0.5, scopes: scopes('r2', 1, 1) })).toMatchObject({ ok: false, scope: 'repo:acme/shop:2026-11' });
  });

  it('[BUDGET-003] commits actual usage and releases the rest', () => {
    const l = new BudgetLedger();
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.05, scopes: scopes('r1') });
    const s = l.settle('a', 0.02);
    expect(s).toMatchObject({ ok: true, overrun: false });
    if (s.ok) {
      expect(s.committedUsd).toBeCloseTo(0.02, 6);
      expect(s.releasedUsd).toBeCloseTo(0.03, 6);
    }
    const u = l.usage('review:r1')!;
    expect(u.committedUsd).toBeCloseTo(0.02, 6);
    expect(u.reservedUsd).toBe(0);
    expect(u.remainingUsd).toBeCloseTo(0.98, 6);
  });

  it('[BUDGET-003] a failed or cancelled operation releases its reservation, and settling is idempotent', () => {
    const l = new BudgetLedger();
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.5, scopes: scopes('r1') });
    l.reserve({ opId: 'b', reviewId: 'r1', amountUsd: 0.3, scopes: scopes('r1') });
    l.settle('a', 0.1);
    l.settle('a', 0.1);
    expect(l.usage('review:r1')!.committedUsd).toBeCloseTo(0.1, 6);
    expect(l.releaseAll('r1')).toBe(1);
    expect(l.usage('review:r1')).toMatchObject({ reservedUsd: 0 });
    expect(l.settle('missing', 1)).toEqual({ ok: false, reason: 'unknown_operation' });
    expect(l.invariantHolds()).toBe(true);
  });

  it('[BUDGET-003] a retried reservation with the same operation id does not reserve twice', () => {
    const l = new BudgetLedger();
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.4, scopes: scopes('r1') });
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.4, scopes: scopes('r1') });
    expect(l.usage('review:r1')!.reservedUsd).toBeCloseTo(0.4, 6);
  });

  it('[BUDGET-003] records an overrun instead of hiding it', () => {
    const l = new BudgetLedger();
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.1, scopes: scopes('r1') });
    expect(l.settle('a', 0.25)).toMatchObject({ ok: true, overrun: true });
    expect(l.overruns()).toEqual([{ opId: 'a', reservedUsd: 0.1, actualUsd: 0.25 }]);
    expect(l.usage('review:r1')!.committedUsd).toBeCloseTo(0.25, 6);
  });

  it('[BUDGET-004] charges review, repository-month and installation-month scopes', () => {
    const budgets = RepoConfig.shape.budgets.parse({ perReviewUsd: 2, perRepositoryMonthlyUsd: 40, perInstallationMonthlyUsd: 100 });
    const now = Date.UTC(2026, 10, 30, 23, 59);
    expect(monthKey(now)).toBe('2026-11');
    expect(scopesFor({ reviewId: 'rev_1', repository: 'acme/shop', installationId: '42', nowMs: now, budgets })).toEqual([
      { scope: 'review:rev_1', limitUsd: 2 },
      { scope: 'repo:acme/shop:2026-11', limitUsd: 40 },
      { scope: 'installation:42:2026-11', limitUsd: 100 },
    ]);
    expect(monthKey(Date.UTC(2026, 11, 1))).toBe('2026-12');
    expect(budgets.limits).toMatchObject({ maxScenarios: 25, maxViewports: 2, maxDurationMinutes: 30 });
  });

  it('[BUDGET-005] two reviews racing for the last of a shared budget: exactly one wins', () => {
    const l = new BudgetLedger();
    const a = l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.7, scopes: scopes('r1', 1, 1) });
    const b = l.reserve({ opId: 'b', reviewId: 'r2', amountUsd: 0.7, scopes: scopes('r2', 1, 1) });
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(l.invariantHolds()).toBe(true);
  });

  it('survives a restart from its snapshot', () => {
    const l = new BudgetLedger();
    l.reserve({ opId: 'a', reviewId: 'r1', amountUsd: 0.4, scopes: scopes('r1') });
    const restored = new BudgetLedger(l.snapshot());
    expect(restored.usage('review:r1')!.reservedUsd).toBeCloseTo(0.4, 6);
    restored.settle('a', 0.1);
    expect(restored.usage('review:r1')!.committedUsd).toBeCloseTo(0.1, 6);
  });
});
