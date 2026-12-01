/**
 * The gated alternative from design decision D4: Lighthouse driving a browser
 * that already exists somewhere else, over the DevTools protocol, instead of a
 * Chrome it launches itself.
 */
import lighthouse from 'lighthouse';
import type { PerformanceProvider } from '@yomorai/core';
import type { PerfMeasurement, PerfMetricName, PerfRun } from '@yomorai/schemas';
import { failedRun, lighthouseConfig, lighthouseVersion, loadPuppeteer, measureWithInteraction, runFromResult, settingsKey, type PuppeteerBrowser } from './lighthouse.ts';

/**
 * Stays false until `conformance` has passed against a real Browser Run
 * endpoint during deployment. That cannot be checked from this repository:
 * nothing documents Lighthouse working against that endpoint, so hosts must
 * not offer this provider while the flag is false.
 */
export const CDP_PROVIDER_ENABLED = false;

export interface CdpProviderOptions {
  /** WebSocket endpoint of the remote browser. */
  wsEndpoint: string;
  /** Headers for the WebSocket handshake, e.g. `Authorization`. */
  headers?: Record<string, string>;
  name?: string;
}

export function cdpPerformanceProvider(opts: CdpProviderOptions): PerformanceProvider {
  const name = opts.name ?? 'lighthouse-cdp';
  return {
    name,
    async measure(input) {
      const runs: PerfRun[] = [];
      for (let index = 0; index < input.runs; index++) {
        if (input.signal?.aborted) {
          runs.push(failedRun(index, 'the measurement was cancelled'));
          continue;
        }
        let browser: PuppeteerBrowser | null = null;
        let page: Awaited<ReturnType<PuppeteerBrowser['newPage']>> | null = null;
        try {
          browser = await (await loadPuppeteer()).connect({ browserWSEndpoint: opts.wsEndpoint, ...(opts.headers ? { headers: opts.headers } : {}), defaultViewport: null });
          page = await browser.newPage();
          if (input.interaction?.length) runs.push(await measureWithInteraction(page, input.url, input.formFactor, input.interaction, index));
          else runs.push(runFromResult(index, (await lighthouse(input.url, { output: 'json', logLevel: 'silent' }, lighthouseConfig(input.formFactor), page))?.lhr));
        } catch (error) {
          // An unreachable endpoint is a failed run with the provider's error (PERF-005), never a value.
          runs.push(failedRun(index, error));
        } finally {
          await page?.close().catch(() => {});
          await browser?.disconnect().catch(() => {});
        }
      }
      return {
        provider: name,
        lighthouseVersion: lighthouseVersion(),
        settingsKey: settingsKey(input.formFactor, input.interaction?.length ? 'navigation+timespan' : 'navigation'),
        formFactor: input.formFactor,
        runs,
      };
    },
  };
}

/* ------------------------------------------------------------ conformance */

export interface Tolerance {
  /** Allowed difference as a fraction of the reference median. */
  relative: number;
  /** Allowed difference in the metric's unit. The larger of the two applies. */
  absolute: number;
}

/**
 * How far the candidate's median may be from the reference's. Timings are in
 * milliseconds, sizes in bytes. Byte and request counts must agree almost
 * exactly: they do not depend on the machine.
 */
export const CONFORMANCE_TOLERANCES: Record<Exclude<PerfMetricName, 'inp'>, Tolerance> = {
  lcp: { relative: 0.15, absolute: 200 },
  fcp: { relative: 0.15, absolute: 200 },
  speedIndex: { relative: 0.2, absolute: 300 },
  tbt: { relative: 0.25, absolute: 100 },
  cls: { relative: 0, absolute: 0.02 },
  transferBytes: { relative: 0.02, absolute: 2048 },
  jsBytes: { relative: 0.02, absolute: 1024 },
  imageBytes: { relative: 0.02, absolute: 1024 },
  requestCount: { relative: 0, absolute: 1 },
};

export interface ConformanceRow {
  metric: PerfMetricName;
  reference: number | null;
  candidate: number | null;
  allowed: number | null;
  agrees: boolean;
}

