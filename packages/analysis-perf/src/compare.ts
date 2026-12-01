import type { Observation, PerfComparison, PerfComparisonVerdict, PerfMeasurement, PerfMetricName, RepoConfig } from '@yomorai/schemas';
import { toObservations } from './observation.ts';
import type { AnalysisContext, AnalysisGap, EvidenceRefs, ObservationDraft } from './observation.ts';

/** `AnalysisConfig['performance']['thresholds']`. */
export type PerfThresholds = RepoConfig['analysis']['performance']['thresholds'];

export const PERF_METRICS: PerfMetricName[] = ['lcp', 'cls', 'inp', 'fcp', 'tbt', 'speedIndex', 'transferBytes', 'requestCount', 'jsBytes', 'imageBytes'];
const UNIT: Record<PerfMetricName, string> = {
  lcp: 'ms',
  fcp: 'ms',
  tbt: 'ms',
  speedIndex: 'ms',
  inp: 'ms',
  cls: '',
  transferBytes: 'bytes',
  jsBytes: 'bytes',
  imageBytes: 'bytes',
  requestCount: 'requests',
};
const RELATIVE = new Set<PerfMetricName>(['transferBytes', 'jsBytes', 'imageBytes', 'requestCount']);

type Stats = PerfComparison['metrics'][number]['production'];
type MetricRow = PerfComparison['metrics'][number];

const quantile = (sorted: number[], q: number): number => {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return (sorted[lo] ?? 0) + ((sorted[hi] ?? 0) - (sorted[lo] ?? 0)) * (at - lo);
};

/**
 * Median and run-to-run spread of one metric over the successful runs. Spread
 * is the interquartile range with five or more values, the full range with two
 * to four, and unknown (null) with fewer than two.
 */
export function metricStats(measurement: PerfMeasurement | null, metric: PerfMetricName): Stats {
  const values = (measurement?.runs ?? []).filter((r) => r.ok).map((r) => r.metrics[metric] ?? null);
  const present = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (present.length === 0) return { median: null, spread: null, values };
  const spread = present.length >= 5 ? quantile(present, 0.75) - quantile(present, 0.25) : present.length >= 2 ? (present[present.length - 1] ?? 0) - (present[0] ?? 0) : null;
  return { median: quantile(present, 0.5), spread, values };
}

function absoluteThreshold(metric: PerfMetricName, thresholds: PerfThresholds, productionMedian: number): number {
  switch (metric) {
    case 'lcp':
      return thresholds.lcpMs;
    case 'fcp':
      return thresholds.fcpMs;
    case 'tbt':
      return thresholds.tbtMs;
    case 'speedIndex':
      return thresholds.speedIndexMs;
    case 'inp':
      return thresholds.inpMs;
    case 'cls':
      return thresholds.cls;
    default:
      return thresholds.bytesRatio * Math.abs(productionMedian);
  }
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000);
const okRuns = (m: PerfMeasurement | null): number => (m?.runs ?? []).filter((r) => r.ok).length;

