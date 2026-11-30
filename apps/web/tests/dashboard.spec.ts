import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test as base, expect, type Page } from '@playwright/test';
import type { CreateTokenResponse, Finding, FindingDetail, Page as ApiPage, ReviewDetail, ReviewSummary, TestCandidate, UsageResponse } from '@yomorai/schemas';
import type { BackendInfo, BackendManifest } from './backend.ts';
import { MANIFEST } from './global-setup.ts';

/**
 * The dashboard against real backends. Every number on screen is compared
 * with what the API returned for the same review; nothing here is a fixture.
 */
const manifest = (): BackendManifest => JSON.parse(readFileSync(MANIFEST, 'utf8')) as BackendManifest;
type Name = keyof BackendManifest['backends'];
const be = (name: Name): BackendInfo => manifest().backends[name];
const R = '/larkspur/shop';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

async function api<T>(name: Name, path: string, init: RequestInit = {}, token?: string): Promise<{ status: number; body: T }> {
  const b = be(name);
  const res = await fetch(b.url + path, { ...init, headers: { authorization: 'Bearer ' + (token ?? b.token), 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

/** Opens a dashboard path, signed in with the backend's token (or the one given). */
async function open(page: Page, name: Name, path: string, token?: string): Promise<void> {
  const b = be(name);
  await page.goto(b.url + path + '#token=' + (token ?? b.token));
}

const usd = (value: number | null) => {
  if (value === null) return '—';
  const abs = Math.abs(value);
  const digits = abs >= 1 ? 2 : abs >= 0.01 ? 3 : abs >= 0.0001 ? 5 : 8;
  return '$' + value.toFixed(digits);
};

/**
 * Finding ids are numbered in analysis order, and how many environmental
 * differences (the ticking clock) a run records varies, so tests pick a
 * finding by what it is rather than by its position.
 */
async function findingWhere(name: Name, what: string, pred: (f: Finding) => boolean): Promise<string> {
  const { body } = await api<Finding[]>(name, '/api/reviews/' + be(name).reviewId + '/findings');
  const f = body.find(pred);
  expect(f, 'the ' + name + ' review has ' + what).toBeDefined();
  return f!.id;
}
const orderSummaryShift = () => findingWhere('visual', 'a layout-shift finding for the order summary', (x) => x.observation.kind === 'layout_shift' && x.observation.summary.includes('Order summary'));
const assessedFinding = () =>
  findingWhere('visual', 'a finding with an AI assessment whose proposal the gate changed', (x) => x.assessment !== null && x.gate.proposed !== null && (x.gate.proposed !== x.gate.decided || x.gate.proposedSeverity !== x.gate.decidedSeverity));
const buttonNameViolation = () => findingWhere('a11y', 'a new button-name axe violation', (x) => x.observation.kind === 'axe_violation' && x.observation.summary.startsWith('New accessibility violation button-name'));
const brokenDialog = () => findingWhere('functional', 'a broken-dialog finding', (x) => x.observation.kind === 'broken_modal' && x.observation.summary.includes('leaves a dialog open in production and no dialog in preview'));

/** Every test also checks that no request left the dashboard's origin. */
const test = base.extend<{ offOrigin: string[] }>({
  offOrigin: [
    async ({ page }, use) => {
      const seen: string[] = [];
      page.on('request', (r) => {
        const u = r.url();
        if (u.startsWith('data:') || u.startsWith('blob:')) return;
        const origins = Object.values(manifest().backends).map((b) => new URL(b.url).origin);
        if (!origins.includes(new URL(u).origin)) seen.push(u);
      });
      await use(seen);
      expect(seen, 'requests that left the origin').toEqual([]);
    },
    { auto: true },
  ],
});

test.describe('repositories and reviews', () => {
  test('[DASH-007] the repository list shows the real repository; a repository with no reviews has an empty state with no example rows', async ({ page }) => {
    await open(page, 'visual', '/');
    const row = page.getByTestId('repo-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('larkspur/shop');
    await expect(row).toContainText('Tidy footer spacing');

    await open(page, 'empty', '/');
    await expect(page.getByTestId('repo-row')).toContainText('No reviews yet.');
    await open(page, 'empty', R + '/reviews');
    await expect(page.getByRole('heading', { name: 'No reviews yet' })).toBeVisible();
    await expect(page.getByTestId('review-row')).toHaveCount(0);
    await expect(page.locator('table')).toHaveCount(0);
    for (const screen of ['tests', 'audit']) {
      await open(page, 'empty', R + '/' + screen);
      await expect(page.locator('.state-panel')).toBeVisible();
      await expect(page.locator('tbody tr')).toHaveCount(0);
    }
  });

  test('[DASH-003] the review list shows status, head SHA and classification counts from the API', async ({ page }) => {
    const { body } = await api<ApiPage<ReviewSummary>>('visual', '/api/repos/larkspur/shop/reviews');
    const s = body.items[0]!;
    await open(page, 'visual', R + '/reviews');
    const row = page.getByTestId('review-row');
    await expect(row).toHaveCount(body.items.length);
    await expect(row.first()).toContainText('Completed');
    await expect(row.first()).toContainText(s.headSha.slice(0, 7));
    await expect(row.first()).toContainText('#' + s.prNumber);
    for (const [cls, label] of [['unintended_change', 'Unintended'], ['intended_change', 'Intended'], ['environmental_difference', 'Environmental']] as const) {
      await expect(row.first().getByTitle(label + ': ' + s.findings![cls], { exact: true })).toBeVisible();
    }
    await expect(row.first()).toContainText(usd(s.costUsd));
  });

  test('[DASH-003] the review detail shows stages, intent, findings grouped by severity and category, coverage and cost', async ({ page }) => {
    const b = be('visual');
    const { body: d } = await api<ReviewDetail>('visual', '/api/reviews/' + b.reviewId);
    await open(page, 'visual', R + '/reviews/' + b.reviewId);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(d.summary.prTitle!);
    const stages = page.getByTestId('timeline').locator('li');
    await expect(stages).toHaveCount(d.review.stages.length);
    for (const s of d.review.stages) await expect(page.locator('[data-stage="' + s.stage + '"]')).toHaveAttribute('data-status', s.status);
    // A skipped stage says why.
    const skipped = d.review.stages.find((s) => s.status === 'skipped')!;
    await expect(page.locator('[data-stage="' + skipped.stage + '"]')).toContainText(skipped.message!);
    await expect(page.getByTestId('intent')).toContainText(d.intent!.summary);
    await expect(page.getByTestId('finding-row')).toHaveCount(d.report!.findings.length);
    await expect(page.getByRole('heading', { name: /^Medium/ })).toBeVisible();
    await expect(page.locator('.cat-h').first()).toBeVisible();
    // Scenarios run and skipped or reduced, with their reasons; gaps; analyses not run.
    const reduced = d.scenarios.find((s) => s.status === 'reduced_for_safety')!;
    await expect(page.getByTestId('coverage')).toContainText(reduced.name);
    await expect(page.getByTestId('coverage')).toContainText('reduced for safety');
    await expect(page.getByTestId('coverage')).toContainText(reduced.notes[0]!);
    await expect(page.getByTestId('coverage')).toContainText(d.evidenceGaps.length === 0 ? 'None recorded.' : d.evidenceGaps[0]!.reason);
    await expect(page.getByTestId('review-cost')).toHaveText(usd(d.summary.costUsd));
    await expect(page.getByTestId('integrations')).toContainText('No performance runner is configured.');
    // Filtering by a classification from the summary bar.
    await page.getByRole('button', { name: /Intended\s+\d+/ }).click();
    await expect(page.getByTestId('finding-row')).toHaveCount(d.report!.findings.filter((f) => f.classification === 'intended_change').length);
  });

  test('[DASH-003] stage changes of a running review reach the open page within 5 seconds, without reload', async ({ page }) => {
    test.setTimeout(240_000);
    const started = await api<{ reviewId: string }>('live', '/api/repos/larkspur/shop/reviews', { method: 'POST', body: JSON.stringify({ prNumber: be('live').prNumber }) });
    expect(started.status).toBe(200);
    const id = started.body.reviewId;
    await open(page, 'live', R + '/reviews/' + id);
    await expect(page.getByTestId('live-indicator')).toContainText('LIVE');
    const loadedAt = await page.evaluate(() => performance.timeOrigin);
    let observed = 0;
    const deadline = Date.now() + 200_000;
    while (observed < 3 && Date.now() < deadline) {
      const dom = await page.locator('[data-stage]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-stage'), e.getAttribute('data-status')])));
      const { body } = await api<ReviewDetail>('live', '/api/reviews/' + id);
      const changed = body.review.stages.find((s) => dom[s.stage] !== s.status);
      if (changed) {
        const t0 = Date.now();
        await expect(page.locator('[data-stage="' + changed.stage + '"]')).not.toHaveAttribute('data-status', dom[changed.stage]!, { timeout: 5_000 });
        expect(Date.now() - t0).toBeLessThan(5_000);
        observed++;
      }
      if (['succeeded', 'failed', 'cancelled'].includes(body.review.state) && !changed) break;
      await page.waitForTimeout(150);
    }
    expect(observed, 'stage transitions observed live').toBeGreaterThan(0);
    // Same document throughout: no reload happened.
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(loadedAt);
    await expect(page.getByTestId('announcer')).not.toHaveText('');
  });
});

test.describe('evidence viewer', () => {
  const viewer = (fid: string, name: Name = 'visual') => R + '/reviews/' + be(name).reviewId + '/findings/' + fid;

  test('[DASH-004] all four stage modes work by pointer and by keyboard, with one zoom for both captures', async ({ page }) => {
    await open(page, 'visual', viewer(await orderSummaryShift()));
    const stage = page.getByTestId('stage');
    await expect(page.getByTestId('content-left').locator('img')).toBeVisible();
    // Pointer: each mode button.
    for (const m of ['swipe', 'onion', 'diff', 'side']) {
      await page.getByTestId('mode-' + m).click();
      await expect(stage).toHaveAttribute('data-mode', m);
    }
    // Keyboard: 1–4.
    await page.locator('body').click({ position: { x: 5, y: 300 } });
    for (const [key, m] of [['2', 'swipe'], ['3', 'onion'], ['4', 'diff'], ['1', 'side']]) {
      await page.keyboard.press(key!);
      await expect(stage).toHaveAttribute('data-mode', m!);
    }
    // Zoom by keyboard and by pointer changes both panes identically.
    const zoom0 = Number(await stage.getAttribute('data-zoom'));
    await page.keyboard.press('+');
    await expect.poll(async () => Number(await stage.getAttribute('data-zoom'))).toBeGreaterThan(zoom0);
    const left = () => page.getByTestId('content-left').evaluate((e) => (e as HTMLElement).style.transform);
    const right = () => page.getByTestId('content-right').evaluate((e) => (e as HTMLElement).style.transform);
    expect(await left()).toBe(await right());
    await page.getByRole('button', { name: 'Zoom out' }).click();
    const box = (await page.getByTestId('pane-left').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2 - 40, { steps: 5 });
    await page.mouse.up();
    expect(await left()).toBe(await right());
    await page.keyboard.press('0');
    expect(await left()).toBe(await right());

    // Swipe: dragging the handle reveals production up to the handle, with the region outlined.
    await page.keyboard.press('2');
    const handle = page.getByTestId('swipe-handle');
    const hb = (await handle.boundingBox())!;
    const sb = (await stage.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(sb.x + sb.width * 0.25, hb.y + hb.height / 2, { steps: 6 });
    await page.mouse.up();
    const range = page.getByTestId('swipe-range');
    await expect.poll(async () => Number(await range.inputValue())).toBeLessThan(35);
    await expect(page.locator('.swipe-clip')).toHaveAttribute('style', /inset\(0px 7\d(\.\d+)?% 0px 0px\)|inset\(0 7\d(\.\d+)?% 0 0\)/);
    await expect(stage.locator('svg.overlay rect[stroke="var(--signal)"]').first()).toBeAttached();
    // …and by keyboard, through the range input.
    await range.focus();
    await page.keyboard.press('End');
    await expect(range).toHaveValue('100');

    // Onion skin: the opacity slider.
    await page.keyboard.press('Escape');
    await page.getByTestId('mode-onion').click();
    await page.getByTestId('onion-range').fill('80');
    await expect(page.getByTestId('onion-range')).toHaveValue('80');

    // Diff overlay: the stored mask, re-thresholded by the tolerance slider.
    await page.getByTestId('mode-diff').click();
    await expect(page.getByTestId('diff-mask')).toBeVisible();
    const count = page.getByTestId('diff-count');
    await expect(count).toContainText('flagged px');
    const [shown, total] = ((await count.textContent()) ?? '').match(/[\d,]+/g)!.map((x) => Number(x.replace(/,/g, '')));
    expect(shown).toBe(total);
    await page.getByTestId('tolerance-range').fill('90');
    await expect.poll(async () => Number(((await count.textContent()) ?? '').match(/[\d,]+/)![0].replace(/,/g, ''))).toBeLessThan(total!);

    // Regions: ] steps through them; S swaps the sides.
    await page.locator('body').click({ position: { x: 5, y: 300 } });
    await page.keyboard.press(']');
    await expect(page.locator('.region-chip.active')).not.toHaveText(/^Preview/);
    await page.keyboard.press('1');
    await page.keyboard.press('s');
    await expect(page.getByTestId('pane-left')).toHaveAttribute('data-env', 'preview');
  });

  test('[DOM-004, CLASS-006] observations and the AI assessment are separate, labelled blocks; the gate shows proposal and decision', async ({ page }) => {
    const b = be('visual');
    const fid = await assessedFinding();
    const { body } = await api<FindingDetail>('visual', '/api/reviews/' + b.reviewId + '/findings/' + fid);
    const f = body.finding;
    await open(page, 'visual', viewer(fid));
    const observed = page.getByTestId('observed-block');
    await expect(observed.getByRole('heading')).toContainText(/Observed/i);
    await expect(observed).toContainText(f.observation.summary);
    await expect(observed).not.toContainText(f.assessment!.explanation);
    expect(await observed.evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe('solid');
    await page.getByRole('tab', { name: 'AI assessment' }).click();
    const ai = page.getByTestId('ai-block');
    await expect(ai.getByRole('heading')).toContainText(/AI assessment/i);
    await expect(ai).toContainText(f.assessment!.model);
    await expect(ai).toContainText(f.assessment!.explanation);
    await expect(ai).not.toContainText(f.observation.summary);
    // Different surfaces: the AI block has a dashed border, the observed block a solid one.
    expect(await ai.evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe('dashed');
    const gate = page.getByTestId('gate-block');
    await expect(gate).toContainText('Proposed by model');
    await expect(gate).toContainText('Decided by gate');
    await expect(page.getByTestId('gate-change')).toContainText('proposed ' + f.gate.proposed + ' → ' + f.gate.decided);
    for (const rule of f.gate.rules) await expect(page.getByTestId('gate-change')).toContainText(rule);
  });

  test('[DASH-004] the DOM, accessibility, steps, console, performance, PR diff and provenance tabs show real evidence', async ({ page }) => {
    const b = be('visual');
    const fid = await orderSummaryShift();
    const { body: fd } = await api<FindingDetail>('visual', '/api/reviews/' + b.reviewId + '/findings/' + fid);
    await open(page, 'visual', viewer(fid));
    await page.getByRole('tab', { name: 'DOM' }).click();
    const dom = page.getByTestId('dom-tab');
    await expect(dom.locator('.tree-row').first()).toBeVisible();
    const target = dom.locator('.tree-row.focus-node');
    await expect(target).toHaveClass(/row-changed/);
    await target.click();
    await expect(dom.locator('.node-detail')).toContainText('margin-top');
    await expect(page.locator('svg.overlay rect[stroke="var(--text)"]').first()).toBeAttached();

    await page.getByRole('tab', { name: 'PR diff' }).click();
    for (const d of fd.diff) {
      await expect(page.getByTestId('diff-tab')).toContainText(d.path);
      await expect(page.getByTestId('diff-tab')).toContainText(d.impact);
    }
    await page.getByRole('tab', { name: 'Provenance' }).click();
    for (const e of [...fd.productionEvidence, ...fd.previewEvidence]) await expect(page.getByTestId('provenance-tab')).toContainText(e.sha256);
    await expect(page.getByTestId('provenance-tab')).toContainText(fd.previewEvidence[0]!.metadata.browserVersion);
    await page.getByRole('tab', { name: 'Perf' }).click();
    await expect(page.getByTestId('perf-tab')).toContainText('no performance provider is configured');
    await page.getByRole('tab', { name: 'Console & network' }).click();
    await expect(page.getByTestId('console-tab').locator('.net-table tbody tr').first()).toBeVisible();
    await expect(page.getByTestId('console-tab')).toContainText('/checkout');

    // Accessibility: axe and the accessibility tree of the a11y regression.
    await open(page, 'a11y', viewer(await buttonNameViolation(), 'a11y'));
    await page.getByRole('tab', { name: 'Accessibility' }).click();
    const a11y = page.getByTestId('a11y-tab');
    await expect(a11y.locator('.violation').filter({ hasText: 'button-name' })).toContainText('new in preview');
    await expect(a11y.locator('.tree-row').first()).toBeVisible();
    await expect(a11y.locator('.tree-row.row-changed, .tree-row.row-added, .tree-row.row-removed').first()).toBeVisible();

    // Steps: the broken dialog of the functional regression, per environment.
    await open(page, 'functional', viewer(await brokenDialog(), 'functional'));
    await page.getByRole('tab', { name: 'Steps' }).click();
    const steps = page.getByTestId('steps-tab');
    await expect(steps.locator('tbody tr').nth(1)).toContainText('dialog open');
    await expect(steps.locator('tbody tr').nth(1).locator('td').nth(3)).toContainText('no dialog');
    await expect(steps).toContainText('Blocked production requests');
  });

  test('[STORE-002] when stored bytes no longer match their hash, the stage is replaced by the integrity panel and the finding is unsupported', async ({ page }) => {
    const b = be('visual');
    const fid = await orderSummaryShift();
    const { body } = await api<FindingDetail>('visual', '/api/reviews/' + b.reviewId + '/findings/' + fid);
    const shot = body.previewEvidence.find((e) => e.kind === 'screenshot' && e.metadata.checkpoint === body.finding.observation.checkpoint)!;
    const control = manifest().control;
    expect((await fetch(control + '/corrupt?backend=visual&sha256=' + shot.sha256, { method: 'POST' })).status).toBe(200);
    try {
      await open(page, 'visual', viewer(fid));
      await expect(page.getByTestId('integrity-panel')).toBeVisible();
      await expect(page.getByTestId('integrity-panel')).toContainText(shot.sha256);
      await expect(page.getByTestId('integrity-panel')).toContainText('integrity failed');
      await expect(page.getByTestId('unsupported')).toBeVisible();
      await expect(page.getByTestId('stage')).toHaveCount(0);
      await page.getByRole('tab', { name: 'Provenance' }).click();
      await expect(page.locator('[data-status="integrity_failed"]').first()).toBeVisible();
      // The review detail marks the finding unsupported too.
      await open(page, 'visual', R + '/reviews/' + b.reviewId);
      await expect(page.locator('[data-finding="' + fid + '"]')).toContainText('unsupported');
    } finally {
      await fetch(control + '/restore?backend=visual&sha256=' + shot.sha256, { method: 'POST' });
    }
    const restored = await api<FindingDetail>('visual', '/api/reviews/' + b.reviewId + '/findings/' + fid);
    expect(restored.body.supported).toBe(true);
  });
});

test.describe('permissions and settings', () => {
  test('[DASH-001] a read-only caller sees data with every mutating control disabled, and a forced mutation is refused with 403', async ({ page }) => {
    const created = await api<CreateTokenResponse>('tests', '/api/repos/larkspur/shop/tokens', { method: 'POST', body: JSON.stringify({ name: 'read-only viewer', scopes: ['read'] }) });
    expect(created.status).toBe(201);
    const readToken = created.body.secret;
    const { body: candidates } = await api<TestCandidate[]>('tests', '/api/repos/larkspur/shop/tests');
    await open(page, 'tests', R + '/tests', readToken);
    await expect(page.getByTestId('test-row')).toHaveCount(candidates.length);
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reject' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Export…' })).toBeDisabled();
    await expect(page.locator('.why').first()).toContainText('you have read');
    await page.goto(be('tests').url + R + '/reviews/' + be('tests').reviewId);
    await expect(page.getByRole('button', { name: 'Re-run' })).toBeDisabled();
    await page.goto(be('tests').url + R + '/settings/environments');
    await expect(page.getByRole('alert')).toContainText('API tokens cannot manage repository settings.');
    await expect(page.getByTestId('save-config')).toHaveCount(0);
    // The server enforces it regardless of the interface.
    const forced = await page.evaluate(async ({ id, token }) => (await fetch('/api/tests/' + id + '/decision', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }) })).status, { id: candidates[0]!.id, token: readToken });
    expect(forced).toBe(403);
    const forcedConfig = await api('tests', '/api/repos/larkspur/shop/config', { method: 'PUT', body: JSON.stringify({ config: {} }) }, readToken);
    expect(forcedConfig.status).toBe(403);
    const forcedReview = await api('tests', '/api/repos/larkspur/shop/reviews', { method: 'POST', body: JSON.stringify({ prNumber: 1 }) }, readToken);
    expect(forcedReview.status).toBe(403);
  });

  test('[DASH-002] an allowlist entry that is not an HTTPS origin is rejected with a field-level error, and the YAML is shown', async ({ page }) => {
    const before = await api<{ version: string; yaml: string }>('visual', '/api/repos/larkspur/shop/config');
    await open(page, 'visual', R + '/settings/environments');
    await expect(page.getByTestId('yaml')).toContainText('origins:');
    const origin = page.locator('[data-path="environments.production.origins.0"]');
    await origin.fill('http://shop.example.com/checkout');
    const error = page.getByTestId('field-error').first();
    await expect(error).toContainText('https origin');
    await expect(origin).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('yaml')).toContainText('http://shop.example.com/checkout');
    await page.getByTestId('save-config').click();
    await expect(page.getByRole('alert').filter({ hasText: 'invalid_config' })).toBeVisible();
    await expect(error).toBeVisible();
    const after = await api<{ version: string }>('visual', '/api/repos/larkspur/shop/config');
    expect(after.body.version).toBe(before.body.version);
  });

  test('[DASH-005, TESTGEN-004] maintainers view, approve, reject and export test candidates; the export states the branch and that nothing is merged', async ({ page }) => {
    const { body: candidates } = await api<TestCandidate[]>('tests', '/api/repos/larkspur/shop/tests');
    expect(candidates.length).toBeGreaterThan(1);
    await open(page, 'tests', R + '/tests');
    const detail = page.getByTestId('test-detail');
    await expect(detail).toContainText(candidates[0]!.preservedBehaviour);
    await expect(detail.locator('pre code')).toContainText("from '@playwright/test'");
    await expect(detail).toContainText(candidates[0]!.selfCheck.status);
    await detail.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByTestId('test-state')).toHaveText('approved');
    await detail.getByRole('button', { name: 'Export…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Pull request to a new branch/ }).check();
    await dialog.getByRole('textbox', { name: 'New branch' }).fill('yomorai/dashboard-export');
    await expect(page.getByTestId('export-statement')).toContainText('yomorai/dashboard-export');
    await expect(page.getByTestId('export-statement')).toContainText('Nothing is merged.');
    await dialog.getByRole('radio', { name: /^Files/ }).check();
    await dialog.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByTestId('export-result')).toContainText('tests/yomorai/');
    await expect(page.getByTestId('export-result')).toContainText('Nothing was merged.');
    await dialog.getByRole('button', { name: 'Done' }).click();

    await page.getByRole('button', { name: candidates[1]!.name }).click();
    await page.getByTestId('test-detail').getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByTestId('test-state')).toHaveText('rejected');
    const after = await api<TestCandidate>('tests', '/api/tests/' + candidates[1]!.id);
    expect(after.body.state).toBe('rejected');
    await page.goto(be('tests').url + R + '/audit');
    await expect(page.getByTestId('audit-row').filter({ hasText: 'test candidate rejected' })).toHaveCount(1);
    await expect(page.getByTestId('chain-status')).toContainText('verified');
  });

  test('[DASH-006] usage shows meters, budgets and per-review cost, and warns at 80% of a budget here and in the header', async ({ page }) => {
    const { body: u } = await api<UsageResponse>('a11y', '/api/repos/larkspur/shop/usage');
    const warned = u.budgets.filter((b) => b.warning);
    expect(warned.length).toBeGreaterThan(0);
    await open(page, 'a11y', R + '/usage');
    await expect(page.getByTestId('budget-row')).toHaveCount(u.budgets.length);
    await expect(page.getByTestId('budget-warning')).toContainText(warned[0]!.label);
    await expect(page.locator('[data-warning="true"]')).toHaveCount(warned.length);
    for (const m of u.byMeter) await expect(page.locator('tbody').first()).toContainText(m.subject);
    await expect(page.locator('tfoot')).toContainText(usd(u.totalUsd));
    await expect(page.getByRole('link', { name: u.byReview[0]!.reviewId })).toBeVisible();
    await expect(page.getByTestId('header-budget')).toContainText('budget ≥ 80%');

    // A repository under 80% shows no warning.
    await open(page, 'visual', R + '/usage');
    await expect(page.getByTestId('budget-warning')).toHaveCount(0);
  });
});

