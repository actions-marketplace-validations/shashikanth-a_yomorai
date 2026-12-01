import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserProvider } from '@yomorai/core';
import { decodePng } from '@yomorai/analysis-visual';
import { readVerified } from '@yomorai/storage';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { fixtureModel } from './fixture-model.ts';
import { reviewVariant, type VariantReview } from './review.ts';

/**
 * BROWSER-014: `mobile-390` is captured at DPR 2 and the visual comparison still finds what the golden
 * variant expects at that ratio. BROWSER-015: screenshots and DOM snapshots were stored as they were
 * captured, before the execution ended.
 */

let browser: BrowserProvider;
const open: VariantReview[] = [];
beforeAll(() => void (browser = localChromiumProvider()));
afterAll(async () => {
  await Promise.all(open.map((r) => r.close()));
  await browser.close();
});

describe('mobile capture at DPR 2, streamed to the evidence store', () => {
  it('[BROWSER-014, BROWSER-015, VISUAL-003] the visual-regression variant at mobile-390: 780-pixel-wide screenshots, the overlay and layout shift found, evidence stored as captured', async () => {
    const r = await reviewVariant('visual-regression', {
      browser,
      models: { reasoning: fixtureModel('visual-regression') },
      config: { defaultViewports: ['mobile-390'] },
      only: { routes: ['/checkout'] },
    });
    open.push(r);
    expect(r.outcome.status, r.outcome.reason).toBe('succeeded');
    const report = r.outcome.report!;
    expect(report.findings.some((f) => f.observation.kind === 'overlay' && f.route === '/checkout' && f.viewport === 'mobile-390' && f.classification === 'unintended_change')).toBe(true);
    expect(report.findings.some((f) => f.observation.kind === 'layout_shift' && f.route === '/checkout' && f.classification === 'unintended_change')).toBe(true);
    const evidence = await r.engine.store.listEvidence(report.reviewId);
    const shots = evidence.filter((e) => e.kind === 'screenshot' && e.metadata.viewport === 'mobile-390');
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots.slice(0, 3)) expect(decodePng((await readVerified(r.engine.deps.blobs, shot.sha256))!).width).toBe(780);
    // Streamed: each execution's screenshots and DOM snapshots were written before its outcome record.
    for (const done of evidence.filter((e) => e.kind === 'step_outcomes')) {
      const own = evidence.filter((e) => e.metadata.executionId === done.metadata.executionId && (e.kind === 'screenshot' || e.kind === 'dom_snapshot'));
      expect(own.length).toBeGreaterThan(0);
      for (const e of own) expect(Date.parse(e.metadata.timestamp)).toBeLessThanOrEqual(Date.parse(done.metadata.timestamp));
    }
  });
});
