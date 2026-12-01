/**
 * Development aid: screenshots of the built site on a real GPU.
 *   tsx scripts/shoot.ts <outDir> '<json shots>' [baseUrl]
 * A shot: { name, w?, h?, reduced?, sel?, pin? (0…1 through the capture), times? (ms after load, one file each), wait?, eval?, full? }
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from './serve.ts';

interface Shot {
  name: string;
  w?: number;
  h?: number;
  reduced?: boolean;
  sel?: string;
  pin?: number | number[];
  times?: number[];
  wait?: number;
  eval?: string;
  full?: boolean;
  query?: string;
  y?: number;
}
const out = process.argv[2]!;
const shots = JSON.parse(process.argv[3]!) as Shot[];
mkdirSync(out, { recursive: true });
const s = process.argv[4] ? null : await serve();
const base = process.argv[4] ?? s!.url;
const browser = await chromium.launch({ args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
for (const shot of shots) {
  const ctx = await browser.newContext({ viewport: { width: shot.w ?? 1440, height: shot.h ?? 900 }, reducedMotion: shot.reduced ? 'reduce' : 'no-preference', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.warn(`[${shot.name}] ${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => console.warn(`[${shot.name}] pageerror: ${e.message}`));
  await page.goto(base + '/' + (shot.query ?? ''), { waitUntil: 'load' });
  if (shot.times) {
    await page.waitForFunction(() => document.querySelector('[data-scan]')?.hasAttribute('data-ready'), null, { timeout: 10_000 }).catch(() => undefined);
    const t0 = Date.now();
    for (const t of shot.times) {
      const d = t - (Date.now() - t0);
      if (d > 0) await page.waitForTimeout(d);
      await page.screenshot({ path: `${out}/${shot.name}-t${(t / 1000).toFixed(1)}.png` });
    }
    await ctx.close();
    continue;
  }
  await page.waitForTimeout(shot.wait ?? 1200);
  if (shot.sel) await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), shot.sel);
  if (shot.y !== undefined) await page.evaluate((y) => scrollBy(0, y), shot.y);
  if (shot.eval) await page.evaluate(shot.eval);
  const pins = shot.pin === undefined ? [] : Array.isArray(shot.pin) ? shot.pin : [shot.pin];
  if (pins.length) {
    // Walk into the pinned section first so the scene loads, then visit each position in order.
    await page.evaluate(() => {
      const el = document.querySelector('[data-pin]') as HTMLElement;
      scrollTo(0, el.getBoundingClientRect().top + scrollY - 56);
    });
    await page.waitForFunction(() => document.documentElement.dataset.gl === 'on' || document.documentElement.dataset.mode === 'stills', null, { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    for (const p of pins) {
      await page.evaluate((p) => {
        const el = document.querySelector('[data-pin]') as HTMLElement;
        const hd = (document.querySelector('.site-head') as HTMLElement).offsetHeight;
        const top = el.getBoundingClientRect().top + scrollY - hd;
        scrollTo(0, top + p * (el.offsetHeight - (innerHeight - hd)));
      }, p);
      await page.waitForTimeout(900);
      const info = await page.evaluate(() => {
        const y = (window as unknown as { __yomorai?: { progress(): number } }).__yomorai;
        return y ? y.progress().toFixed(3) : 'n/a';
      });
      console.warn(`${shot.name} pin ${p.toFixed(3)} → timeline ${info}`);
      await page.screenshot({ path: `${out}/${shot.name}-${String(Math.round(p * 100)).padStart(3, '0')}.png` });
    }
    await ctx.close();
    continue;
  }
  await page.waitForTimeout(shot.sel || shot.eval ? 1400 : 200);
  await page.screenshot({ path: `${out}/${shot.name}.png`, fullPage: shot.full ?? false });
  await ctx.close();
}
await browser.close();
await s?.close();
