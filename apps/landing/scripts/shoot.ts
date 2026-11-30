/** Development aid: screenshots of the built site. `tsx scripts/shoot.ts <outDir> '<json shots>'` */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from './serve.ts';

interface Shot { name: string; w?: number; h?: number; reduced?: boolean; y?: number; sel?: string; pin?: number; query?: string; wait?: number; full?: boolean; eval?: string; clip?: boolean }
const out = process.argv[2]!;
const shots = JSON.parse(process.argv[3]!) as Shot[];
mkdirSync(out, { recursive: true });
const s = await serve();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const shot of shots) {
  const ctx = await browser.newContext({ viewport: { width: shot.w ?? 1440, height: shot.h ?? 900 }, reducedMotion: shot.reduced ? 'reduce' : 'no-preference', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${shot.name}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => console.log(`[${shot.name}] pageerror: ${e.message}`));
  await page.goto(s.url + '/' + (shot.query ?? ''), { waitUntil: 'load' });
  await page.waitForTimeout(shot.wait ?? 1500);
  if (shot.sel) await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), shot.sel);
  if (shot.pin !== undefined) await page.evaluate((p) => { const el = document.querySelector('[data-pin]') as HTMLElement; const top = el.getBoundingClientRect().top + scrollY; scrollTo(0, top - 56 + p * (el.offsetHeight - (innerHeight - 56))); }, shot.pin);
  if (shot.y !== undefined) await page.evaluate((y) => scrollBy(0, y), shot.y);
  if (shot.eval) await page.evaluate(shot.eval);
  await page.waitForTimeout(shot.sel || shot.pin !== undefined || shot.eval ? 1400 : 200);
  await page.screenshot({ path: `${out}/${shot.name}.png`, fullPage: shot.full ?? false });
  await ctx.close();
}
await browser.close();
await s.close();
