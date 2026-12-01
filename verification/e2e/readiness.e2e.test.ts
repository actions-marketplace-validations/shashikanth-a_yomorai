import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SequentialIds, type BrowserProvider } from '@yomorai/core';
import { persistExecution } from '@yomorai/browser';
import { createRedactor } from '@yomorai/security';
import { MemoryBlobStore } from '@yomorai/storage';
import type { EvidenceItem } from '@yomorai/schemas';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { analysis, request, scenario, type SampleServer } from './sample.ts';

/**
 * BROWSER-010: readiness from observable signals, and BROWSER-013: the lighter second production pass,
 * on a real browser against pages built to give each signal.
 */

const PAGES: Record<string, string> = {
  // Raises the application's readiness signal 80 ms after load, while a request stays open for 3 s.
  '/signal': `<h1>signal</h1><script>
    window.addEventListener('load', () => { fetch('/hold?ms=3000'); setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<p id="ready">ready</p>'); window.__APP_READY__ = true; }, 80); });
  </script>`,
  // Loads its content with a request that starts after load and takes 300 ms.
  '/idle': `<h1>idle</h1><script>
    window.addEventListener('load', () => setTimeout(() => fetch('/hold?ms=300').then(() => document.body.insertAdjacentHTML('beforeend', '<p id="loaded">loaded</p>')), 20));
  </script>`,
  // Never stops talking to the server.
  '/chatty': `<h1>chatty</h1><script>setInterval(() => fetch('/hold?ms=60'), 40);</script>`,
};

let server: Server;
let site: SampleServer;
let browser: BrowserProvider;
beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/hold') return void setTimeout(() => res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'), Number(url.searchParams.get('ms') ?? 0));
    const page = PAGES[url.pathname];
    if (!page) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>t</title><body>' + page + '</body>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = { url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port } as SampleServer;
  browser = localChromiumProvider();
  // The provider starts Chromium on its first execution; the timings below measure readiness waits, not that start.
  await browser.execute(visit('/idle'));
});
afterAll(async () => {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const visit = (path: string, readiness: Partial<typeof analysis.readiness> = {}, over: Parameters<typeof request>[3] = {}) =>
  request(site, 'preview', scenario('r' + path.slice(1), path, []), { analysis: { ...analysis, readiness: { ...analysis.readiness, ...readiness } }, ...over });
const domHas = (r: Awaited<ReturnType<BrowserProvider['execute']>>, id: string) => r.checkpoints.at(-1)!.dom!.nodes.some((n) => n.attrs.id === id);

describe('readiness', () => {
  it('[BROWSER-010] a configured application signal ends the wait as soon as it holds, without a quiet window, and is recorded', async () => {
    const t0 = Date.now();
    const r = await browser.execute(visit('/signal', { appSignal: true }));
    expect(domHas(r, 'ready')).toBe(true);
    expect(r.steps.steps[0]).toMatchObject({ action: 'navigate', outcome: 'succeeded', readiness: 'app_signal' });
    expect(r.checkpoints.at(-1)!.readiness).toBe('app_signal');
    // The request held open for 3 s was not waited for.
    expect(Date.now() - t0).toBeLessThan(2500);
  });

  it('[BROWSER-010] without a signal, network idle is observed from request events: content loaded after load is captured', async () => {
    const r = await browser.execute(visit('/idle'));
    expect(domHas(r, 'loaded')).toBe(true);
    expect(r.steps.steps[0]).toMatchObject({ readiness: 'network_idle' });
  });

  it('[BROWSER-010] a page that never becomes network-idle is captured after the maximum wait, recorded as timeout', async () => {
    const t0 = Date.now();
    const r = await browser.execute(visit('/chatty', { maxWaitMs: 1000 }));
    const took = Date.now() - t0;
    expect(r.steps.steps[0]).toMatchObject({ outcome: 'succeeded', readiness: 'timeout' });
    expect(r.checkpoints).toHaveLength(1);
    expect(took).toBeGreaterThanOrEqual(1000);
    expect(took).toBeLessThan(6000);
  });
});

describe('second production pass', () => {
  it('[BROWSER-013] pass two captures screenshots and DOM snapshots only: no accessibility, focus or timing evidence', async () => {
    const run = async (capture: 'full' | 'variance') => {
      const result = await browser.execute(visit('/idle', {}, { environment: 'production', capture, audits: { axe: true, focusOrder: capture === 'full' } }));
      const items: EvidenceItem[] = [];
      const persisted = await persistExecution({
        result,
        provenance: {
          reviewId: 'rev-1',
          repository: 'acme/shop',
          prNumber: 1,
          commitSha: 'a'.repeat(40),
          deploymentId: 'd-1',
          route: '/idle',
          viewport: 'desktop-1440',
          pass: capture === 'full' ? 1 : 2,
          attempt: 1,
        },
        blobs: new MemoryBlobStore(),
        store: { putEvidence: async (e) => void items.push(e) },
        ids: new SequentialIds(),
        redactor: createRedactor([]),
        expiresAt: () => null,
      });
      return { kinds: new Set(items.map((e) => e.kind)), gaps: persisted.gaps };
    };
    const second = await run('variance');
    expect(second.kinds).toEqual(new Set(['screenshot', 'dom_snapshot', 'runtime_events', 'step_outcomes']));
    expect(second.gaps).toEqual([]);
    const first = await run('full');
    for (const kind of ['ax_tree', 'axe', 'resource_timing']) expect(first.kinds.has(kind as never)).toBe(true);
  });
});
