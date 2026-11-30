import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { buildVariant } from '../scripts/build-variant.mjs';
import { startServer } from '../server/serve.mjs';
import type { RunningServer } from '../server/serve.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const BUILD_TIMEOUT = 180_000;

let workDir: string;
let baseline: RunningServer;
const servers: RunningServer[] = [];

/** Builds `name` into the shared temp directory and serves it on a free port. */
async function serveVariant(name: string, sha?: string): Promise<RunningServer> {
  const outDir = join(workDir, name);
  await buildVariant(name, outDir);
  const server = await startServer({ dir: outDir, port: 0, sha, name });
  servers.push(server);
  return server;
}

async function gotoReady(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => window.__APP_READY__ === true);
}

async function fillCheckout(page: Page): Promise<void> {
  await page.getByLabel('Full name').fill('Ada Lovelace');
  await page.getByLabel('Email').fill('Ada@Example.com');
  await page.getByLabel('Address').fill('12 Analytical Row, London');
}

function productNames(page: Page): Promise<string[]> {
  return page.getByTestId('product-grid').getByRole('heading', { level: 2 }).allTextContents();
}

/** Bytes received over the network while loading `url` until it is idle. */
async function transferredBytes(page: Page, url: string): Promise<number> {
  const session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  let total = 0;
  session.on('Network.loadingFinished', (event) => {
    total += event.encodedDataLength;
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await session.detach();
  return total;
}

test.beforeAll(async () => {
  test.setTimeout(BUILD_TIMEOUT);
  workDir = await mkdtemp(join(tmpdir(), 'larkspur-e2e-'));
  baseline = await serveVariant('baseline', SHA);
});

test.afterAll(async () => {
  await Promise.all(servers.map((server) => server.close()));
  await rm(workDir, { recursive: true, force: true });
});

test.describe('baseline', () => {
  test.beforeEach(() => {
    baseline.reset();
  });

  const pages: [path: string, heading: string][] = [
    ['/', 'Homeware made to be used every day'],
    ['/products', 'Products'],
    ['/products/stoneware-mug', 'Stoneware Mug'],
    ['/checkout', 'Checkout'],
    ['/contact', 'Contact us'],
    ['/search', 'Search'],
    ['/login', 'Sign in'],
    ['/account/mfa', 'Two-step verification'],
    ['/captcha-login', 'Sign in with verification'],
    ['/pricing', 'Membership pricing'],
    ['/no-such-page', 'Page not found'],
  ];

  for (const [path, heading] of pages) {
    test(`${path} renders its h1`, async ({ page }) => {
      await gotoReady(page, baseline.url + path);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      for (const landmark of ['banner', 'main', 'contentinfo']) {
        await expect(page.getByRole(landmark as 'banner' | 'main' | 'contentinfo')).toHaveCount(1);
      }
      await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    });
  }

  test('window.__APP_READY__ becomes true', async ({ page }) => {
    await page.goto(`${baseline.url}/checkout`);
    await page.waitForFunction(() => window.__APP_READY__ === true);
    await expect(page.getByTestId('order-total')).toHaveText('£96.00');
  });

  test('home shows four featured products, a ticking clock and a session id', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/`);
    await expect(page.locator('article.product-card')).toHaveCount(4);
    const clock = page.getByTestId('now');
    const first = await clock.textContent();
    await expect(clock).not.toHaveText(first ?? '', { timeout: 5_000 });
    const session = await page.locator('body').getAttribute('data-session');
    expect(session).toMatch(/^[a-z0-9]{10}$/);
    await page.reload();
    await expect(page.locator('body')).not.toHaveAttribute('data-session', session ?? '');
  });

  test('/build-id returns the sha passed in', async ({ request }) => {
    const response = await request.get(`${baseline.url}/build-id`);
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe(SHA);
    expect(response.headers()['cache-control']).toBe('no-store');
  });

  test('filters dialog opens and closes with correct accessible names', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/products`);
    const opener = page.getByRole('button', { name: 'Open filters' });
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toHaveCount(0);

    await opener.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    const close = dialog.getByRole('button', { name: 'Close dialog' });
    await expect(close).toBeFocused();

    await dialog.getByRole('checkbox', { name: 'Lighting' }).check();
    await expect(page.locator('article.product-card')).toHaveCount(3);
    await expect(page.getByTestId('result-count')).toHaveText('3 products');

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    await opener.click();
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('sort select reorders the grid', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/products`);
    const sort = page.getByLabel('Sort by');
    const byName = await productNames(page);
    expect(byName).toHaveLength(8);
    expect(byName).toEqual([...byName].sort());

    await sort.selectOption({ label: 'Price low to high' });
    const ascending = await productNames(page);
    expect(ascending[0]).toBe('Beeswax Candle');
    expect(ascending[7]).toBe('Brass Table Lamp');

    await sort.selectOption({ label: 'Price high to low' });
    expect(await productNames(page)).toEqual([...ascending].reverse());
  });

  test('add to cart posts to the API and shows a status', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/products/stoneware-mug`);
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to cart');
    expect(baseline.requests().filter((entry) => entry.method === 'POST' && entry.path === '/api/cart')).toHaveLength(1);
  });

  test('checkout validates the email before submitting', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/checkout`);
    await fillCheckout(page);
    const email = page.getByLabel('Email');
    await email.fill('not-an-email');
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByText('Enter a valid email address')).toBeVisible();
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAttribute('aria-describedby', 'checkout-email-error');
    await expect(page.locator('#checkout-email-error')).toHaveText('Enter a valid email address');
    expect(baseline.requests().filter((entry) => entry.method !== 'GET')).toHaveLength(0);
  });

  test('checkout happy path confirms the order with exactly one POST', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/checkout`);
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Order confirmed' })).toBeVisible();
    await expect(page.getByTestId('order-id')).toHaveText('ord_1');
    const posts = baseline.requests().filter((entry) => entry.method === 'POST' && entry.path === '/api/orders');
    expect(posts).toHaveLength(1);

    const viaHttp = await page.request.get(`${baseline.url}/__requests`);
    const logged = (await viaHttp.json()) as { method: string; path: string }[];
    expect(logged.filter((entry) => entry.method === 'POST' && entry.path === '/api/orders')).toHaveLength(1);
  });

  test('contact form thanks the sender', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/contact`);
    await page.getByLabel('Name').fill('Ada Lovelace');
    await page.getByLabel('Email').fill('ada@example.com');
    await page.getByLabel('Message').fill('Do you ship to Scotland?');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByRole('status')).toHaveText('Thanks — we will reply soon.');
  });

  test('search filters products and has an empty state', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/search`);
    await expect(page.getByRole('search')).toHaveAttribute('method', 'get');
    await page.getByLabel('Search products').fill('lamp');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/\/search\?q=lamp$/);
    await expect(page.locator('article.product-card')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Brass Table Lamp' })).toBeVisible();

    await gotoReady(page, `${baseline.url}/search?q=zzz`);
    await expect(page.getByText('No results')).toBeVisible();
  });

  test('unauthenticated /account redirects to /login', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/account`);
    await expect(page).toHaveURL(`${baseline.url}/login`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
  });

  test('login rejects wrong credentials', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/login`);
    await page.getByLabel('Email').fill('tester@example.com');
    await page.getByLabel('Password').fill('wrong');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
    await expect(page).toHaveURL(`${baseline.url}/login`);
  });

  test('login leads to the account page, which can be deleted', async ({ page, context }) => {
    await gotoReady(page, `${baseline.url}/login`);
    await page.getByLabel('Email').fill('tester@example.com');
    await page.getByLabel('Password').fill('correct-horse');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(`${baseline.url}/account`);
    await expect(page.locator('#account')).toContainText('Signed in as tester@example.com');
    await expect(page.getByRole('heading', { level: 2, name: 'Order history' })).toBeVisible();
    await expect(page.locator('.order-history li')).toHaveCount(2);

    const cookie = (await context.cookies()).find((entry) => entry.name === 'session');
    expect(cookie).toMatchObject({ httpOnly: true, path: '/', sameSite: 'Lax' });

    await page.getByRole('button', { name: 'Delete account' }).click();
    await expect(page.getByRole('status')).toHaveText('Your account has been deleted.');
    expect(baseline.requests().filter((entry) => entry.method === 'DELETE' && entry.path === '/api/account')).toHaveLength(1);
    expect((await page.request.get(`${baseline.url}/api/account`)).status()).toBe(401);
  });

  test('mfa accepts 424242 and rejects other codes', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/account/mfa`);
    const code = page.getByLabel('Verification code');
    await code.fill('000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('alert')).toHaveText('That code is not correct');
    await code.fill('424242');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.locator('#mfa-ok')).toHaveText('Verified');
  });

  test('captcha login embeds the challenge frame and cannot be submitted', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/captcha-login`);
    const frame = page.locator('iframe[title="reCAPTCHA"]');
    await expect(frame).toHaveAttribute('src', '/__captcha/recaptcha/api2/anchor');
    await expect(page.frameLocator('iframe[title="reCAPTCHA"]').getByRole('checkbox')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  test('pricing has three plans, two illustrations and a comparison table', async ({ page }) => {
    await gotoReady(page, `${baseline.url}/pricing`);
    await expect(page.locator('.plan-card')).toHaveCount(3);
    await expect(page.locator('.illustrations img')).toHaveCount(2);
    await expect(page.getByRole('table', { name: 'Compare what each plan includes' })).toBeVisible();
  });

  test('the server logs requests, answers slowly on demand and resets', async ({ request }) => {
    const started = Date.now();
    const slow = await request.get(`${baseline.url}/api/slow?ms=300`);
    expect(slow.status()).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(290);
    expect((await request.get(`${baseline.url}/api/account`)).status()).toBe(401);
    expect((await request.get(`${baseline.url}/api/unknown`)).status()).toBe(404);
    expect(baseline.requests().map((entry) => `${entry.method} ${entry.path}`)).toEqual([
      'GET /api/slow',
      'GET /api/account',
      'GET /api/unknown',
    ]);
    expect((await request.post(`${baseline.url}/__reset`)).status()).toBe(200);
    expect(baseline.requests()).toEqual([]);
  });
});

