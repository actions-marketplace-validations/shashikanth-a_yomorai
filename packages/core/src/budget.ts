import type { Meter, PriceTable, RepoConfig, UsageEvent } from '@yomorai/schemas';
import { iso, type Clock, type IdGenerator } from './ports.ts';

/**
 * Budget ledger (BUDGET-001..005). Modelled in formal/budget/Budget.tla.
 *
 * Money is held as integer micro-dollars so that sums are exact. Every method
 * is synchronous, so a single-writer host gives serialized reservations per
 * budget scope without locks (BUDGET-005).
 */

export const MICRO = 1_000_000;
export const toMicro = (usd: number): number => Math.round(usd * MICRO);
export const toUsd = (micro: number): number => micro / MICRO;

export interface ScopeLimit {
  /** e.g. review:rev_1, repo:acme/shop:2026-11, installation:42:2026-11 */
  scope: string;
  limitUsd: number;
}

interface ScopeState {
  limit: number;
  committed: number;
}

interface Reservation {
  opId: string;
  reviewId: string;
  amount: number;
  scopes: string[];
  state: 'open' | 'settled';
  settled: number;
}

export interface LedgerState {
  scopes: Record<string, ScopeState>;
  reservations: Record<string, Reservation>;
  /** Operations whose actual cost exceeded what was reserved. Never silently absorbed. */
  overruns: { opId: string; reserved: number; actual: number }[];
}

export const emptyLedger = (): LedgerState => ({ scopes: {}, reservations: {}, overruns: [] });

export type ReserveResult = { ok: true; opId: string } | { ok: false; scope: string; remainingUsd: number; requestedUsd: number };

export class BudgetLedger {
  constructor(
    private state: LedgerState = emptyLedger(),
    private readonly onChange: (s: LedgerState) => void = () => {},
  ) {}

  snapshot(): LedgerState {
    return structuredClone(this.state);
  }

  private scope(limit: ScopeLimit): ScopeState {
    const s = (this.state.scopes[limit.scope] ??= { limit: toMicro(limit.limitUsd), committed: 0 });
    // A changed limit applies from the next reservation on.
    s.limit = toMicro(limit.limitUsd);
    return s;
  }

  private reservedIn(scope: string): number {
    let total = 0;
    for (const r of Object.values(this.state.reservations)) if (r.state === 'open' && r.scopes.includes(scope)) total += r.amount;
    return total;
  }

  /**
   * BUDGET-002: reserve the estimated maximum cost of one metered operation
   * against every applicable scope, atomically. If any scope cannot hold it,
   * nothing is reserved and the operation must not start.
   * Idempotent per `opId`, so a retried stage does not reserve twice.
   */
  reserve(input: { opId: string; reviewId: string; amountUsd: number; scopes: ScopeLimit[] }): ReserveResult {
    const existing = this.state.reservations[input.opId];
    if (existing) return { ok: true, opId: input.opId };
    const amount = Math.max(1, toMicro(input.amountUsd));
    for (const limit of input.scopes) {
      const s = this.scope(limit);
      const remaining = s.limit - s.committed - this.reservedIn(limit.scope);
      if (amount > remaining) {
        this.onChange(this.state);
        return { ok: false, scope: limit.scope, remainingUsd: toUsd(Math.max(0, remaining)), requestedUsd: toUsd(amount) };
      }
    }
    this.state.reservations[input.opId] = {
      opId: input.opId,
      reviewId: input.reviewId,
      amount,
      scopes: input.scopes.map((s) => s.scope),
      state: 'open',
      settled: 0,
    };
    this.onChange(this.state);
    return { ok: true, opId: input.opId };
  }

  /**
   * BUDGET-003: replace a reservation by actual usage and release the rest.
   * A failed or cancelled operation settles with what it really used, often 0.
   * Idempotent per `opId`.
   */
  settle(opId: string, actualUsd: number): { ok: true; committedUsd: number; releasedUsd: number; overrun: boolean } | { ok: false; reason: 'unknown_operation' } {
    const r = this.state.reservations[opId];
    if (!r) return { ok: false, reason: 'unknown_operation' };
    if (r.state === 'settled') return { ok: true, committedUsd: toUsd(r.settled), releasedUsd: toUsd(Math.max(0, r.amount - r.settled)), overrun: r.settled > r.amount };
    const actual = Math.max(0, toMicro(actualUsd));
    const overrun = actual > r.amount;
    // Money that was spent is recorded as spent, even past the reservation; the overrun is flagged.
    if (overrun) this.state.overruns.push({ opId, reserved: r.amount, actual });
    for (const scope of r.scopes) this.state.scopes[scope]!.committed += actual;
    r.state = 'settled';
    r.settled = actual;
    this.onChange(this.state);
    return { ok: true, committedUsd: toUsd(actual), releasedUsd: toUsd(Math.max(0, r.amount - actual)), overrun };
  }

  /** Release a reservation without usage. */
  release(opId: string): void {
    this.settle(opId, 0);
  }

