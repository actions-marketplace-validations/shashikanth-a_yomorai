import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const provenance = JSON.parse(readFileSync(join(root, 'src', 'data', 'provenance.json'), 'utf8')) as { review: { id: string; baseSha: string; headSha: string; pr: { number: number; title: string } }; otherReviews: { reviewId: string; pr: { number: number; title: string } }[]; evidence: { file: string; sha256: string }[] };
const html = readFileSync(join(dist, 'index.html'), 'utf8');

const sizes = [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }] as const;

async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    const step = innerHeight * 0.8;
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
  });
}

test.describe('first viewport', () => {
  for (const s of sizes) {
    test(`[LAND-002] headline, one-line explanation and primary CTA are visible without scrolling at ${s.width}×${s.height}`, async ({ page }) => {
      await page.setViewportSize(s);
      await page.goto('/');
      const inView = async (sel: string) => {
        const box = await page.locator(sel).first().boundingBox();
        expect(box, sel).not.toBeNull();
        expect(box!.y, sel).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height, sel).toBeLessThanOrEqual(s.height);
      };
      await expect(page.locator('h1')).toHaveText('Know what your pull request actually changed.');
      await inView('h1');
      await inView('.hero .sub');
      await inView('.hero .cta-row .btn.primary');
      await expect(page.locator('.hero .cta-row .btn.primary')).toHaveText(/Self-host it/);
    });
  }
});

