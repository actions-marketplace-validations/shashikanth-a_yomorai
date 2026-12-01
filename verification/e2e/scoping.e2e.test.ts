import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserProvider } from '@yomorai/core';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { reviewVariant, type VariantReview } from './review.ts';

/**
 * SCEN-011 (opt-in, `budgets.limits.deriveOn: changed_routes`): interaction scenarios run only on routes a
 * changed file can be traced to; every other route keeps its load scenario, and what was not run is listed.
 * The default (`all_routes`) is unchanged.
 */

let browser: BrowserProvider;
const open: VariantReview[] = [];
beforeAll(() => void (browser = localChromiumProvider()));
afterAll(async () => {
  await Promise.all(open.map((r) => r.close()));
  await browser.close();
});

const routes = {
  framework: 'react-router' as const,
  include: [
    { path: '/products', critical: true },
    { path: '/checkout', critical: true },
  ],
};

describe.concurrent('interaction scenarios scoped to changed routes', () => {
  it('[SCEN-011] a change of one page: its route keeps its interaction scenarios and its finding; another route gets only its load scenario, listed with the reason', async () => {
    const r = await reviewVariant('functional-regression', { browser, config: { routes, budgets: { limits: { deriveOn: 'changed_routes' } } }, only: { routes: ['/products', '/checkout'] } });
    open.push(r);
    expect(r.outcome.status, r.outcome.reason).toBe('succeeded');
    const report = r.outcome.report!;
    expect(report.findings.some((f) => f.observation.kind === 'broken_modal' && f.route === '/products' && f.classification === 'confirmed_regression')).toBe(true);
    const derived = (route: string) => report.scenarios.filter((s) => s.route === route && s.sources.some((x) => x.startsWith('discovered_')));
    expect(derived('/products').some((s) => s.status === 'compared')).toBe(true);
    const limited = derived('/checkout');
    expect(limited.length).toBeGreaterThan(0);
    for (const s of limited) {
      expect(s.status).toBe('route_not_changed');
      expect(s.notes.join(' ')).toContain("no file the pull request changes is in this route's import graph");
    }
    expect(report.scenarios.some((s) => s.route === '/checkout' && s.status === 'compared' && s.steps.length === 1)).toBe(true);
    expect(report.partial).toBe(false);
    expect((report.notes ?? []).join(' ')).toMatch(/deriveOn: changed_routes\)\. Limited to the load scenario: \/checkout/);
  });

  it('[SCEN-011] a global stylesheet change counts as a change of every route, so nothing is limited; the default runs interaction scenarios everywhere', async () => {
    const scoped = await reviewVariant('visual-regression', { browser, config: { routes, budgets: { limits: { deriveOn: 'changed_routes' } } }, only: { routes: ['/products', '/checkout'] } });
    open.push(scoped);
    expect(scoped.outcome.status, scoped.outcome.reason).toBe('succeeded');
    const report = scoped.outcome.report!;
    expect(report.intent!.changeScope!.allRoutes).toMatch(/global stylesheet src\/styles\/base\.css/);
    expect(report.scenarios.filter((s) => s.status === 'route_not_changed')).toEqual([]);
    expect((report.notes ?? []).join(' ')).toContain('No route was limited.');
    const full = await reviewVariant('functional-regression', { browser, config: { routes }, only: { routes: ['/products', '/checkout'] } });
    open.push(full);
    expect(full.outcome.report!.scenarios.filter((s) => s.status === 'route_not_changed')).toEqual([]);
    expect(full.outcome.report!.scenarios.some((s) => s.route === '/checkout' && s.status === 'compared' && s.sources.some((x) => x.startsWith('discovered_')))).toBe(true);
    expect(full.outcome.report!.notes ?? []).toEqual([]);
  });
});
