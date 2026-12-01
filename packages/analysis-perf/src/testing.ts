/** Small builders for tests. Not used by library code. */
import type { PerfMeasurement, PerfMetricName, RepoConfig } from '@yomorai/schemas';
import type { AnalysisContext, EvidenceRefs } from './observation.ts';

export const CONTEXT: AnalysisContext = { route: '/pricing', viewport: 'desktop-1440', scenarioId: 'perf-pricing', checkpoint: 'final' };
export const EVIDENCE: EvidenceRefs = { productionEvidence: ['lh-prod-1'], previewEvidence: ['lh-prev-1'] };
export const THRESHOLDS: RepoConfig['analysis']['performance']['thresholds'] = {
  lcpMs: 250,
  fcpMs: 200,
  tbtMs: 100,
  speedIndexMs: 300,
  inpMs: 50,
  cls: 0.03,
  bytesRatio: 0.05,
};

const BASE: Record<PerfMetricName, number | null> = {
  lcp: 1800,
  cls: 0.02,
  inp: null,
  fcp: 900,
  tbt: 120,
  speedIndex: 1500,
  transferBytes: 800_000,
  requestCount: 40,
  jsBytes: 300_000,
  imageBytes: 200_000,
};

/** A measurement whose runs take the base values, overridden per metric by a list with one value per run. */
export function measurement(perRun: Partial<Record<PerfMetricName, (number | null)[]>> = {}, over: Partial<PerfMeasurement> = {}, runs = 5): PerfMeasurement {
  return {
    provider: 'local-chromium',
    lighthouseVersion: '13.0.0',
    settingsKey: 'settings-a',
    formFactor: 'desktop',
    runs: Array.from({ length: runs }, (_, index) => {
      const metrics = { ...BASE };
      for (const [name, values] of Object.entries(perRun) as [PerfMetricName, (number | null)[]][]) metrics[name] = values[index] ?? null;
      return { index, ok: true, metrics, requestsByType: {} };
    }),
    ...over,
  };
}
