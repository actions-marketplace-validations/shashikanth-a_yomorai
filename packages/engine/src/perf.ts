import type { PerformanceProvider } from '@yomorai/core';
import type { PerfMeasurement, ReviewReport } from '@yomorai/schemas';

type MeasureInput = Parameters<PerformanceProvider['measure']>[0];
type CategoryStatus = ReviewReport['categories'][string];

export interface PerfAttempt {
  /** What the provider returned, or null when it could not be used at all. */
  measurement: PerfMeasurement | null;
  /** Provider errors: a thrown error, and the error of every run that failed. */
  errors: string[];
  /** Runs that produced metrics. */
  okRuns: number;
}

/**
 * PERF-005: one measurement through the configured provider. Never throws: an
 * unreachable provider is recorded with its error, so the rest of the review
 * continues; nothing is retried or substituted.
 */
export async function attemptMeasurement(provider: PerformanceProvider, input: MeasureInput): Promise<PerfAttempt> {
  try {
    const measurement = await provider.measure(input);
    const errors = measurement.runs.filter((r) => !r.ok).map((r) => r.error ?? 'the run failed without an error message');
    return { measurement, errors, okRuns: measurement.runs.filter((r) => r.ok).length };
  } catch (error) {
    return { measurement: null, errors: [error instanceof Error ? error.message : String(error)], okRuns: 0 };
  }
}

export interface PerfStageSummary {
  /** Successful Lighthouse runs over every route, form factor and environment. */
  okRuns: number;
  /** Provider errors in the order they happened. */
  errors: string[];
}

/**
 * PERF-005: the status of the performance analysis in the report. When no run
 * succeeded and the provider reported errors, the analysis failed and the
 * report carries the provider and its first error; when only some runs failed
 * it is partial.
 */
export function performanceStatus(provider: string, summary: PerfStageSummary): CategoryStatus {
  const { okRuns, errors } = summary;
  if (errors.length === 0) return { status: 'completed' };
  const first = errors[0]!;
  const more = errors.length > 1 ? ` (and ${errors.length - 1} more failed measurement${errors.length > 2 ? 's' : ''})` : '';
  if (okRuns === 0) return { status: 'failed', reason: `performance provider ${provider} failed: ${first}${more}` };
  return { status: 'partial', reason: `${errors.length} performance measurement(s) by ${provider} failed: ${first}` };
}