test('[LAND-001] the page covers the required content', async ({ page }) => {
  await page.goto('/');
  const text = (await page.evaluate(() => [...document.querySelectorAll('header, main, footer')].map((e) => e.textContent).join(' '))).replace(/\s+/g, ' ');
  const must: [string, RegExp][] = [
    ['value proposition', /reports only what the PR didn't mean to change/],
    ['how a review works', /INTENT.*CAPTURE.*COMPARE.*CLASSIFY.*REPORT/i],
    ['capabilities', /layout shift.*removed control.*lost accessible name.*broken navigation.*LCP.*new console error/],
    ['a real review', new RegExp(provenance.review.id)],
    ['evidence', /Provenance manifest/],
    ['architecture', /Worker.*Workflow.*Browser Run.*D1.*R2/],
    ['security and privacy model', /Approval is bound to the exact commit.*Production is read-only by enforcement.*Credentials never reach a model or a log/],
    ['bring your own infrastructure', /There is no Yomorai server\. There is nothing to sign up for\./],
    ['open source', /MIT/],
    ['quick start', /yomorai init.*yomorai doctor.*yomorai review --production/],
    ['install CTA', /Self-host on Cloudflare.*Run it locally with the CLI/],
  ];
  for (const [what, re] of must) expect(text, what).toMatch(re);
  await expect(page.locator('a[href^="/docs/"]').first()).toBeVisible();
  expect(await page.locator('#start details').count()).toBeGreaterThanOrEqual(6);
  await expect(page.locator('#report .md h3').first()).toBeAttached();
});

test('[LAND-003] every review id, SHA and PR title on the page resolves to the provenance manifest', async ({ page }) => {
  await page.goto('/');
  const text = await page.locator('body').innerText();
  const ids = new Set([provenance.review.id, ...provenance.otherReviews.map((r) => r.reviewId)]);
  for (const m of text.matchAll(/rev_[0-9a-z]+/g)) expect(ids.has(m[0]), m[0]).toBe(true);
  const shas = [provenance.review.baseSha, provenance.review.headSha];
  for (const m of text.matchAll(/\b[0-9a-f]{7,40}\b/g)) {
    if (/^\d+$/.test(m[0])) continue;
    expect(shas.some((s) => s.startsWith(m[0])), m[0]).toBe(true);
  }
  const titles = new Set([provenance.review.pr.title, ...provenance.otherReviews.map((r) => r.pr.title)]);
  for (const m of text.matchAll(/PR #(\d+) “([^”]+)”/g)) expect(titles.has(m[2]!), m[0]).toBe(true);
  for (const e of provenance.evidence) expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
  const res = await page.request.get('/evidence/provenance.json');
  expect(res.ok()).toBe(true);
});

test('[LAND-003] no unresolved placeholder reaches the built output', () => {
  const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  for (const bad of ['<n>', '<sha7>', '<x>', '<id>', '<title>', '&lt;n&gt;', '&lt;sha7&gt;', 'undefined', 'NaN', '[object Object]', 'TODO', 'lorem']) {
    const body = bad === '<title>' ? visible.replace(/<title>[^<]+<\/title>/, '') : visible;
    expect(body.includes(bad), bad).toBe(false);
  }
});

test.describe('set pieces by keyboard, with equivalents', () => {
  test('[LAND-005] specimens: the hero still carries a text equivalent', async ({ page }) => {
    await page.goto('/');
    const still = page.locator('[data-stage="hero"] [role="img"]');
    await expect(still).toHaveAttribute('aria-label', /production and preview captures/);
    await expect(page.locator('#gl')).toHaveAttribute('aria-hidden', 'true');
  });

  test('[LAND-005] exploded page: rail buttons, findings and the table view work from the keyboard', async ({ page }) => {
    await page.goto('/');
    const dom = page.locator('.rail-btn[data-jump="dom"]');
    await dom.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.rail-item[data-plate="dom"]')).toHaveAttribute('data-on', 'true');
    const diff = page.locator('.diff-btn').first();
    await diff.focus();
    await expect(page.locator('#readout')).toContainText(await diff.getAttribute('data-diff') ?? 'F-');
    await page.locator('.rail [data-view-toggle]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#capture-table table').first()).toBeVisible();
    await expect(page.locator('#capture-table tbody th', { hasText: 'Accessibility tree' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#capture-table')).toBeHidden();
  });

  test('[LAND-005] tolerance lens: lens position and tolerance are real inputs', async ({ page }) => {
    await page.goto('/');
    await page.locator('#compare').scrollIntoViewIfNeeded();
    const x = page.locator('#lens-x');
    await expect(x).toBeAttached({ timeout: 15_000 });
    const regions = page.locator('.ctl .l', { hasText: 'Regions above tolerance' }).locator('.v');
    await expect(regions).not.toHaveText('…', { timeout: 15_000 });
    const before = await x.inputValue();
    await page.locator('.lens-ring').focus();
    await page.keyboard.press('ArrowRight');
    await expect(x).not.toHaveValue(before);
    await expect(x).toHaveAttribute('aria-valuetext', /lens over .*percent of pixels differ/);
    const pixels = page.locator('.ctl .l', { hasText: 'Pixels above tolerance' }).locator('.v');
    const tol = page.locator('#lens-tol');
    await tol.focus();
    await page.keyboard.press('Home');
    await expect(tol).toHaveValue('0.01');
    await page.waitForTimeout(300);
    const n0 = Number(await regions.innerText());
    const p0 = parseFloat(await pixels.innerText());
    await page.keyboard.press('End');
    await expect(tol).toHaveValue('0.6');
    // A higher tolerance admits fewer pixels; the region counter is recomputed from the same mask.
    await expect.poll(async () => parseFloat(await pixels.innerText())).toBeLessThan(p0);
    expect(Number.isInteger(Number(await regions.innerText())) && n0 > 0).toBe(true);
    await page.locator('input[name="lens-mode"][value="sbs"]').check();
    await expect(page.locator('.sbs figure')).toHaveCount(2);
  });

  test('[LAND-005] trays: every pin is a button that names its finding', async ({ page }) => {
    await page.goto('/');
    const pin = page.locator('[data-pin-id]').first();
    await pin.focus();
    await page.keyboard.press('Enter');
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-pin-detail]')).toContainText(await pin.getAttribute('data-pin-id') ?? 'F-');
  });

  test('[LAND-005] account boundary: the six steps are buttons, with a text path', async ({ page }) => {
    await page.goto('/');
    const step = page.locator('[data-step="1"]');
    await step.focus();
    await page.keyboard.press('Enter');
    await expect(step).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('[data-step-note]')).toContainText('Approval gate');
    await expect(page.locator('.path-list li')).toHaveCount(6);
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  for (const s of sizes) {
    test(`[LAND-005] at ${s.width}px nothing moves on scroll and every plate is present as a still`, async ({ page }) => {
      await page.setViewportSize(s);
      const scene: string[] = [];
      page.on('request', (r) => { if (/scene\.[\w-]+\.js/.test(r.url())) scene.push(r.url()); });
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'stills');
      const positions = async () => page.evaluate(() => [...document.querySelectorAll('.pin-btn, .rail-item, .reveal, .tag3d, .capture-stills img')].map((e) => getComputedStyle(e).transform + '|' + getComputedStyle(e).opacity));
      const a = await positions();
      await scrollThrough(page);
      const b = await positions();
      expect(b).toEqual(a);
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
      expect(scene).toEqual([]);
      if (s.width >= 700) await expect(page.locator('.capture-stills figure')).toHaveCount(5);
      else await expect(page.locator('.rail-item .mini')).toHaveCount(5);
      for (const name of ['Pixels', 'DOM', 'Accessibility tree', 'Performance', 'Where they disagree']) await expect(page.locator('#capture h3', { hasText: name }).first()).toBeAttached();
      await expect(page.locator('.sbs figure')).toHaveCount(2, { timeout: 15_000 }).catch(async () => {
        await page.locator('#compare').scrollIntoViewIfNeeded();
        await expect(page.locator('.sbs figure')).toHaveCount(2);
      });
    });
  }
});

test('[LAND-004] no request leaves the origin and no cookie is set', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const foreign: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (!['data:', 'blob:'].includes(u.protocol) && u.origin !== origin) foreign.push(r.url()); });
  await page.goto('/');
  await scrollThrough(page);
  await page.waitForTimeout(1500);
  expect(foreign).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
});

for (const reduced of [false, true]) {
  test(`[LAND-005] axe reports no serious or critical violations (${reduced ? 'reduced motion' : 'full motion'})`, async ({ browser, baseURL }) => {
    for (const s of sizes) {
      const ctx = await browser.newContext({ viewport: s, reducedMotion: reduced ? 'reduce' : 'no-preference', baseURL });
      const page = await ctx.newPage();
      await page.goto('/');
      await scrollThrough(page);
      await page.evaluate(() => scrollTo(0, 0));
      // Let one-shot settles (tray pins, line reveals) finish before measuring.
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 10_000 });
      // Lay out every chapter so axe measures real colours and sizes.
      await page.addStyleTag({ content: '.chapter { content-visibility: visible !important; }' });
      await page.addScriptTag({ content: axe.source });
      const result = await page.evaluate(async () => (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
      const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`), `${s.name}`).toEqual([]);
      await ctx.close();
    }
  });
}

test('[LAND-005] colour tokens meet the contrast ratios in the design table', () => {
  const css = readFileSync(join(root, 'src', 'styles', 'global.css'), 'utf8');
  const token = (name: string) => { const m = new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(css); expect(m, name).not.toBeNull(); return m![1]!; };
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const paper = token('paper'), night = token('night');
  const scoped = (theme: 'paper' | 'night', name: string): string => {
    const block = new RegExp(`\\[data-theme='${theme}'\\]\\s*\\{([^}]*)\\}`).exec(css)![1]!;
    const v = new RegExp(`--${name}:\\s*([^;]+);`).exec(block)![1]!.trim();
    const ref = /^var\(--([\w-]+)\)$/.exec(v);
    return ref ? token(ref[1]!) : v;
  };
  const pairs: [string, string, string, number][] = [
    ['ink on paper', token('ink'), paper, 15.9], ['ink-muted on paper', token('ink-muted'), paper, 5.6],
    ['bone on night', token('bone'), night, 16.0], ['bone-muted on night', token('bone-muted'), night, 7.6],
    ['signal on night', token('signal'), night, 5.8], ['signal-ink on paper', token('signal-ink'), paper, 5.1],
    ['intended on paper', scoped('paper', 'intended'), paper, 5.5], ['intended on night', scoped('night', 'intended'), night, 10.3],
    ['caution on paper', scoped('paper', 'caution'), paper, 5.1], ['caution on night', scoped('night', 'caution'), night, 10.6],
    ['ambient on paper', scoped('paper', 'ambient'), paper, 6.1], ['ambient on night', scoped('night', 'ambient'), night, 8.8],
  ];
  for (const [name, fg, bg, spec] of pairs) {
    const r = ratio(fg, bg);
    expect(r, name).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(r - spec), `${name}: ${r.toFixed(2)} vs ${spec}`).toBeLessThan(0.35);
  }
  // Signal is never text on paper: on paper, signal-coloured text uses signal-ink.
  expect(scoped('paper', 'signal-text').toLowerCase()).toBe(token('signal-ink').toLowerCase());
  for (const banned of [/#[89a-f][0-9a-f]00[89a-f][0-9a-f]\b/i, /purple|violet/i]) expect(css).not.toMatch(banned);
});

test.describe('scenes', () => {
  test('[LAND-006] the shared WebGL canvas draws the exploded page and holds its frame rate', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-gl', 'on', { timeout: 30_000 });
    expect(await page.locator('canvas#gl').count()).toBe(1);
    expect(await page.locator('canvas').count()).toBeLessThanOrEqual(5); // one WebGL canvas; the rest are 2D (stills, lens)
    const renderer = String(await page.evaluate('(() => { const c = document.createElement("canvas").getContext("webgl2"); const d = c && c.getExtension("WEBGL_debug_renderer_info"); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : "unknown"; })()'));
    await page.evaluate('(() => { const el = document.querySelector("[data-pin]"); scrollTo(0, el.getBoundingClientRect().top + scrollY - 56 + 0.8 * (el.offsetHeight - innerHeight + 56)); })()');
    await page.waitForTimeout(1500);
    const box = (await page.locator('[data-stage="exploded"]').boundingBox())!;
    const { PNG } = await import('pngjs');
    const png = PNG.sync.read(await page.screenshot({ clip: box }));
    const seen = new Set<number>();
    for (let i = 0; i < png.data.length; i += 4 * 97) seen.add((png.data[i]! >> 4) * 256 + (png.data[i + 1]! >> 4) * 16 + (png.data[i + 2]! >> 4));
    expect(seen.size, 'distinct colours in the scene').toBeGreaterThan(40);
    const fps = (await page.evaluate(`(async () => {
      const el = document.querySelector('[data-pin]'); const top = el.getBoundingClientRect().top + scrollY - 56; const span = el.offsetHeight - innerHeight + 56;
      const times = []; let i = 0; const N = 180;
      await new Promise((done) => { function tick(t) { times.push(t); scrollTo(0, top + span * (0.05 + 0.9 * (i++ / N))); if (i < N) requestAnimationFrame(tick); else done(); } requestAnimationFrame(tick); });
      const d = times.slice(1).map((t, k) => t - times[k]).sort((a, b) => a - b);
      return { median: 1000 / d[Math.floor(d.length / 2)], p95: 1000 / d[Math.floor(d.length * 0.95)] };
    })()`)) as { median: number; p95: number };
    const line = `median ${fps.median.toFixed(1)} fps · 95th percentile ${fps.p95.toFixed(1)} fps · ${renderer}`;
    test.info().annotations.push({ type: 'frame rate', description: line });
    console.log('[frame rate] ' + line);
    if (/swiftshader/i.test(renderer)) test.info().annotations.push({ type: 'note', description: 'software rasteriser: frame rate recorded, not judged' });
    else expect(fps.median).toBeGreaterThanOrEqual(55);
  });
});

test('[LAND-006] Lighthouse mobile on the production build meets the budget (LCP ≤ 2.0 s, CLS ≤ 0.02, TBT ≤ 200 ms)', async ({ baseURL }) => {
  test.setTimeout(180_000);
  const { measure, BUDGET } = await import('../scripts/lighthouse.ts');
  const r = await measure(baseURL!);
  const line = `LCP ${r.lcpMs} ms · CLS ${r.cls} · TBT ${r.tbtMs} ms · performance ${r.performance} · LCP element ${r.lcpElement}`;
  test.info().annotations.push({ type: 'lighthouse', description: line });
  console.log('[lighthouse] ' + line);
  expect(r.lcpElement).toContain('h1');
  expect.soft(r.lcpMs).toBeLessThanOrEqual(BUDGET.lcpMs);
  expect.soft(r.cls).toBeLessThanOrEqual(BUDGET.cls);
  expect.soft(r.tbtMs).toBeLessThanOrEqual(BUDGET.tbtMs);
});