export interface ComparePerformanceInput {
  production: PerfMeasurement | null;
  preview: PerfMeasurement | null;
  route: string;
  thresholds: PerfThresholds;
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

export interface ComparePerformanceResult {
  comparison: PerfComparison;
  observations: Observation[];
  gaps: AnalysisGap[];
}

/**
 * PERF-002..004: compares medians per metric and reports a change only when it
 * exceeds both the configured threshold and the larger run-to-run spread.
 * Missing, failed or differently configured measurements are `incomparable`
 * and produce no observation.
 */
export function comparePerformance(input: ComparePerformanceInput): ComparePerformanceResult {
  const { production, preview, thresholds } = input;
  const gaps: AnalysisGap[] = [];
  let blocker: string | null = null;

  for (const [environment, m] of [
    ['production', production],
    ['preview', preview],
  ] as const) {
    if (!m) gaps.push({ kind: 'lighthouse', environment, reason: `${environment} performance measurement is missing` });
    else if (okRuns(m) === 0) {
      const error = m.runs.find((r) => r.error)?.error;
      gaps.push({ kind: 'lighthouse', environment, reason: `${environment} performance measurement has no successful run${error ? `: ${error}` : ''}` });
    }
  }
  if (gaps.length > 0) blocker = gaps.map((g) => g.reason).join('; ');
  else if (production && preview) {
    const mismatch = (['settingsKey', 'formFactor', 'lighthouseVersion'] as const).filter((k) => production[k] !== preview[k]);
    if (mismatch.length > 0) {
      blocker = `measured under different settings (${mismatch.map((k) => `${k}: ${production[k]} vs ${preview[k]}`).join(', ')})`;
      gaps.push({ kind: 'lighthouse', environment: 'preview', reason: `production and preview were ${blocker}` });
    }
  }

  const drafts: ObservationDraft[] = [];
  const metrics: MetricRow[] = PERF_METRICS.map((metric) => {
    const prod = metricStats(production, metric);
    const prev = metricStats(preview, metric);
    const row = (verdict: PerfComparisonVerdict, reason: string, delta: number | null = null, threshold: number | null = null): MetricRow => ({
      metric,
      production: prod,
      preview: prev,
      delta,
      threshold,
      verdict,
      reason,
    });

    if (blocker !== null) return row('incomparable', blocker);
    if (prod.median === null || prev.median === null) {
      const where = [prod.median === null ? 'production' : '', prev.median === null ? 'preview' : ''].filter(Boolean).join(' and ');
      return metric === 'inp'
        ? row('not_measured', `INP needs an interaction-driven measurement; none was collected in ${where}`)
        : row('incomparable', `${metric} was not produced by any successful run in ${where}`);
    }

    const delta = prev.median - prod.median;
    const threshold = absoluteThreshold(metric, thresholds, prod.median);
    const noiseKnown = prod.spread !== null && prev.spread !== null;
    const spread = Math.max(prod.spread ?? 0, prev.spread ?? 0);
    const size = Math.abs(delta);
    const unit = UNIT[metric] ? ` ${UNIT[metric]}` : '';
    if (size <= threshold) return row('within_noise', `change of ${fmt(delta)}${unit} does not exceed the threshold of ${fmt(threshold)}${unit}`, delta, threshold);
    if (size <= spread) return row('within_noise', `change of ${fmt(delta)}${unit} does not exceed the run-to-run spread of ${fmt(spread)}${unit}`, delta, threshold);

    const regression = delta > 0;
    const caveat = noiseKnown ? '' : '; only one run in an environment, so run-to-run spread is unknown';
    const reason = `median changed by ${fmt(delta)}${unit}, beyond the threshold of ${fmt(threshold)}${unit} and the run-to-run spread of ${fmt(spread)}${unit}${caveat}`;
    drafts.push({
      category: 'performance',
      kind: regression ? 'perf_regression' : 'perf_improvement',
      severityHint: !regression ? 'info' : RELATIVE.has(metric) ? 'low' : size >= 2 * threshold && threshold > 0 ? 'high' : 'medium',
      // Without a spread estimate the change is not proven to be beyond noise.
      deterministicFailure: regression && noiseKnown,
      completeness: noiseKnown ? 1 : 0.5,
      summary: `${metric} ${regression ? 'regressed' : 'improved'} on ${input.route}: ${fmt(prod.median)}${unit} → ${fmt(prev.median)}${unit} (${reason})`,
      facts: {
        metric,
        unit: UNIT[metric],
        route: input.route,
        productionMedian: prod.median,
        previewMedian: prev.median,
        productionSpread: prod.spread,
        previewSpread: prev.spread,
        productionValues: prod.values,
        previewValues: prev.values,
        delta,
        threshold,
        ...(RELATIVE.has(metric) ? { thresholdRatio: thresholds.bytesRatio } : {}),
        formFactor: preview?.formFactor,
        provider: preview?.provider,
        lighthouseVersion: preview?.lighthouseVersion,
      },
    });
    return row(regression ? 'regression' : 'improvement', reason, delta, threshold);
  });

  const source = production ?? preview;
  return {
    comparison: { route: input.route, formFactor: source?.formFactor ?? 'desktop', provider: source?.provider ?? 'unknown', metrics },
    observations: toObservations(drafts, input.context, input.evidence, input.idPrefix),
    gaps,
  };
}
