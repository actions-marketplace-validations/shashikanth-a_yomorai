import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PerformanceProvider } from '@yomorai/core';
import { PerfMeasurement, type PerfMetricName } from '@yomorai/schemas';
import { comparePerformance } from '@yomorai/analysis-perf';
import { CDP_PROVIDER_ENABLED, cdpPerformanceProvider, conformance } from '../../apps/perf-runner/src/cdp.ts';
import { remotePerformanceProvider } from '../../apps/perf-runner/src/client.ts';
import { lighthousePerformanceProvider, lighthouseVersion, settingsKey } from '../../apps/perf-runner/src/lighthouse.ts';
import { createRunnerServer } from '../../apps/perf-runner/src/server.ts';
import { nodeLighthouse, type NodeLighthouse } from './node-lighthouse.ts';
import { serveVariant, type SampleServer } from './sample.ts';

const TOKEN = 'runner-token-for-tests-0123456789';
const NAVIGATION_METRICS: PerfMetricName[] = ['lcp', 'cls', 'fcp', 'tbt', 'speedIndex', 'transferBytes', 'requestCount', 'jsBytes', 'imageBytes'];
const THRESHOLDS = { lcpMs: 250, fcpMs: 200, tbtMs: 100, speedIndexMs: 300, inpMs: 50, cls: 0.03, bytesRatio: 0.05 };

let provider: PerformanceProvider;
let baseline: SampleServer;
let regressed: SampleServer;
let service: Server;
let inNode: NodeLighthouse | undefined;
let serviceUrl: string;
/** Counts measurements that reached the provider behind the HTTP service. */
let measured = 0;

beforeAll(async () => {
  [baseline, regressed] = await Promise.all([serveVariant('baseline', 'a'.repeat(40)), serveVariant('perf-regression', 'b'.repeat(40))]);
  // Under Bun, Lighthouse runs in Node as in production (node-lighthouse.ts).
  if (process.versions.bun) {
    inNode = await nodeLighthouse([baseline.url, regressed.url, 'http://127.0.0.1:9']); // :9 is the test's unreachable URL
    provider = inNode.provider;
  } else provider = lighthousePerformanceProvider();
  const counting: PerformanceProvider = { name: provider.name, measure: (input) => (measured++, provider.measure(input)) };
  service = createRunnerServer({ token: TOKEN, allowedOrigins: [baseline.url], provider: counting });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  serviceUrl = 'http://127.0.0.1:' + (service.address() as AddressInfo).port;
}, 240_000);

