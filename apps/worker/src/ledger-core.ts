import { BudgetLedger, emptyLedger, type LedgerState, type ReserveResult, type ScopeLimit } from '@yomorai/core';
import type { ScopeUsage } from '@yomorai/api';
import type { SyncKv } from './kv.ts';

/**
 * The budget ledger of one installation with load-apply-save discipline
 * (BUDGET-005): the Durable Object that owns this handles one call at a time,
 * every call applies to the ledger synchronously, and the result is written
 * to durable storage before the call returns. Two reviews that race for the
 * last of a budget are therefore served in some order, and the second sees
 * what the first reserved.
 *
 * Storage layout (JSON): `scope:<name>`, `res:<opId>`, `overruns`.
 */
const SCOPE = 'scope:';
const RESERVATION = 'res:';
const OVERRUNS = 'overruns';

type Reservation = LedgerState['reservations'][string];

export class LedgerCore {
  private ledger: BudgetLedger;
  private readonly written = new Map<string, string>();

  constructor(private readonly kv: SyncKv) {
    const state = emptyLedger();
    for (const [key, value] of kv.list(SCOPE)) {
      state.scopes[key.slice(SCOPE.length)] = JSON.parse(value) as LedgerState['scopes'][string];
      this.written.set(key, value);
    }
    for (const [key, value] of kv.list(RESERVATION)) {
      state.reservations[key.slice(RESERVATION.length)] = JSON.parse(value) as Reservation;
      this.written.set(key, value);
    }
    const overruns = kv.get(OVERRUNS);
    if (overruns) {
      state.overruns = JSON.parse(overruns) as LedgerState['overruns'];
      this.written.set(OVERRUNS, overruns);
    }
    this.ledger = new BudgetLedger(state, (next) => this.persist(next));
  }

  private persist(state: LedgerState): void {
    const want = new Map<string, string>();
    for (const [name, scope] of Object.entries(state.scopes)) want.set(SCOPE + name, JSON.stringify(scope));
    for (const [opId, reservation] of Object.entries(state.reservations)) want.set(RESERVATION + opId, JSON.stringify(reservation));
    if (state.overruns.length) want.set(OVERRUNS, JSON.stringify(state.overruns));
    for (const [key, value] of want) {
      if (this.written.get(key) === value) continue;
      this.kv.put(key, value);
      this.written.set(key, value);
    }
    for (const key of [...this.written.keys()]) {
      if (want.has(key)) continue;
      this.kv.delete(key);
      this.written.delete(key);
    }
  }

  reserve(input: { opId: string; reviewId: string; amountUsd: number; scopes: ScopeLimit[] }): ReserveResult {
    return this.ledger.reserve(input);
  }

  settle(opId: string, actualUsd: number): void {
    this.ledger.settle(opId, actualUsd);
  }

  releaseAll(reviewId: string): number {
    return this.ledger.releaseAll(reviewId);
  }

  usage(scopes: string[]): Record<string, ScopeUsage | null> {
    return Object.fromEntries(scopes.map((scope) => [scope, this.ledger.usage(scope)]));
  }

  /**
   * A review has ended: release what it still holds and drop its settled
   * reservations, which only served to make retried settlements idempotent.
   * What was spent stays in the scopes. Reservations that overran are kept,
   * because the ledger's invariant check refers to them.
   */
  closeReview(reviewId: string): void {
    this.ledger.releaseAll(reviewId);
    const state = this.ledger.snapshot();
    const overran = new Set(state.overruns.map((o) => o.opId));
    let dropped = false;
    for (const [opId, reservation] of Object.entries(state.reservations)) {
      if (reservation.reviewId !== reviewId || reservation.state !== 'settled' || overran.has(opId)) continue;
      delete state.reservations[opId];
      dropped = true;
    }
    if (!dropped) return;
    this.ledger = new BudgetLedger(state, (next) => this.persist(next));
    this.persist(state);
  }

  invariantHolds(): boolean {
    return this.ledger.invariantHolds();
  }
}