test.describe('design specification (docs/design/dashboard.md)', () => {
  test('[DASH-009] review detail: header band, run timeline with intent and coverage, and findings grouped by severity with a summary bar (§3.3)', async ({ page }) => {
    const b = be('visual');
    const { body: d } = await api<ReviewDetail>('visual', '/api/reviews/' + b.reviewId);
    await open(page, 'visual', R + '/reviews/' + b.reviewId);
    // Header band: title, base ← head SHAs, both deployments, state, cost, state-specific actions.
    const head = page.locator('header.review-head');
    await expect(head.getByRole('heading', { level: 1 })).toHaveText(d.summary.prTitle || 'Pull request #' + d.review.target.prNumber);
    await expect(head).toContainText(d.review.target.baseSha.slice(0, 7));
    await expect(head).toContainText(d.review.target.headSha.slice(0, 7));
    for (const dep of d.deployments) await expect(head).toContainText(dep.url);
    await expect(head.getByTestId('review-cost')).toHaveText(usd(d.summary.costUsd));
    await expect(head.getByRole('button', { name: 'Re-run' })).toBeVisible();
    await expect(head.getByRole('button', { name: 'Export' })).toBeVisible();
    // Left column: the run as a timeline of every stage, then intent and coverage.
    const side = page.getByRole('complementary', { name: 'Run, intent and coverage' });
    await expect(side.getByTestId('timeline').locator('li')).toHaveCount(d.review.stages.length);
    for (const st of d.review.stages) await expect(side.locator('[data-stage="' + st.stage + '"]')).toHaveAttribute('data-status', st.status);
    await expect(side.getByTestId('live-indicator')).toBeVisible();
    await expect(side.getByRole('heading', { name: 'Intent' })).toBeVisible();
    await expect(side.getByRole('heading', { name: 'Coverage' })).toBeVisible();
    const sideBox = (await side.boundingBox())!;
    const findingsBox = (await page.getByTestId('finding-row').first().boundingBox())!;
    expect(sideBox.x + sideBox.width).toBeLessThanOrEqual(findingsBox.x + 1);
    // Main column: findings grouped by severity, with a summary bar that filters by classification.
    const { body: findings } = await api<Finding[]>('visual', '/api/reviews/' + b.reviewId + '/findings');
    await expect(page.getByTestId('finding-row')).toHaveCount(findings.length);
    const order = ['critical', 'high', 'medium', 'low', 'info'];
    const groups = await page.locator('h3.sev-h').allTextContents();
    const present = order.filter((sev) => findings.some((f) => f.severity === sev));
    expect(groups.map((g) => order.find((sev) => g.toLowerCase().includes(sev)))).toEqual(present);
    await expect(page.getByRole('group', { name: 'Filter findings by classification' })).toBeVisible();
  });

  test('[DASH-009] evidence viewer: finding header, a stage with four modes and keys 1–4, and the inspector tabs in the specified order (§3.4)', async ({ page }) => {
    const b = be('visual');
    const fid = await orderSummaryShift();
    const { body: fd } = await api<FindingDetail>('visual', '/api/reviews/' + b.reviewId + '/findings/' + fid);
    const f = fd.finding;
    await open(page, 'visual', R + '/reviews/' + b.reviewId + '/findings/' + fid);
    const header = page.locator('h1.vh-title');
    await expect(header).toContainText(f.id);
    await expect(header).toContainText(f.severity);
    const meta = page.locator('.vh-meta');
    for (const text of [f.route, f.viewport, 'confidence', 'evidence']) await expect(meta).toContainText(text);
    const stage = page.getByRole('region', { name: 'Stage: production and preview' });
    const modes = stage.getByRole('radiogroup', { name: 'Comparison mode' }).getByRole('radio');
    // Each mode names its key.
    await expect(modes).toHaveText([/^Side by side\s*1$/, /^Swipe\s*2$/, /^Onion skin\s*3$/, /^Diff overlay\s*4$/]);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-mode', 'side');
    await page.locator('.stage-focus').focus();
    for (const [key, mode] of [['2', 'swipe'], ['3', 'onion'], ['4', 'diff'], ['1', 'side']] as const) {
      await page.keyboard.press(key);
      await expect(page.getByTestId('stage')).toHaveAttribute('data-mode', mode);
    }
    await expect(stage.getByRole('group', { name: 'Regions' })).toBeVisible();
    const inspector = page.getByRole('region', { name: 'Inspector' });
    await expect(inspector.getByRole('tab')).toHaveText(['Observed', 'AI assessment', 'DOM', 'Accessibility', 'Steps', 'Console & network', 'Perf', 'PR diff', 'Provenance']);
    // Side by side at desktop width: the inspector is to the right of the stage.
    const s = (await stage.boundingBox())!;
    const i = (await inspector.boundingBox())!;
    expect(i.x).toBeGreaterThanOrEqual(s.x + s.width - 1);
  });

  test('[DASH-009] below 900px the inspector moves under the stage and the default mode is Swipe (§3.4)', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 1000 });
    const b = be('visual');
    await open(page, 'visual', R + '/reviews/' + b.reviewId + '/findings/' + (await orderSummaryShift()));
    await expect(page.getByTestId('stage')).toHaveAttribute('data-mode', 'swipe');
    const s = (await page.getByRole('region', { name: 'Stage: production and preview' }).boundingBox())!;
    const i = (await page.getByRole('region', { name: 'Inspector' }).boundingBox())!;
    expect(i.y).toBeGreaterThanOrEqual(s.y + s.height - 1);
  });
});

