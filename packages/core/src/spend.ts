import { SPEND_NOTICE, type SpendEntry, type SpendEntryInput, type SpendView } from '@yomorai/schemas';
import type { MetadataStore } from './io.ts';
import { PRICE_TABLE, type PriceBook } from './pricing.ts';

/**
 * Spend views (BUDGET-008), computed from the ledger (BUDGET-006) alone. Each view names the price table
 * and states that the amounts are estimates. A ledger that fails audit verification is reported as
 * unverified, never silently totalled.
 */

const add = (m: Record<string, number>, k: string, v: number) => void (m[k] = (m[k] ?? 0) + v);

export function summarizeSpend(entries: readonly SpendEntry[]): SpendView['totals'] {
  const totals: SpendView['totals'] = { totalMicros: 0, byCategory: {}, byModel: {}, byStage: {}, entries: entries.length };
  for (const e of entries) {
    totals.totalMicros += e.costMicros;
    add(totals.byCategory, e.category, e.costMicros);
    if (e.model) add(totals.byModel, e.model, e.costMicros);
    add(totals.byStage, e.stage ?? 'none', e.costMicros);
  }
  return totals;
}

export function spendView(input: { scope: SpendView['scope']; entries: readonly SpendEntry[]; verified: boolean; book?: Pick<PriceBook, 'version' | 'date'> }): SpendView {
  const book = input.book ?? PRICE_TABLE;
  const byDay: Record<string, number> = {};
  const byMonth: Record<string, number> = {};
  for (const e of input.entries) {
    add(byDay, e.at.slice(0, 10), e.costMicros);
    add(byMonth, e.at.slice(0, 7), e.costMicros);
  }
  const versions = [...new Set(input.entries.map((e) => e.priceTableVersion))];
  return {
    scope: input.scope,
    totals: summarizeSpend(input.entries),
    byDay: input.scope.kind === 'review' ? {} : byDay,
    byMonth: input.scope.kind === 'review' ? {} : byMonth,
    modelCalls:
      input.scope.kind === 'review'
        ? input.entries
            .filter((e) => e.category === 'model')
            .map((e) => ({
              id: e.id,
              stage: e.stage,
              purpose: e.purpose,
              provider: e.provider,
              model: e.model,
              effort: e.effort,
              tokens: e.tokens,
              latencyMs: e.latencyMs,
              status: e.status,
              cached: e.cached,
              costMicros: e.costMicros,
            }))
        : [],
    // The entries say which table priced them; a view over several tables names them all.
    priceTable: { version: versions.length ? versions.join(', ') : book.version, date: book.date },
    verified: input.verified,
    notice: SPEND_NOTICE,
  };
}

/** A spend view straight from the store, verified against the ledger's hash chain. */
export async function readSpendView(store: Pick<MetadataStore, 'listSpend' | 'verifySpend'>, scope: SpendView['scope'], book?: Pick<PriceBook, 'version' | 'date'>): Promise<SpendView> {
  const filter = scope.kind === 'review' ? { reviewId: scope.id } : scope.kind === 'repository' ? { repository: scope.id } : { installationId: scope.id };
  const entries = await store.listSpend({ ...filter, ...(scope.period ? { period: scope.period } : {}) });
  const verified = (await store.verifySpend()).ok;
  return spendView({ scope, entries, verified, ...(book ? { book } : {}) });
}

/**
 * BUDGET-006: record an operation's ledger entries, then settle its reservation with exactly their sum,
 * so that a review's settled total always equals the sum of its entries.
 */
export async function settleOperation(
  ports: { store: Pick<MetadataStore, 'appendSpend'>; ledger: { settle(opId: string, actualUsd: number): Promise<unknown> } },
  opId: string,
  entries: SpendEntryInput[],
): Promise<number> {
  if (entries.some((e) => e.opId !== opId)) throw new Error('every entry of an operation carries its operation id');
  await ports.store.appendSpend(entries);
  const micros = entries.reduce((n, e) => n + e.costMicros, 0);
  await ports.ledger.settle(opId, micros / 1_000_000);
  return micros;
}

/** "$0.012345" style, for terminals and comments. */
export const formatMicros = (micros: number): string => '$' + (micros / 1_000_000).toFixed(micros < 10_000 ? 6 : 4);
