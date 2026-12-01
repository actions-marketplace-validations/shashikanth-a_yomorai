import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareVisual, compareVisualWith, type CompareVisualInput } from '@yomorai/analysis-visual';
import type { BrowserProvider } from '@yomorai/core';
import { DomSnapshot, RepoConfig, type EvidenceItem } from '@yomorai/schemas';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { reviewVariant, type VariantReview } from './review.ts';

/**
 * VISUAL-006: the comparison that runs inside the browser (the Worker's comparator, so that a step's CPU
 * stays within the Worker limit) gives exactly the reference comparator's results on the golden
 * variants' real screenshots, and costs the host a fraction of the CPU.
 */

let browser: BrowserProvider;
const open: VariantReview[] = [];
beforeAll(() => {
  browser = localChromiumProvider();
});
afterAll(async () => {
  await Promise.all(open.map((r) => r.close()));
  await browser.close();
});

/** Per-step CPU the Workers platform allows by default; comparison steps must fit well inside it. */
const DEFAULT_STEP_CPU_MS = 30_000;
const visual = RepoConfig.parse({
  version: 1,
  environments: {
    production: { origins: ['https://a.example.com'], discovery: [{ type: 'static', url: 'https://a.example.com' }] },
    preview: { origins: ['https://b.example.com'], discovery: [{ type: 'static', url: 'https://b.example.com' }] },
  },
}).analysis.visual;

async function inputsOf(r: VariantReview): Promise<CompareVisualInput[]> {
  const items = await r.engine.store.listEvidence(r.outcome.reviewId);
  const bytes = async (e: EvidenceItem | undefined) => (e ? ((await r.engine.deps.blobs.get(e.sha256)) ?? null) : null);
  const find = (kind: string, env: string, pass: number, scenarioId: string, checkpoint: string) =>
    items.find((e) => e.kind === kind && e.metadata.environment === env && e.metadata.pass === pass && e.metadata.scenarioId === scenarioId && e.metadata.checkpoint === checkpoint);
  const dom = async (e: EvidenceItem | undefined) => {
    const b = await bytes(e);
    return b ? DomSnapshot.parse(JSON.parse(new TextDecoder().decode(b))) : null;
  };
  const out: CompareVisualInput[] = [];
  for (const shot of items.filter((e) => e.kind === 'screenshot' && e.metadata.environment === 'preview')) {
    const { scenarioId, checkpoint } = shot.metadata;
    const prod = find('screenshot', 'production', 1, scenarioId, checkpoint);
    if (!prod) continue;
    const second = find('screenshot', 'production', 2, scenarioId, checkpoint);
    out.push({
      production: { png: await bytes(prod), dom: await dom(find('dom_snapshot', 'production', 1, scenarioId, checkpoint)) },
      productionSecondPass: second ? { png: await bytes(second), dom: await dom(find('dom_snapshot', 'production', 2, scenarioId, checkpoint)) } : null,
      preview: { png: await bytes(shot), dom: await dom(find('dom_snapshot', 'preview', 1, scenarioId, checkpoint)) },
      config: visual,
      context: { route: shot.metadata.route, viewport: shot.metadata.viewport, scenarioId, checkpoint },
      evidence: { productionEvidence: [prod.id], previewEvidence: [shot.id] },
      idPrefix: 'obs-' + scenarioId + '-' + checkpoint,
    });
  }
  return out;
}

const cpuMs = (u: NodeJS.CpuUsage) => (u.user + u.system) / 1000;

describe('in-browser pixel comparison', () => {
  it('[VISUAL-006] on the golden variants every comparison equals the reference comparator, and the host spends a fraction of its CPU', async () => {
    let compared = 0;
    let referenceCpu = 0;
    let browserCpu = 0;
    // The reviews are independent (each has its own engine and servers): they run together, and the
    // comparisons, whose CPU is measured, run afterwards, one batch at a time, with nothing else running.
    const variants = ['visual-regression', 'intended-visual', 'a11y-regression'];
    const settled = await Promise.allSettled(variants.map((variant) => reviewVariant(variant, { browser })));
    const reviews = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
    open.push(...reviews);
    for (const s of settled) if (s.status === 'rejected') throw s.reason;
    for (const r of reviews) {
      expect(r.outcome.status, r.outcome.reason).toBe('succeeded');
      const inputs = await inputsOf(r);
      expect(inputs.length).toBeGreaterThan(0);
      // In batches of four scenarios' checkpoints, as a Workflow batch step would compare them.
      for (let i = 0; i < inputs.length; i += 4) {
        const batch = inputs.slice(i, i + 4);
        let t = process.cpuUsage();
        const reference = batch.map((x) => compareVisual(x));
        referenceCpu += cpuMs(process.cpuUsage(t));
        t = process.cpuUsage();
        const inBrowser = await Promise.all(batch.map((x) => compareVisualWith(x, (q) => browser.diffImages!(q))));
        const batchCpu = cpuMs(process.cpuUsage(t));
        browserCpu += batchCpu;
        expect(batchCpu).toBeLessThan(DEFAULT_STEP_CPU_MS);
        batch.forEach((_, k) => {
          const a = reference[k]!;
          const b = inBrowser[k]!;
          expect({ ...b, diffMask: b.diffMask !== null }).toEqual({ ...a, diffMask: a.diffMask !== null });
        });
        compared += batch.length;
      }
    }
    expect(compared).toBeGreaterThan(10);
    console.warn(JSON.stringify({ comparisons: compared, referenceCpuMs: Math.round(referenceCpu), inBrowserHostCpuMs: Math.round(browserCpu) }));
    expect(browserCpu).toBeLessThan(referenceCpu);
  });
});
