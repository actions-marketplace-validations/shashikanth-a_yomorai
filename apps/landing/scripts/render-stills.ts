/**
 * Renders the stills from the live scenes (same code, same data) with headless
 * Chromium. They are the first paint of every 3D stage and the whole of the
 * reduced-motion, no-WebGL and Save-Data path.
 *
 *   pnpm --filter @yomorai/landing stills
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from './serve.ts';

const here = fileURLToPath(new URL('..', import.meta.url));
const out = join(here, 'public', 'stills');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'yomorai-stills-'));

const PIN: Record<string, number> = { 'plate-pixels': 0.235, 'plate-dom': 0.36, 'plate-a11y': 0.47, 'plate-perf': 0.575, disagree: 0.8 };
const s = await serve();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.goto(s.url + '/?studio', { waitUntil: 'load' });
await page.waitForFunction(() => document.documentElement.dataset.gl === 'on', null, { timeout: 30_000 });
await page.evaluate(() => document.fonts.ready);
const manifest: Record<string, { src: string; width: number; height: number; avif: string | null }> = {};

async function shoot(name: string, selector: string) {
  await page.waitForTimeout(900);
  const el = page.locator(selector);
  const box = (await el.boundingBox())!;
  const png = join(tmp, name + '.png');
  const jpg = join(out, name + '.jpg');
  await el.screenshot({ path: png });
  await el.screenshot({ path: jpg, type: 'jpeg', quality: 80 });
  let avif: string | null = null;
  try { execFileSync('avifenc', ['-q', '56', '-s', '4', png, join(out, name + '.avif')], { stdio: 'ignore' }); avif = `stills/${name}.avif`; } catch { /* encoder not installed: the JPEG is used */ }
  manifest[name] = { src: `stills/${name}.jpg`, width: Math.round(box.width), height: Math.round(box.height), avif };
  console.log(name, Math.round(box.width) + '×' + Math.round(box.height), 'jpeg', Math.round(statSync(jpg).size / 1024) + ' KB', avif ? 'avif ' + Math.round(statSync(join(out, name + '.avif')).size / 1024) + ' KB' : '');
}

await shoot('hero', '[data-stage="hero"]');
for (const [name, p] of Object.entries(PIN)) {
  await page.evaluate((p) => { const el = document.querySelector('[data-pin]') as HTMLElement; const top = el.getBoundingClientRect().top + scrollY; scrollTo(0, top - 56 + p * (el.offsetHeight - (innerHeight - 56))); }, p);
  await shoot(name, '[data-stage="exploded"]');
}
await page.evaluate(() => document.querySelector('[data-stage="boundary"]')!.scrollIntoView({ block: 'center' }));
await page.waitForTimeout(400);
await page.evaluate(() => (window as unknown as { __yomorai: { setWalk(u: number): void } }).__yomorai.setWalk(2.62));
await shoot('boundary', '[data-stage="boundary"]');
await browser.close();
await s.close();
rmSync(tmp, { recursive: true, force: true });
writeFileSync(join(here, 'src', 'data', 'stills.json'), JSON.stringify(manifest, null, 1));
