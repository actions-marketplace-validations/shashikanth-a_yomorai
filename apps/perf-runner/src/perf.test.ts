import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { comparePerformance } from '@yomorai/analysis-perf';
import { attemptMeasurement, performanceStatus } from '@yomorai/engine';
import { PerfMeasurement, type PerfMetricName } from '@yomorai/schemas';
import { remotePerformanceProvider } from './client.ts';
import { cdpPerformanceProvider } from './cdp.ts';
import { lighthouseSettings, lighthouseVersion, runFromResult, settingsKey } from './lighthouse.ts';

type Lhr = Parameters<typeof runFromResult>[1];

/** A port nothing listens on: bound once, then released. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

/** The parts of a Lighthouse result the runner reads, with the audit ids Lighthouse uses. */
function lhr(values: { lcp: number; cls: number; fcp: number; tbt: number; si: number }, summary: { type: string; count: number; bytes: number }[]): Lhr {
  const audit = (numericValue: number) => ({ numericValue });
  return {
    audits: {
      'largest-contentful-paint': audit(values.lcp),
      'cumulative-layout-shift': audit(values.cls),
      'first-contentful-paint': audit(values.fcp),
      'total-blocking-time': audit(values.tbt),
      'speed-index': audit(values.si),
      'resource-summary': { details: { items: summary.map((s) => ({ resourceType: s.type, requestCount: s.count, transferSize: s.bytes })) } },
    },
  } as unknown as Lhr;
}

const THRESHOLDS = { lcpMs: 250, fcpMs: 200, tbtMs: 100, speedIndexMs: 300, inpMs: 50, cls: 0.03, bytesRatio: 0.05 };
const CONTEXT = { route: '/pricing', viewport: 'desktop-1440', scenarioId: 'perf', checkpoint: 'lighthouse-desktop' };

describe('performance metrics', () => {
  it('[PERF-001] every listed metric of a Lighthouse result is recorded, with requests by type, and nothing is invented for what Lighthouse did not produce', () => {
    const summary = [
      { type: 'total', count: 42, bytes: 812_000 },
      { type: 'script', count: 9, bytes: 301_000 },
      { type: 'image', count: 14, bytes: 220_000 },
      { type: 'stylesheet', count: 2, bytes: 31_000 },
      { type: 'font', count: 0, bytes: 0 },
    ];
    const run = runFromResult(0, lhr({ lcp: 1830.5, cls: 0.021, fcp: 910, tbt: 118, si: 1502 }, summary));
    expect(run).toEqual({
      index: 0,
      ok: true,
      metrics: { lcp: 1830.5, cls: 0.021, inp: null, fcp: 910, tbt: 118, speedIndex: 1502, transferBytes: 812_000, requestCount: 42, jsBytes: 301_000, imageBytes: 220_000 },
      requestsByType: { script: 9, image: 14, stylesheet: 2 },
    });

    const partial = runFromResult(1, { audits: { 'largest-contentful-paint': { numericValue: 2000 } } } as unknown as Lhr);
    const absent: PerfMetricName[] = ['cls', 'fcp', 'tbt', 'speedIndex', 'transferBytes', 'requestCount', 'jsBytes', 'imageBytes'];
    for (const m of absent) expect(partial.metrics[m], m).toBeNull();
    expect(partial.metrics.lcp).toBe(2000);

    const failed = runFromResult(2, { runtimeError: { code: 'NO_FCP', message: 'The page did not paint any content.' }, audits: {} } as unknown as Lhr);
    expect(failed).toMatchObject({ ok: false, error: 'NO_FCP: The page did not paint any content.' });
    expect(Object.values(failed.metrics).every((v) => v === null)).toBe(true);
  });

  it('[PERF-001] both environments are measured with identical throttling settings, and the measurement records the Lighthouse version and settings', () => {
    // The key covers the Lighthouse version and every resolved setting, so equal keys mean identical settings.
    expect(settingsKey('desktop')).toBe(settingsKey('desktop'));
    expect(settingsKey('desktop')).not.toBe(settingsKey('mobile'));
    expect(settingsKey('desktop')).not.toBe(settingsKey('desktop', 'navigation+timespan'));
    expect(lighthouseSettings('desktop')).toEqual(lighthouseSettings('desktop'));
    expect(lighthouseSettings('desktop').throttlingMethod).toBe('simulate');
    expect(lighthouseSettings('mobile').throttling).not.toEqual(lighthouseSettings('desktop').throttling);
    expect(lighthouseVersion()).toMatch(/^\d+\.\d+\.\d+/);

    const measured = (lcp: number): PerfMeasurement =>
      PerfMeasurement.parse({
        provider: 'lighthouse-local-chromium',
        lighthouseVersion: lighthouseVersion(),
        settingsKey: settingsKey('desktop'),
        formFactor: 'desktop',
        runs: [
          runFromResult(
            0,
            lhr({ lcp, cls: 0.02, fcp: 900, tbt: 100, si: 1500 }, [
              { type: 'total', count: 40, bytes: 800_000 },
              { type: 'script', count: 8, bytes: 300_000 },
              { type: 'image', count: 10, bytes: 200_000 },
            ]),
          ),
        ],
      });
    const r = comparePerformance({
      production: measured(1800),
      preview: measured(1810),
      route: '/pricing',
      thresholds: THRESHOLDS,
      context: CONTEXT,
      evidence: { productionEvidence: ['p'], previewEvidence: ['q'] },
      idPrefix: 'perf',
    });
    const rows = Object.fromEntries(r.comparison.metrics.map((m) => [m.metric, m]));
    for (const m of ['lcp', 'cls', 'fcp', 'tbt', 'speedIndex', 'transferBytes', 'requestCount', 'jsBytes', 'imageBytes'] as const) {
      expect(rows[m]!.production.median, m).not.toBeNull();
      expect(rows[m]!.preview.median, m).not.toBeNull();
      expect(rows[m]!.verdict, m).not.toBe('incomparable');
    }
  });
});

