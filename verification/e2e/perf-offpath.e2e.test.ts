import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserProvider, PerformanceProvider } from '@yomorai/core';
import { ReviewReport } from '@yomorai/schemas';
import { lighthousePerformanceProvider } from '../../apps/perf-runner/src/lighthouse.ts';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { fixtureModel } from './fixture-model.ts';
import { reviewVariant, type VariantReview } from './review.ts';

/**
 * PERF-006 end to end: a real browser review of the slower sample variant with Lighthouse measuring
 * beside it. Lighthouse is held back until the rest of the report has been published, so the first
 * publication has performance pending; the second carries the measured regression.
 */

let browser: BrowserProvider;
const open: VariantReview[] = [];
beforeAll(() => void (browser = localChromiumProvider()));
afterAll(async () => {
  for (const r of open) await r.close();
  await browser?.close();
});

describe('performance off the critical path, end to end', () => {
  it('[PERF-006, PERF-003] publishes with performance pending, then updates the report with the Lighthouse results; runs still alternate', async () => {
    const lighthouse = lighthousePerformanceProvider();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    const held: PerformanceProvider = {
      name: lighthouse.name,
      async measure(input) {
        await gate;
        order.push(input.formFactor + ':' + new URL(input.url).port);
        return lighthouse.measure(input);
      },
    };
    const published: { interim: boolean; report: ReviewReport }[] = [];
    const r = await reviewVariant('perf-regression', {
      browser,
      models: { reasoning: fixtureModel('perf-regression') },
      performance: held,
      only: { routes: ['/pricing'], categories: ['performance', 'visual'] },
      config: { routes: { framework: 'react-router', include: [{ path: '/pricing', performance: true }] }, analysis: { performance: { runs: 3 } } },
      publish: async ({ report, interim }) => {
        published.push({ interim: interim === true, report: ReviewReport.parse(report) });
        if (interim) release();
      },
    });
    open.push(r);
    expect(r.outcome.status, r.outcome.reason).toBe('succeeded');
    expect(published.map((p) => p.interim)).toEqual([true, false]);
    expect(published[0]!.report.categories.performance!.status).toBe('pending');
    expect(published[0]!.report.performance).toEqual([]);
    const final = published[1]!.report;
    expect(final.categories.performance).toEqual({ status: 'completed' });
    const desktop = final.performance.find((c) => c.formFactor === 'desktop')!;
    expect(desktop.metrics.find((m) => m.metric === 'transferBytes')!.verdict).toBe('regression');
    expect(final.findings.some((f) => f.category === 'performance' && f.classification === 'confirmed_regression')).toBe(true);
    // PERF-003: production, then preview, for each form factor.
    const [prodPort, prevPort] = [new URL(r.production.url).port, new URL(r.preview.url).port];
    const pair = (ff: string) => [ff + ':' + prodPort, ff + ':' + prevPort];
    expect(order).toEqual([...pair('desktop'), ...pair('desktop'), ...pair('desktop'), ...pair('mobile'), ...pair('mobile'), ...pair('mobile')]);
    expect((await r.engine.store.getReport(r.outcome.reviewId))!.categories.performance!.status).toBe('completed');
  }, 600_000);
});