test.describe('shell', () => {
  test('[DASH-001] without credentials the sign-in screen links to GitHub sign-in', async ({ page }) => {
    await page.goto(be('visual').url + '/');
    await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toHaveAttribute('href', '/auth/github/login');
  });

  test('[DASH-008] the command palette reaches every screen by keyboard', async ({ page }) => {
    await open(page, 'visual', R + '/reviews');
    await expect(page.getByTestId('review-row').first()).toBeVisible();
    for (const [query, path] of [['usage', '/usage'], ['audit', '/audit'], ['tests', '/tests'], ['settings models', '/settings/models'], ['repositories', '/']]) {
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByRole('combobox', { name: /Search screens/ }).fill(query!);
      await expect(page.locator('.palette-item').first()).toContainText(new RegExp(query!.split(' ').pop()!, 'i'));
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(path!.replace(/\//g, '\\/') + '$'));
      await expect(page.locator('dialog.palette')).toBeHidden();
    }
  });

  const screens: [string, Name, () => string | Promise<string>, ((p: Page) => Promise<void>)?][] = [
    ['repositories', 'visual', () => '/'],
    ['empty reviews', 'empty', () => R + '/reviews'],
    ['reviews', 'visual', () => R + '/reviews'],
    ['review detail', 'functional', () => R + '/reviews/' + be('functional').reviewId],
    ['evidence viewer', 'visual', async () => R + '/reviews/' + be('visual').reviewId + '/findings/' + (await orderSummaryShift())],
    ['evidence viewer, AI', 'visual', async () => R + '/reviews/' + be('visual').reviewId + '/findings/' + (await assessedFinding()), (p) => p.getByRole('tab', { name: 'AI assessment' }).click()],
    ['evidence viewer, accessibility', 'a11y', async () => R + '/reviews/' + be('a11y').reviewId + '/findings/' + (await buttonNameViolation()), (p) => p.getByRole('tab', { name: 'Accessibility' }).click()],
    ['evidence viewer, diff', 'visual', async () => R + '/reviews/' + be('visual').reviewId + '/findings/' + (await orderSummaryShift()), (p) => p.getByTestId('mode-diff').click()],
    ['tests', 'tests', () => R + '/tests'],
    ['usage', 'a11y', () => R + '/usage'],
    ['audit', 'visual', () => R + '/audit'],
    ['settings', 'visual', () => R + '/settings/environments'],
    ['settings, tokens', 'visual', () => R + '/settings/tokens'],
  ];
  for (const width of [375, 1440]) {
    for (const theme of ['night', 'paper']) {
      test('[DASH-008] axe finds no serious or critical violations at ' + width + 'px in the ' + theme + ' theme', async ({ page }) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
        await page.addInitScript((t) => localStorage.setItem('yomorai.theme', t), theme);
        const failures: string[] = [];
        for (const [name, backend, path, act] of screens) {
          await open(page, backend, await path());
          await expect(page.locator('main')).not.toContainText('Loading');
          await page.waitForTimeout(800);
          if (act) {
            await act(page);
            await page.waitForTimeout(500);
          }
          await page.addScriptTag({ content: axeSource });
          const result = await page.evaluate(async () => {
            const axe = (window as unknown as { axe: { run: (ctx: Document, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] }> } }).axe;
            const r = await axe.run(document, { resultTypes: ['violations'] });
            return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | '));
          });
          for (const v of result) failures.push(name + ': ' + v);
          // Nothing overflows the page horizontally at this width.
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (overflow > 1) failures.push(name + ': horizontal overflow of ' + overflow + 'px');
        }
        expect(failures).toEqual([]);
      });
    }
  }
});