export interface ConformanceResult {
  ok: boolean;
  url: string;
  reference: { provider: string; okRuns: number };
  candidate: { provider: string; okRuns: number };
  settingsMatch: boolean;
  metrics: ConformanceRow[];
  /** Why it did not pass, in words. Empty when `ok`. */
  reasons: string[];
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const medianOf = (m: PerfMeasurement, metric: PerfMetricName) =>
  median(
    m.runs
      .filter((r) => r.ok)
      .map((r) => r.metrics[metric])
      .filter((v): v is number => typeof v === 'number'),
  );

/** Compares two finished measurements of the same URL. */
export function compareMeasurements(url: string, reference: PerfMeasurement, candidate: PerfMeasurement, tolerances = CONFORMANCE_TOLERANCES): ConformanceResult {
  const reasons: string[] = [];
  const okRuns = (m: PerfMeasurement) => m.runs.filter((r) => r.ok).length;
  const settingsMatch = reference.settingsKey === candidate.settingsKey && reference.lighthouseVersion === candidate.lighthouseVersion && reference.formFactor === candidate.formFactor;
  if (!settingsMatch) reasons.push('the two providers measured under different settings');
  for (const [label, m] of [
    ['reference', reference],
    ['candidate', candidate],
  ] as const) {
    if (okRuns(m) === 0) reasons.push('the ' + label + ' provider (' + m.provider + ') had no successful run' + (m.runs[0]?.error ? ': ' + m.runs[0].error : ''));
  }
  const metrics = (Object.keys(tolerances) as (keyof typeof tolerances)[]).map((metric): ConformanceRow => {
    const a = medianOf(reference, metric);
    const b = medianOf(candidate, metric);
    if (a === null || b === null) {
      if (reasons.length === 0 || (okRuns(reference) > 0 && okRuns(candidate) > 0)) reasons.push(metric + ' is missing from ' + (a === null ? 'the reference' : 'the candidate'));
      return { metric, reference: a, candidate: b, allowed: null, agrees: false };
    }
    const allowed = Math.max(tolerances[metric].absolute, Math.abs(a) * tolerances[metric].relative);
    const agrees = Math.abs(a - b) <= allowed;
    if (!agrees) reasons.push(metric + ' differs by ' + Math.abs(a - b).toFixed(3) + ' (allowed ' + allowed.toFixed(3) + ')');
    return { metric, reference: a, candidate: b, allowed, agrees };
  });
  return {
    ok: reasons.length === 0,
    url,
    reference: { provider: reference.provider, okRuns: okRuns(reference) },
    candidate: { provider: candidate.provider, okRuns: okRuns(candidate) },
    settingsMatch,
    metrics,
    reasons: [...new Set(reasons)],
  };
}

/**
 * Measures one URL with both providers, runs interleaved, and reports whether
 * the candidate's medians agree with the reference's within the tolerances.
 */
export async function conformance(
  reference: PerformanceProvider,
  candidate: PerformanceProvider,
  url: string,
  opts: { formFactor?: 'desktop' | 'mobile'; runs?: number; tolerances?: typeof CONFORMANCE_TOLERANCES; signal?: AbortSignal } = {},
): Promise<ConformanceResult> {
  const formFactor = opts.formFactor ?? 'desktop';
  const total = opts.runs ?? 5;
  const collected: [PerfMeasurement | null, PerfMeasurement | null] = [null, null];
  for (let i = 0; i < total; i++) {
    for (const [slot, provider] of [
      [0, reference],
      [1, candidate],
    ] as const) {
      let m: PerfMeasurement;
      try {
        m = await provider.measure({ url, formFactor, runs: 1, ...(opts.signal ? { signal: opts.signal } : {}) });
      } catch (error) {
        m = {
          provider: provider.name,
          lighthouseVersion: collected[slot]?.lighthouseVersion ?? 'unknown',
          settingsKey: collected[slot]?.settingsKey ?? 'unknown',
          formFactor,
          runs: [failedRun(0, error)],
        };
      }
      const previous = collected[slot];
      const runs = m.runs.map((r, k) => ({ ...r, index: (previous?.runs.length ?? 0) + k }));
      // A provider that changes settings between runs is reported through the last key seen.
      collected[slot] = previous
        ? {
            ...previous,
            settingsKey: previous.settingsKey === 'unknown' || previous.settingsKey === m.settingsKey ? m.settingsKey : previous.settingsKey + '|' + m.settingsKey,
            lighthouseVersion: previous.lighthouseVersion === 'unknown' ? m.lighthouseVersion : previous.lighthouseVersion,
            runs: [...previous.runs, ...runs],
          }
        : { ...m, runs };
    }
  }
  return compareMeasurements(url, collected[0]!, collected[1]!, opts.tolerances);
}