afterAll(async () => {
  await new Promise((resolve) => (service ? service.close(resolve) : resolve(null)));
  await Promise.all([baseline?.close(), regressed?.close(), inNode?.close()]);
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(serviceUrl + '/measure', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

describe('Lighthouse measurement', () => {
  it('[PERF-001, PERF-002, PERF-005] captures every navigation metric for /pricing on desktop with version, settings and provider recorded; INP is not measured', async () => {
    const m = await provider.measure({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1 });
    expect(() => PerfMeasurement.parse(m)).not.toThrow();
    expect(m.provider).toBe('lighthouse-local-chromium');
    expect(m.lighthouseVersion).toBe(lighthouseVersion());
    expect(m.lighthouseVersion).toMatch(/^13\./);
    expect(m.settingsKey).toBe(settingsKey('desktop'));
    expect(m.settingsKey).not.toBe(settingsKey('mobile'));
    expect(m.settingsKey).not.toBe(settingsKey('desktop', 'navigation+timespan'));
    expect(m.formFactor).toBe('desktop');
    expect(m.runs).toHaveLength(1);
    const run = m.runs[0]!;
    expect(run).toMatchObject({ index: 0, ok: true });
    for (const metric of NAVIGATION_METRICS) expect(run.metrics[metric], metric).toEqual(expect.any(Number));
    expect(run.metrics.fcp).toBeGreaterThan(0);
    expect(run.metrics.lcp).toBeGreaterThanOrEqual(run.metrics.fcp!);
    expect(run.metrics.transferBytes).toBeGreaterThan(run.metrics.jsBytes!);
    expect(run.metrics.jsBytes).toBeGreaterThan(10_000);
    expect(run.metrics.imageBytes).toBeGreaterThan(0);
    expect(run.requestsByType.document).toBe(1);
    expect(run.requestsByType.script).toBeGreaterThanOrEqual(1);
    expect(Object.values(run.requestsByType).reduce((a, b) => a + b, 0)).toBe(run.metrics.requestCount);
    // PERF-002: a navigation cannot observe an interaction, so nothing is reported for INP.
    expect(run.metrics.inp).toBeNull();
    const compared = comparePerformance({
      production: m,
      preview: m,
      route: '/pricing',
      thresholds: THRESHOLDS,
      context: { route: '/pricing', viewport: 'desktop-1440', scenarioId: 'perf-pricing', checkpoint: 'final' },
      evidence: { productionEvidence: ['lh-1'], previewEvidence: ['lh-2'] },
      idPrefix: 'obs-perf',
    });
    expect(compared.comparison.metrics.find((r) => r.metric === 'inp')!.verdict).toBe('not_measured');
  });

  it('[PERF-002] measures INP from a timespan around a scripted interaction, and only then', async () => {
    const m = await provider.measure({
      url: baseline.url + '/products',
      formFactor: 'desktop',
      runs: 1,
      interaction: [
        { action: 'click', target: { role: 'button', name: 'Open filters' } },
        { action: 'press', key: 'Escape' },
      ],
    });
    expect(m.settingsKey).toBe(settingsKey('desktop', 'navigation+timespan'));
    const run = m.runs[0]!;
    expect(run.ok, run.error).toBe(true);
    expect(run.error).toBeUndefined();
    expect(run.metrics.inp).toEqual(expect.any(Number));
    expect(run.metrics.inp).toBeGreaterThan(0);
    expect(run.metrics.inp).toBeLessThan(5000);
    for (const metric of NAVIGATION_METRICS) expect(run.metrics[metric], metric).toEqual(expect.any(Number));
  });

  it('[PERF-002] an interaction that cannot be performed leaves INP unmeasured and says why', async () => {
    const m = await provider.measure({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1, interaction: [{ action: 'click', target: { css: '#no-such-control' } }] });
    const run = m.runs[0]!;
    expect(run.metrics.inp).toBeNull();
    expect(run.error).toMatch(/^inp_not_measured/);
    expect(run.metrics.fcp).toEqual(expect.any(Number));
  });

  it('[PERF-001] the perf-regression variant transfers over 1 MB more and blocks the main thread longer than baseline', async () => {
    const [before, after] = [
      await provider.measure({ url: baseline.url + '/pricing', formFactor: 'mobile', runs: 1 }),
      await provider.measure({ url: regressed.url + '/pricing', formFactor: 'mobile', runs: 1 }),
    ];
    // Identical throttling and emulation in both environments.
    expect(after.settingsKey).toBe(before.settingsKey);
    expect(before.settingsKey).toBe(settingsKey('mobile'));
    const [a, b] = [before.runs[0]!, after.runs[0]!];
    expect(a.ok && b.ok, a.error ?? b.error).toBe(true);
    expect(b.metrics.transferBytes! - a.metrics.transferBytes!).toBeGreaterThan(1_000_000);
    expect(b.metrics.imageBytes! - a.metrics.imageBytes!).toBeGreaterThan(1_000_000);
    expect(b.metrics.tbt!).toBeGreaterThan(a.metrics.tbt!);
  });

  it('[PERF-004, PERF-005] an unreachable URL yields failed runs with the error, never a value, and the comparison is incomparable', async () => {
    const dead = 'http://127.0.0.1:9/pricing';
    const failed = await provider.measure({ url: dead, formFactor: 'desktop', runs: 2 });
    expect(() => PerfMeasurement.parse(failed)).not.toThrow();
    // Both runs are recorded; neither is dropped or replaced by a retry.
    expect(failed.runs.map((r) => [r.index, r.ok])).toEqual([
      [0, false],
      [1, false],
    ]);
    for (const run of failed.runs) {
      expect(run.error).toBeTruthy();
      expect(Object.values(run.metrics).every((v) => v === null)).toBe(true);
      expect(run.requestsByType).toEqual({});
    }
    const good = await provider.measure({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1 });
    const compared = comparePerformance({
      production: good,
      preview: failed,
      route: '/pricing',
      thresholds: THRESHOLDS,
      context: { route: '/pricing', viewport: 'desktop-1440', scenarioId: 'perf-pricing', checkpoint: 'final' },
      evidence: { productionEvidence: ['lh-1'], previewEvidence: ['lh-2'] },
      idPrefix: 'obs-perf',
    });
    expect(compared.observations).toEqual([]);
    expect(compared.comparison.metrics.every((r) => r.verdict === 'incomparable')).toBe(true);
  });

  it('[PERF-005] an unreachable remote CDP endpoint is a failed measurement carrying the provider error, and the CDP provider is off by default', async () => {
    expect(CDP_PROVIDER_ENABLED).toBe(false);
    const cdp = cdpPerformanceProvider({ wsEndpoint: 'ws://127.0.0.1:9/devtools/browser/none' });
    const m = await cdp.measure({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1 });
    expect(m.provider).toBe('lighthouse-cdp');
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.ok).toBe(false);
    expect(m.runs[0]!.error).toBeTruthy();
    // Conformance against a candidate that cannot measure does not pass.
    const fixed: PerformanceProvider = {
      name: 'fixed',
      measure: async (i) => ({
        provider: 'fixed',
        lighthouseVersion: lighthouseVersion(),
        settingsKey: settingsKey(i.formFactor),
        formFactor: i.formFactor,
        runs: [
          {
            index: 0,
            ok: true,
            metrics: { lcp: 900, cls: 0, inp: null, fcp: 500, tbt: 10, speedIndex: 700, transferBytes: 300_000, requestCount: 12, jsBytes: 200_000, imageBytes: 50_000 },
            requestsByType: {},
          },
        ],
      }),
    };
    const verdict = await conformance(fixed, cdp, baseline.url + '/pricing', { runs: 1 });
    expect(verdict.ok).toBe(false);
    expect(verdict.candidate.okRuns).toBe(0);
    expect((await conformance(fixed, fixed, baseline.url + '/pricing', { runs: 2 })).ok).toBe(true);
  });
});

describe('runner HTTP service', () => {
  const body = () => ({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1 });

  it('[PERF-005] answers the health check without measuring', async () => {
    const r = await fetch(serviceUrl + '/healthz');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, provider: 'lighthouse-local-chromium' });
  });

  it('[PERF-005] refuses a missing or wrong token before measuring anything', async () => {
    const before = measured;
    expect((await post(body())).status).toBe(401);
    expect((await post(body(), { authorization: 'Bearer not-the-token' })).status).toBe(401);
    expect((await post(body(), { authorization: TOKEN })).status).toBe(401);
    expect(measured).toBe(before);
  });

  it('[PERF-005] refuses a URL outside the origin allowlist and malformed requests', async () => {
    const before = measured;
    const auth = { authorization: 'Bearer ' + TOKEN };
    const outside = await post({ ...body(), url: regressed.url + '/pricing' }, auth);
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ code: 'origin_not_allowed' });
    for (const url of [
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost:' + new URL(baseline.url).port + '/pricing',
      'file:///etc/passwd',
      baseline.url.replace('http://', 'http://user:pw@') + '/pricing',
    ]) {
      expect([403, 422], url).toContain((await post({ ...body(), url }, auth)).status);
    }
    expect((await post({ ...body(), runs: 500 }, auth)).status).toBe(422);
    expect((await post({ ...body(), extra: true }, auth)).status).toBe(422);
    expect(measured).toBe(before);
    // The client reports the refusal with a stable code.
    const remote = remotePerformanceProvider({ baseUrl: serviceUrl, token: TOKEN, fetch });
    await expect(remote.measure({ url: regressed.url + '/pricing', formFactor: 'desktop', runs: 1 })).rejects.toMatchObject({ code: 'origin_not_allowed' });
    await expect(
      remotePerformanceProvider({ baseUrl: serviceUrl, token: 'wrong-token-wrong-token', fetch }).measure({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1 }),
    ).rejects.toMatchObject({ code: 'provider_unavailable', retryable: false });
  });

  it('[PERF-001, PERF-005] remotePerformanceProvider round-trips a measurement through the service', async () => {
    const before = measured;
    const remote = remotePerformanceProvider({ baseUrl: serviceUrl + '/', token: TOKEN, fetch });
    const m = await remote.measure({ url: baseline.url + '/pricing', formFactor: 'desktop', runs: 1 });
    expect(measured).toBe(before + 1);
    // The measurement names the runner that produced it, not the transport.
    expect(m.provider).toBe('lighthouse-local-chromium');
    expect(m.settingsKey).toBe(settingsKey('desktop'));
    expect(m.runs[0]!.ok).toBe(true);
    expect(m.runs[0]!.metrics.lcp).toEqual(expect.any(Number));
    expect(m.runs[0]!.metrics.inp).toBeNull();
  });
});
