import { describe, expect, it } from 'vitest';
import { Observation, PerfComparison } from '@yomorai/schemas';
import { comparePerformance, metricStats } from './compare.ts';
import { CONTEXT, EVIDENCE, THRESHOLDS, measurement } from './testing.ts';

const run = (production: Parameters<typeof comparePerformance>[0]['production'], preview: Parameters<typeof comparePerformance>[0]['preview']) =>
  comparePerformance({ production, preview, route: '/pricing', thresholds: THRESHOLDS, context: CONTEXT, evidence: EVIDENCE, idPrefix: 'perf' });
const verdict = (r: ReturnType<typeof run>, metric: string) => r.comparison.metrics.find((m) => m.metric === metric)!;

describe('comparePerformance', () => {
  it('[PERF-003] uses the median and the interquartile range of five or more runs, the range of fewer', () => {
    expect(metricStats(measurement({ lcp: [1000, 5000, 1200, 1100, 1300] }), 'lcp')).toEqual({ median: 1200, spread: 200, values: [1000, 5000, 1200, 1100, 1300] });
    expect(metricStats(measurement({ lcp: [1000, 1400, 1100] }, {}, 3), 'lcp')).toMatchObject({ median: 1100, spread: 400 });
    expect(metricStats(measurement({ lcp: [1000] }, {}, 1), 'lcp')).toMatchObject({ median: 1000, spread: null });
  });

  it('[PERF-003] reports a regression only beyond both the threshold and the run-to-run spread', () => {
    const r = run(measurement({ lcp: [1780, 1800, 1790, 1810, 1800] }), measurement({ lcp: [2390, 2400, 2410, 2400, 2420] }));
    const lcp = verdict(r, 'lcp');
    expect(lcp).toMatchObject({ verdict: 'regression', delta: 600, threshold: 250 });
    expect(r.observations.map((o) => o.kind)).toEqual(['perf_regression']);
    const o = r.observations[0]!;
    expect(o).toMatchObject({ id: 'perf-1', category: 'performance', deterministicFailure: true, severityHint: 'high', completeness: 1 });
    expect(o.facts).toMatchObject({ metric: 'lcp', productionMedian: 1800, previewMedian: 2400, delta: 600, threshold: 250, productionSpread: 10, previewSpread: 10 });
    expect(Observation.parse(o)).toEqual(o);
    expect(PerfComparison.parse(r.comparison)).toEqual(r.comparison);
  });

  it('[PERF-003] calls a small change within noise', () => {
    const r = run(measurement({ lcp: [1700, 1800, 1750, 2000, 1900] }), measurement({ lcp: [1780, 1880, 1830, 2080, 1980] }));
    expect(verdict(r, 'lcp')).toMatchObject({ verdict: 'within_noise', delta: 80 });
    expect(r.observations).toEqual([]);
  });

  it('[PERF-003] calls a change beyond the threshold but inside the spread within noise', () => {
    const r = run(measurement({ lcp: [1500, 1650, 1800, 2100, 2300] }), measurement({ lcp: [1900, 2000, 2200, 2500, 2700] }));
    const lcp = verdict(r, 'lcp');
    expect(lcp).toMatchObject({ verdict: 'within_noise', delta: 400, threshold: 250 });
    expect(lcp.reason).toContain('run-to-run spread');
    expect(r.observations).toEqual([]);
  });

  it('[PERF-003] reports improvements as information and uses a relative threshold for sizes', () => {
    const r = run(measurement(), measurement({ jsBytes: [250_000, 250_000, 250_000, 250_000, 250_000], transferBytes: [820_000, 820_000, 820_000, 820_000, 820_000] }));
    expect(verdict(r, 'jsBytes')).toMatchObject({ verdict: 'improvement', delta: -50_000, threshold: 15_000 });
    expect(verdict(r, 'transferBytes')).toMatchObject({ verdict: 'within_noise', threshold: 40_000 });
    expect(r.observations.map((o) => [o.kind, o.severityHint, o.deterministicFailure])).toEqual([['perf_improvement', 'info', false]]);
  });

  it('[PERF-003] does not call a single-run change proven beyond noise', () => {
    const r = run(measurement({ lcp: [1800] }, {}, 1), measurement({ lcp: [2600] }, {}, 1));
    expect(verdict(r, 'lcp').verdict).toBe('regression');
    expect(r.observations[0]).toMatchObject({ kind: 'perf_regression', deterministicFailure: false, completeness: 0.5 });
  });

  it('[PERF-002] reports INP as not_measured when no run collected it, never as a number', () => {
    const r = run(measurement(), measurement());
    expect(verdict(r, 'inp')).toMatchObject({ verdict: 'not_measured', delta: null, production: { median: null }, preview: { median: null } });
    const measured = run(measurement({ inp: [100, 110, 105, 100, 108] }), measurement({ inp: [240, 250, 245, 250, 248] }));
    expect(verdict(measured, 'inp').verdict).toBe('regression');
  });

  it('[PERF-004] makes every metric incomparable when preview measurement failed', () => {
    const failed = measurement({}, { runs: [{ index: 0, ok: false, error: 'Lighthouse timed out', metrics: measurement().runs[0]!.metrics, requestsByType: {} }] });
    for (const preview of [null, failed]) {
      const r = run(measurement(), preview);
      expect(r.comparison.metrics).toHaveLength(10);
      expect(r.comparison.metrics.every((m) => m.verdict === 'incomparable' && m.delta === null)).toBe(true);
      expect(r.observations).toEqual([]);
      expect(r.gaps).toEqual([{ kind: 'lighthouse', environment: 'preview', reason: expect.any(String) }]);
    }
  });

  it('[PERF-004] makes every metric incomparable when settings, form factor or Lighthouse version differ', () => {
    const slower = { lcp: [3000, 3000, 3000, 3000, 3000] };
    for (const over of [{ settingsKey: 'settings-b' }, { formFactor: 'mobile' as const }, { lighthouseVersion: '12.0.0' }]) {
      const r = run(measurement(), measurement(slower, over));
      expect(r.comparison.metrics.every((m) => m.verdict === 'incomparable')).toBe(true);
      expect(r.observations).toEqual([]);
    }
  });

  it('[PERF-004] makes a single metric incomparable when one side never produced it', () => {
    const r = run(measurement(), measurement({ tbt: [null, null, null, null, null], lcp: [2600, 2600, 2600, 2600, 2600] }));
    expect(verdict(r, 'tbt').verdict).toBe('incomparable');
    expect(verdict(r, 'lcp').verdict).toBe('regression');
    expect(r.observations.map((o) => o.facts.metric)).toEqual(['lcp']);
  });
});
