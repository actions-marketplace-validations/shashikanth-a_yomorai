/**
 * Frame pacing of the exploded-page scrub in headless Chromium.
 *   tsx scripts/fps.ts [gpu|swiftshader] [width] [height]
 */
import { chromium } from 'playwright';
import { serve } from './serve.ts';

const mode = process.argv[2] ?? 'gpu';
const w = Number(process.argv[3] ?? 1440),
  h = Number(process.argv[4] ?? 900);
const args = mode === 'gpu' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const s = await serve();
const browser = await chromium.launch({ args });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: w < 700 ? 3 : 2 });
await page.goto(s.url + '/');
const renderer = await page.evaluate(() => {
  const c = document.createElement('canvas').getContext('webgl2');
  const d = c?.getExtension('WEBGL_debug_renderer_info');
  return d ? c!.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
if (w < 700) await page.mouse.wheel(0, 10);
await page.waitForFunction(() => document.documentElement.dataset.gl === 'on', null, { timeout: 30_000 });
const sel = w < 700 ? '[data-stage="hero"]' : '[data-pin]';
// Passed as a string so the bundler's helpers are not serialised into the page.
const r = (await page.evaluate(`(async () => {
  const el = document.querySelector(${JSON.stringify(sel)}); const top = el.getBoundingClientRect().top + scrollY - 56; const span = Math.max(1, el.offsetHeight - innerHeight + 56);
  const times = []; let i = 0; const N = 240;
  await new Promise((done) => { function tick(t) { times.push(t); scrollTo(0, top + span * (0.05 + 0.9 * (i++ / N))); if (i < N) requestAnimationFrame(tick); else done(); } requestAnimationFrame(tick); });
  const d = times.slice(1).map((t, k) => t - times[k]).sort((a, b) => a - b);
  return { median: 1000 / d[Math.floor(d.length / 2)], p95: 1000 / d[Math.floor(d.length * 0.95)] };
})()`)) as { median: number; p95: number };
console.warn(`${mode} ${w}×${h} · renderer: ${renderer} · median ${r.median.toFixed(1)} fps · 95th percentile ${r.p95.toFixed(1)} fps`);
await browser.close();
await s.close();
