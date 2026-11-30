/**
 * Calls a performance runner over HTTP. Portable: it needs only `fetch`, so a
 * Worker can use it to reach the runner's container (PERF-005).
 */
import type { PerformanceProvider } from '@yomorai/core';
import { PerfMeasurement, YomoraiError } from '@yomorai/schemas';

export interface RemotePerformanceOptions {
  /** Where the runner listens, e.g. `http://runner.internal:8080`. */
  baseUrl: string;
  /** The runner's `RUNNER_TOKEN`. */
  token: string;
  fetch: typeof fetch;
  /** Name of this provider. The measurement itself names the runner that produced it. */
  name?: string;
}

export function remotePerformanceProvider(opts: RemotePerformanceOptions): PerformanceProvider {
  const endpoint = opts.baseUrl.replace(/\/+$/, '') + '/measure';
  return {
    name: opts.name ?? 'perf-runner-remote',
    async measure({ signal, ...input }) {
      let response: Response;
      try {
        response = await opts.fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + opts.token },
          body: JSON.stringify(input),
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        if (signal?.aborted) throw new YomoraiError('cancelled', 'The performance measurement was cancelled.');
        throw new YomoraiError('provider_unavailable', 'The performance runner could not be reached: ' + (error instanceof Error ? error.message : String(error)), { retryable: true });
      }
      const text = await response.text();
      if (!response.ok) {
        let reason = text.slice(0, 300);
        try {
          reason = (JSON.parse(text) as { message?: string }).message ?? reason;
        } catch {
          // not JSON; keep the text
        }
        if (response.status === 403) throw new YomoraiError('origin_not_allowed', 'The performance runner refused the URL: ' + reason);
        if (response.status === 400 || response.status === 422) throw new YomoraiError('invalid_input', 'The performance runner rejected the request: ' + reason);
        throw new YomoraiError('provider_unavailable', 'The performance runner answered ' + response.status + ': ' + reason, { retryable: response.status >= 500 || response.status === 429 });
      }
      try {
        return PerfMeasurement.parse(JSON.parse(text));
      } catch {
        throw new YomoraiError('provider_unavailable', 'The performance runner returned something that is not a measurement.');
      }
    },
  };
}