describe('performance provider failure', () => {
  it('[PERF-005] an unreachable remote performance runner marks performance analysis failed with the provider error, without throwing', async () => {
    const port = await closedPort();
    const provider = remotePerformanceProvider({ baseUrl: `http://127.0.0.1:${port}`, token: 't', fetch, name: 'perf-runner-remote' });
    const attempt = await attemptMeasurement(provider, { url: 'https://preview.example.com/pricing', formFactor: 'desktop', runs: 1 });
    expect(attempt.measurement).toBeNull();
    expect(attempt.okRuns).toBe(0);
    expect(attempt.errors).toHaveLength(1);
    expect(attempt.errors[0]).toContain('could not be reached');

    const status = performanceStatus(provider.name, { okRuns: 0, errors: [...attempt.errors, ...attempt.errors] });
    expect(status.status).toBe('failed');
    expect(status.reason).toContain('perf-runner-remote');
    expect(status.reason).toContain('could not be reached');

    // The comparison of that route draws no conclusion and produces no observation; nothing else depends on it.
    const r = comparePerformance({
      production: null,
      preview: attempt.measurement,
      route: '/pricing',
      thresholds: THRESHOLDS,
      context: CONTEXT,
      evidence: { productionEvidence: [], previewEvidence: [] },
      idPrefix: 'perf',
    });
    expect(r.comparison.metrics.every((m) => m.verdict === 'incomparable')).toBe(true);
    expect(r.observations).toEqual([]);
  });

  it('[PERF-005] an unreachable remote CDP browser yields failed runs naming the provider; the analysis is failed, and partial when some runs succeeded', async () => {
    const port = await closedPort();
    const cdp = cdpPerformanceProvider({ wsEndpoint: `ws://127.0.0.1:${port}/devtools/browser/none` });
    const attempt = await attemptMeasurement(cdp, { url: 'https://preview.example.com/pricing', formFactor: 'desktop', runs: 1 });
    expect(attempt.measurement?.provider).toBe('lighthouse-cdp');
    expect(attempt.okRuns).toBe(0);
    expect(attempt.errors).toHaveLength(1);
    expect(attempt.errors[0]!.length).toBeGreaterThan(0);
    expect(performanceStatus(cdp.name, attempt)).toMatchObject({ status: 'failed', reason: expect.stringContaining(attempt.errors[0]!) });
    expect(performanceStatus(cdp.name, { okRuns: 3, errors: attempt.errors })).toMatchObject({ status: 'partial' });
    expect(performanceStatus(cdp.name, { okRuns: 3, errors: [] })).toEqual({ status: 'completed' });
  });
});
