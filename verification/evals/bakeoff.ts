/**
 * The model bake-off (VERIFY-015): every candidate model and effort of the versioned candidate list is run
 * over the replay set; the report gives per-class precision and recall after the gate, the invalid-JSON
 * rate, the invented-evidence rate, p50 and p95 latency and the cost per review at the dated price table.
 * A default profile changes only with a report in which that candidate meets the nightly thresholds.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertPriced, modelCallMicros, PRICE_TABLE } from '@yomorai/core';
import type { ModelProvider } from '@yomorai/core';
import { effortsFor } from '@yomorai/schemas';
import type { CapturedVariant } from './capture-replay.ts';
import { REPLAY_DIR, runReplay, thresholdFailures, type ReplayMetrics, type Thresholds } from './replay.ts';

export interface CandidateList {
  version: string;
  dataset: string;
  callSites: Record<string, { model: string; efforts: string[] }[]>;
}

export const loadCandidates = (dir = REPLAY_DIR): CandidateList => JSON.parse(readFileSync(join(dir, 'candidates.json'), 'utf8')) as CandidateList;

/** The candidate list is valid only if every model is documented, priced, offers each effort, and none is gpt-oss. */
export function candidateListProblems(list: CandidateList): string[] {
  const out: string[] = [];
  for (const [site, models] of Object.entries(list.callSites)) {
    for (const c of models) {
      if (/gpt-oss/i.test(c.model)) out.push(site + ': ' + c.model + ' is excluded');
      try {
        assertPriced(PRICE_TABLE, 'workers-ai', c.model);
      } catch {
        out.push(site + ': ' + c.model + ' has no price');
      }
      for (const e of c.efforts) if (!effortsFor(c.model).includes(e)) out.push(site + ': ' + c.model + ' documents no effort ' + e);
    }
  }
  return out;
}

export interface BakeoffEntry {
  callSite: string;
  model: string;
  effort: string;
  status: 'measured' | 'skipped';
  reason?: string;
  metrics?: ReplayMetrics;
  invalidJsonRate?: number | null;
  costPerReviewMicros?: number;
  failures?: string[];
  passes: boolean;
}

export interface BakeoffReport {
  generatedAt: string;
  dataset: string;
  candidates: string;
  priceTable: { version: string; date: string };
  entries: BakeoffEntry[];
}

/** Run the bake-off. `providerFor` returns a live provider for a model, or a reason it cannot (no credentials). */
export async function runBakeoff(input: {
  set: CapturedVariant[];
  candidates: CandidateList;
  thresholds: Thresholds;
  providerFor: (model: string) => ModelProvider | { skipped: string };
  callSites?: string[];
  now?: () => Date;
}): Promise<BakeoffReport> {
  const entries: BakeoffEntry[] = [];
  for (const [site, models] of Object.entries(input.candidates.callSites)) {
    if (input.callSites && !input.callSites.includes(site)) continue;
    for (const c of models) {
      for (const effort of c.efforts) {
        const provider = input.providerFor(c.model);
        if ('skipped' in provider) {
          entries.push({ callSite: site, model: c.model, effort, status: 'skipped', reason: provider.skipped, passes: false });
          continue;
        }
        const metrics = await runReplay(input.set, provider, { callSite: site, effort, maxOutputTokens: 2000, temperature: 0, structuredOutput: 'json_schema', timeoutMs: 120_000, retries: 1 });
        entries.push(entryOf(site, c.model, effort, metrics, input.thresholds, provider.provider));
      }
    }
  }
  return {
    generatedAt: (input.now ?? (() => new Date()))().toISOString(),
    dataset: input.candidates.dataset,
    candidates: input.candidates.version,
    priceTable: { version: PRICE_TABLE.version, date: PRICE_TABLE.date },
    entries,
  };
}

export function entryOf(callSite: string, model: string, effort: string, metrics: ReplayMetrics, thresholds: Thresholds, provider = 'workers-ai'): BakeoffEntry {
  const reviews = 8;
  const price = provider === 'scripted' ? { inputPerMTokMicros: 0, outputPerMTokMicros: 0, source: '' } : assertPriced(PRICE_TABLE, provider, model);
  const failures = thresholdFailures(metrics, thresholds);
  return {
    callSite,
    model,
    effort,
    status: 'measured',
    metrics,
    invalidJsonRate: metrics.firstTrySchemaValidity === null ? null : 1 - metrics.firstTrySchemaValidity,
    costPerReviewMicros: Math.ceil(modelCallMicros(price, { input: metrics.usage.inputTokens, cachedInput: 0, output: metrics.usage.outputTokens, reasoning: 0 }) / reviews),
    failures,
    passes: failures.length === 0,
  };
}

/** VERIFY-015: a default may change to a candidate only with a report in which it was measured and passed. */
export function assertMayBecomeDefault(report: BakeoffReport, callSite: string, model: string, effort: string): void {
  const entry = report.entries.find((e) => e.callSite === callSite && e.model === model && e.effort === effort);
  if (!entry) throw new Error(model + ' (' + effort + ') was not part of the bake-off for ' + callSite);
  if (entry.status !== 'measured') throw new Error(model + ' (' + effort + ') was not measured: ' + (entry.reason ?? 'skipped'));
  if (!entry.passes) throw new Error(model + ' (' + effort + ') fails the thresholds: ' + (entry.failures ?? []).join('; '));
}