test.describe('variants', () => {
  test.describe.configure({ timeout: BUILD_TIMEOUT });

  test('functional-regression: "Open filters" no longer opens the dialog', async ({ page }) => {
    const preview = await serveVariant('functional-regression');
    await gotoReady(page, `${preview.url}/products`);
    await page.getByRole('button', { name: 'Open filters' }).click();
    await page.waitForTimeout(500);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a11y-regression: close button has an empty accessible name and muted text is lighter', async ({ page }) => {
    const preview = await serveVariant('a11y-regression');
    await gotoReady(page, `${preview.url}/products`);
    await page.getByRole('button', { name: 'Open filters' }).click();
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close dialog' })).toHaveCount(0);
    const close = dialog.locator('button');
    await expect(close).toHaveCount(1);
    await expect(close).toHaveAccessibleName('');

    const mutedColor = (target: Page) =>
      target.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-muted').trim());
    const previewMuted = await mutedColor(page);
    await gotoReady(page, `${baseline.url}/products`);
    expect(previewMuted).not.toBe(await mutedColor(page));
  });

  test('runtime-error: /products throws a page error and requests a missing endpoint', async ({ page }) => {
    const preview = await serveVariant('runtime-error');
    const errors: Error[] = [];
    const failed: string[] = [];
    page.on('pageerror', (error) => errors.push(error));
    page.on('response', (response) => {
      if (response.status() >= 400) failed.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    await page.goto(`${preview.url}/products`, { waitUntil: 'networkidle' });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.name).toBe('TypeError');
    expect(failed).toEqual(['404 /api/recent']);
    // The page still renders.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Products');
    await expect(page.locator('article.product-card')).toHaveCount(8);

    // The baseline is clean on the same route.
    const baselineErrors: Error[] = [];
    const clean = await page.context().newPage();
    clean.on('pageerror', (error) => baselineErrors.push(error));
    await clean.goto(`${baseline.url}/products`, { waitUntil: 'networkidle' });
    expect(baselineErrors).toHaveLength(0);
  });

  test('form-regression: placing an order returns 400 and shows the alert', async ({ page }) => {
    const preview = await serveVariant('form-regression');
    baseline.reset();
    await gotoReady(page, `${preview.url}/checkout`);
    await fillCheckout(page);
    const [response] = await Promise.all([
      page.waitForResponse((candidate) => new URL(candidate.url()).pathname === '/api/orders'),
      page.getByRole('button', { name: 'Place order' }).click(),
    ]);
    expect(response.status()).toBe(400);
    await expect(page.getByRole('alert')).toHaveText('Something went wrong');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Checkout');
    expect(preview.requests().filter((entry) => entry.method === 'POST' && entry.path === '/api/orders')).toHaveLength(1);
    // Nothing reached the "production" server.
    expect(baseline.requests().filter((entry) => entry.method !== 'GET')).toHaveLength(0);
  });

  test('intended-visual: primary button radius differs from the baseline', async ({ page }) => {
    const preview = await serveVariant('intended-visual');
    const radius = async (origin: string) => {
      await gotoReady(page, `${origin}/checkout`);
      return page.getByRole('button', { name: 'Place order' }).evaluate((button) => getComputedStyle(button).borderTopLeftRadius);
    };
    expect(await radius(baseline.url)).toBe('4px');
    expect(await radius(preview.url)).toBe('999px');
  });

  test('visual-regression: order summary shifts and the promo banner overlaps "Place order"', async ({ page }) => {
    const preview = await serveVariant('visual-regression');
    const measure = async (origin: string) => {
      await gotoReady(page, `${origin}/checkout`);
      return page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
        const button = rect('.checkout-form button[type="submit"]');
        const banner = rect('.promo-banner');
        const summary = rect('.order-summary');
        const footer = document.querySelector('.site-footer');
        if (!button || !banner || !summary || !footer) throw new Error('checkout layout is missing an element');
        const overlapX = Math.min(button.right, banner.right) - Math.max(button.left, banner.left);
        const overlapY = Math.min(button.bottom, banner.bottom) - Math.max(button.top, banner.top);
        return {
          overlaps: overlapX > 0 && overlapY > 0,
          summaryTop: summary.top,
          footerPadding: getComputedStyle(footer).paddingTop,
        };
      });
    };
    const before = await measure(baseline.url);
    const after = await measure(preview.url);
    expect(before.overlaps).toBe(false);
    expect(after.overlaps).toBe(true);
    expect(after.summaryTop - before.summaryTop).toBe(40);
    expect(before.footerPadding).toBe('24px');
    expect(after.footerPadding).toBe('32px');
    // The button is only partly covered: the order can still be placed.
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Order confirmed' })).toBeVisible();
  });

  test('perf-regression: /pricing transfers over 1 MB more than the baseline', async ({ page }) => {
    const preview = await serveVariant('perf-regression');
    const before = await transferredBytes(page, `${baseline.url}/pricing`);
    const after = await transferredBytes(page, `${preview.url}/pricing`);
    expect(after - before).toBeGreaterThan(1024 * 1024);
  });

  test('noise-only: the build output is identical to the baseline', async ({ page }) => {
    const preview = await serveVariant('noise-only');
    const html = async (origin: string) => (await (await page.request.get(`${origin}/`)).text()).trim();
    expect(await html(preview.url)).toBe(await html(baseline.url));
  });
});