  /** Settle every open reservation of a review at zero (cancellation, failure). */
  releaseAll(reviewId: string): number {
    let n = 0;
    for (const r of Object.values(this.state.reservations)) {
      if (r.reviewId === reviewId && r.state === 'open') {
        this.settle(r.opId, 0);
        n++;
      }
    }
    return n;
  }

  usage(scope: string): { limitUsd: number; committedUsd: number; reservedUsd: number; remainingUsd: number } | null {
    const s = this.state.scopes[scope];
    if (!s) return null;
    const reserved = this.reservedIn(scope);
    return { limitUsd: toUsd(s.limit), committedUsd: toUsd(s.committed), reservedUsd: toUsd(reserved), remainingUsd: toUsd(s.limit - s.committed - reserved) };
  }

  openReservations(reviewId?: string): { opId: string; reviewId: string; amountUsd: number }[] {
    return Object.values(this.state.reservations)
      .filter((r) => r.state === 'open' && (reviewId === undefined || r.reviewId === reviewId))
      .map((r) => ({ opId: r.opId, reviewId: r.reviewId, amountUsd: toUsd(r.amount) }));
  }

  /**
   * The invariant of the formal model, checked directly: in every scope,
   * committed plus reserved stays within the limit. Scopes charged by an
   * operation that overran its reservation are excluded and reported by overruns().
   */
  invariantHolds(): boolean {
    const excluded = new Set<string>();
    for (const o of this.state.overruns) for (const scope of this.state.reservations[o.opId]?.scopes ?? []) excluded.add(scope);
    return Object.entries(this.state.scopes).every(([name, s]) => excluded.has(name) || s.committed + this.reservedIn(name) <= s.limit);
  }

  overruns(): { opId: string; reservedUsd: number; actualUsd: number }[] {
    return this.state.overruns.map((o) => ({ opId: o.opId, reservedUsd: toUsd(o.reserved), actualUsd: toUsd(o.actual) }));
  }
}

/** Calendar-month key in UTC, e.g. 2026-11. */
export const monthKey = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

/** BUDGET-004: the scopes a metered operation of this review is charged against. */
export function scopesFor(input: { reviewId: string; repository: string; installationId: string; nowMs: number; budgets: RepoConfig['budgets'] }): ScopeLimit[] {
  const month = monthKey(input.nowMs);
  return [
    { scope: 'review:' + input.reviewId, limitUsd: input.budgets.perReviewUsd },
    { scope: 'repo:' + input.repository + ':' + month, limitUsd: input.budgets.perRepositoryMonthlyUsd },
    { scope: 'installation:' + input.installationId + ':' + month, limitUsd: input.budgets.perInstallationMonthlyUsd },
  ];
}

/**
 * Default prices. Checked on the date shown against the providers' pricing
 * pages (docs/research/providers.md); operators override them in configuration.
 */
export const DEFAULT_PRICES: PriceTable = {
  date: '2026-11-30',
  browserHourUsd: 0.09,
  perfRunnerHourUsd: 0.25,
  storageGbMonthUsd: 0.015,
  models: {
    '@cf/google/gemma-4-26b-a4b-it': { inputPerMTok: 0.1, outputPerMTok: 0.3 },
    'deepseek-flash': { inputPerMTok: 0.3, outputPerMTok: 1.2 },
    'deepseek-v4-pro': { inputPerMTok: 1.32, outputPerMTok: 3.96 },
  },
};

/** Price used for a model that has no entry: deliberately high, so an unknown model cannot look free. */
export const UNKNOWN_MODEL_PRICE = { inputPerMTok: 5, outputPerMTok: 15 };

export function unitPrice(prices: PriceTable, meter: Meter, subject: string): number {
  switch (meter) {
    case 'browser_seconds':
      return prices.browserHourUsd / 3600;
    case 'perf_runner_seconds':
      return prices.perfRunnerHourUsd / 3600;
    case 'storage_bytes':
      return prices.storageGbMonthUsd / 1e9;
    case 'model_input_tokens':
      return (prices.models[subject] ?? UNKNOWN_MODEL_PRICE).inputPerMTok / 1e6;
    case 'model_output_tokens':
      return (prices.models[subject] ?? UNKNOWN_MODEL_PRICE).outputPerMTok / 1e6;
  }
}

export const costOf = (prices: PriceTable, meter: Meter, subject: string, quantity: number): number => unitPrice(prices, meter, subject) * quantity;

export interface UsageLine {
  meter: Meter;
  subject: string;
  quantity: number;
}

/** BUDGET-001: turn measured usage into usage events with price and price-table date. */
export function usageEvents(input: { reviewId: string; lines: UsageLine[]; prices: PriceTable; clock: Clock; ids: IdGenerator }): UsageEvent[] {
  return input.lines
    .filter((l) => l.quantity > 0)
    .map((l) => {
      const price = unitPrice(input.prices, l.meter, l.subject);
      return {
        id: input.ids.next('use'),
        reviewId: input.reviewId,
        meter: l.meter,
        subject: l.subject,
        quantity: l.quantity,
        unitPriceUsd: price,
        priceTableDate: input.prices.date,
        costUsd: price * l.quantity,
        at: iso(input.clock.now()),
      };
    });
}
