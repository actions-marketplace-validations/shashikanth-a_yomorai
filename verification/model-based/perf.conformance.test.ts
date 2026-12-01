import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PerfMeasurement, PerfMetricName } from '@yomorai/schemas';
import { comparePerformance, PERF_METRICS } from '../../packages/analysis-perf/src/compare.ts';
import { CONTEXT, EVIDENCE, THRESHOLDS } from '../../packages/analysis-perf/src/testing.ts';
import { perfVerdictAllowed } from './models.ts';

/**
 * PERF-004 against the real comparison: whatever the numbers, a measurement
 * pair with a missing, failed or differently configured side never yields a
 * regression or an improvement, and a metric one side never produced is never
 * judged. `perfVerdictAllowed` is the transcription of IncomparableNoPerfVerdict.
 */

const METRIC_VALUE: Record<PerfMetricName, fc.Arbitrary<number>> = {
  lcp: fc.integer({ min: 200, max: 9000 }),
  fcp: fc.integer({ min: 100, max: 6000 }),
  tbt: fc.integer({ min: 0, max: 3000 }),
  speedIndex: fc.integer({ min: 200, max: 9000 }),
  inp: fc.integer({ min: 10, max: 900 }),
  cls: fc.double({ min: 0, max: 1, noNaN: true }),
  transferBytes: fc.integer({ min: 1_000, max: 5_000_000 }),
  requestCount: fc.integer({ min: 1, max: 300 }),
  jsBytes: fc.integer({ min: 0, max: 3_000_000 }),
  imageBytes: fc.integer({ min: 0, max: 3_000_000 }),
};

const metrics = fc.record(Object.fromEntries(PERF_METRICS.map((m) => [m, fc.option(METRIC_VALUE[m], { freq: 8 })])) as { [K in PerfMetricName]: fc.Arbitrary<number | null> });

const settings = { provider: 'local-chromium', lighthouseVersion: '13.0.0', settingsKey: 'settings-a', formFactor: 'desktop' as const };

const measurementArb: fc.Arbitrary<PerfMeasurement> = fc
  .array(fc.record({ ok: fc.boolean(), metrics, error: fc.constantFrom('Lighthouse timed out', 'NO_FCP: blank page', 'net::ERR_CONNECTION_REFUSED') }), { minLength: 1, maxLength: 6 })
  .map((runs) => ({
    ...settings,
    runs: runs.map((r, index) => (r.ok ? { index, ok: true, metrics: r.metrics, requestsByType: {} } : { index, ok: false, error: r.error, metrics: r.metrics, requestsByType: {} })),
  }));

const okMeasurementArb: fc.Arbitrary<PerfMeasurement> = fc
  .array(metrics, { minLength: 1, maxLength: 6 })
  .map((runs) => ({ ...settings, runs: runs.map((m, index) => ({ index, ok: true, metrics: m, requestsByType: {} })) }));

/** Ways one side can be unusable. */
type Breakage = 'missing' | 'all_failed' | 'settingsKey' | 'formFactor' | 'lighthouseVersion';
const breakageArb = fc.constantFrom<Breakage>('missing', 'all_failed', 'settingsKey', 'formFactor', 'lighthouseVersion');

function breakSide(m: PerfMeasurement, how: Breakage): PerfMeasurement | null {
  switch (how) {
    case 'missing':
      return null;
    case 'all_failed':
      return { ...m, runs: m.runs.map((r) => ({ ...r, ok: false, error: r.error ?? 'Lighthouse timed out' })) };
    case 'settingsKey':
      return { ...m, settingsKey: 'settings-b' };
    case 'formFactor':
      return { ...m, formFactor: 'mobile' };
    case 'lighthouseVersion':
      return { ...m, lighthouseVersion: '12.8.2' };
  }
}

const compare = (production: PerfMeasurement | null, preview: PerfMeasurement | null) =>
  comparePerformance({ production, preview, route: '/pricing', thresholds: THRESHOLDS, context: CONTEXT, evidence: EVIDENCE, idPrefix: 'perf' });

describe('performance comparison conformance', () => {
  it('[PERF-004] a pair with a missing, failed or differently configured side never yields regression or improvement', () => {
    fc.assert(
      fc.property(okMeasurementArb, okMeasurementArb, breakageArb, fc.constantFrom('production', 'preview', 'both'), (prod, prev, how, side) => {
        // Changing the settings of both sides alike leaves them comparable, so a settings breakage applies to one side.
        const settingsOnly = how !== 'missing' && how !== 'all_failed';
        const production = side === 'preview' || (side === 'both' && settingsOnly) ? prod : breakSide(prod, how);
        const preview = side === 'production' ? prev : breakSide(prev, how);
        const r = compare(production, preview);
        expect(r.comparison.metrics.map((m) => m.metric)).toEqual(PERF_METRICS);
        for (const row of r.comparison.metrics) {
          expect(perfVerdictAllowed(false, row.verdict as 'incomparable'), `${row.metric}: ${row.verdict}`).toBe(true);
          expect(row.delta).toBeNull();
        }
        expect(r.observations).toEqual([]);
        expect(r.gaps.length).toBeGreaterThan(0);
      }),
      { numRuns: 2000 },
    );
  });

  it('[PERF-004] a metric that either side never produced in a successful run is never judged, whatever its runs contained', () => {
    fc.assert(
      fc.property(measurementArb, measurementArb, (production, preview) => {
        const r = compare(production, preview);
        for (const row of r.comparison.metrics) {
          const judged = row.verdict === 'regression' || row.verdict === 'improvement' || row.verdict === 'within_noise';
          const produced = (m: PerfMeasurement) => m.runs.some((x) => x.ok && x.metrics[row.metric as PerfMetricName] !== null);
          if (!produced(production) || !produced(preview)) {
            expect(judged, `${row.metric} was judged ${row.verdict}`).toBe(false);
            expect(r.observations.some((o) => o.facts.metric === row.metric)).toBe(false);
          }
        }
        // Every observation is backed by a judged row of the same metric.
        for (const o of r.observations) {
          const row = r.comparison.metrics.find((m) => m.metric === o.facts.metric)!;
          expect(['regression', 'improvement']).toContain(row.verdict);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('[PERF-004] the property is not vacuous: comparable pairs with a large change do produce verdicts', () => {
    let judged = 0;
    fc.assert(
      fc.property(fc.integer({ min: 500, max: 3000 }), fc.integer({ min: 1500, max: 4000 }), (base, change) => {
        const one = (lcp: number): PerfMeasurement => ({
          ...settings,
          runs: [0, 1, 2].map((index) => ({
            index,
            ok: true,
            metrics: { lcp, cls: 0, inp: null, fcp: 900, tbt: 100, speedIndex: 1500, transferBytes: 800_000, requestCount: 40, jsBytes: 300_000, imageBytes: 200_000 },
            requestsByType: {},
          })),
        });
        const r = compare(one(base), one(base + change));
        const lcp = r.comparison.metrics.find((m) => m.metric === 'lcp')!;
        expect(perfVerdictAllowed(true, lcp.verdict as 'regression')).toBe(true);
        if (lcp.verdict === 'regression') judged++;
      }),
      { numRuns: 200 },
    );
    expect(judged).toBe(200);
  });
});
