/**
 * Playwright test source for a candidate (TESTGEN-002).
 *
 * Every value taken from a scenario is emitted through `lit`, a JSON string
 * literal with the remaining line terminators escaped, so scenario text can
 * never leave its string or its line comment and become code.
 */
import { BUILTIN_VIEWPORTS, type ScenarioStep, type Target, type TestCandidate, type ViewportProfile } from '@yomorai/schemas';

/** A JavaScript string literal for any input. Safe inside code and inside a `//` comment. */
export function lit(value: string): string {
  return JSON.stringify(String(value)).replace(/[\u2028\u2029]/g, (c) => (c.charCodeAt(0) === 0x2028 ? '\\u2028' : '\\u2029'));
}

/** The ARIA roles Playwright's `getByRole` accepts as a typed argument. */
const ROLES = new Set([
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'definition',
  'deletion',
  'dialog',
  'directory',
  'document',
  'emphasis',
  'feed',
  'figure',
  'form',
  'generic',
  'grid',
  'gridcell',
  'group',
  'heading',
  'img',
  'insertion',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'meter',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'navigation',
  'none',
  'note',
  'option',
  'paragraph',
  'presentation',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'strong',
  'subscript',
  'superscript',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'time',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
]);

/** Selector of an open dialog, the same one the executor uses to record `dialogOpen`. */
export const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"]';

/** Which locator strategy a target uses; lower is more stable (TESTGEN-002). */
export function locatorKind(t: Target): 'role' | 'label' | 'testId' | 'placeholder' | 'text' | 'css' {
  if ('role' in t) return 'role';
  if ('label' in t) return 'label';
  if ('testId' in t) return 'testId';
  if ('placeholder' in t) return 'placeholder';
  if ('text' in t) return 'text';
  return 'css';
}

/** Stable locators first: role, label, test id, placeholder, text; CSS only when nothing else is given. */
export function locatorCode(t: Target): string {
  if ('role' in t) {
    const role = ROLES.has(t.role) ? lit(t.role) : `${lit(t.role)} as never`;
    const options: string[] = [];
    if (t.name !== undefined) options.push(`name: ${lit(t.name)}`);
    if (t.exact !== undefined) options.push(`exact: ${t.exact ? 'true' : 'false'}`);
    return `page.getByRole(${role}${options.length ? `, { ${options.join(', ')} }` : ''}).first()`;
  }
  if ('label' in t) return `page.getByLabel(${lit(t.label)}).first()`;
  if ('testId' in t) return `page.getByTestId(${lit(t.testId)}).first()`;
  if ('placeholder' in t) return `page.getByPlaceholder(${lit(t.placeholder)}).first()`;
  if ('text' in t) return `page.getByText(${lit(t.text)}).first()`;
  return `page.locator(${lit(t.css)}).first()`;
}

const int = (n: number, fallback: number): number => (Number.isFinite(n) ? Math.round(n) : fallback);

function stepCode(step: ScenarioStep): string[] {
  switch (step.action) {
    case 'navigate':
      return [`await page.goto(BASE_URL + ${lit(step.path)});`];
    case 'waitFor':
      if (step.state === 'ready' || !step.target) return [`await page.waitForLoadState('load');`];
      return [
        `await ${locatorCode(step.target)}.waitFor({ state: ${step.state === 'hidden' ? `'hidden'` : `'visible'`}${step.timeoutMs === undefined ? '' : `, timeout: ${int(step.timeoutMs, 5000)}`} });`,
      ];
    case 'scroll':
      if (step.target) return [`await ${locatorCode(step.target)}.scrollIntoViewIfNeeded();`];
      return [`await page.evaluate(${lit(step.to === 'top' ? 'window.scrollTo(0, 0)' : 'window.scrollTo(0, document.documentElement.scrollHeight)')});`];
    case 'click':
    case 'submit':
      return [`await ${locatorCode(step.target)}.click();`];
    case 'hover':
      return [`await ${locatorCode(step.target)}.hover();`];
    case 'type':
      return [`await ${locatorCode(step.target)}.${step.clear === false ? 'pressSequentially' : 'fill'}(${lit(step.text)});`];
    case 'select':
      return [`await ${locatorCode(step.target)}.selectOption(${lit(step.value)});`];
    case 'check':
      return [`await ${locatorCode(step.target)}.setChecked(${step.checked === false ? 'false' : 'true'});`];
    case 'press':
      return [step.target ? `await ${locatorCode(step.target)}.press(${lit(step.key)});` : `await page.keyboard.press(${lit(step.key)});`];
    case 'checkpoint':
      return [];
    case 'assert': {
      const e = step.expect;
      if (e.kind === 'visible') return [`await expect(${locatorCode(e.target)}).toBeVisible();`];
      if (e.kind === 'hidden') return [`await expect(${locatorCode(e.target)}).toBeHidden();`];
      if (e.kind === 'text') return [`await expect(${locatorCode(e.target)}).toContainText(${lit(e.contains)});`];
      if (e.kind === 'url') return [`await expect(page).toHaveURL((url) => new RegExp(${lit(e.matches)}).test(url.pathname + url.search));`];
      return e.open
        ? [`await expect(page.locator(${lit(DIALOG_SELECTOR)}).first()).toBeVisible();`]
        : [`await expect(page.locator(${lit(DIALOG_SELECTOR)}).filter({ visible: true })).toHaveCount(0);`];
    }
  }
}

function useOptions(profile: ViewportProfile | undefined): string | null {
  if (!profile) return null;
  const parts = [
    `viewport: { width: ${int(profile.width, 1280)}, height: ${int(profile.height, 800)} }`,
    `deviceScaleFactor: ${Number.isFinite(profile.deviceScaleFactor) ? profile.deviceScaleFactor : 1}`,
    `isMobile: ${profile.isMobile ? 'true' : 'false'}`,
    `hasTouch: ${profile.hasTouch ? 'true' : 'false'}`,
  ];
  if (profile.userAgent) parts.push(`userAgent: ${lit(profile.userAgent)}`);
  return `test.use({ ${parts.join(', ')} });`;
}

export interface CodegenOptions {
  /** Environment variable that holds the origin under test. Default `BASE_URL`. */
  baseUrlEnv?: string;
  /** Viewport profiles by name; the built-in profiles are always known. */
  viewports?: Record<string, ViewportProfile>;
}

/** A complete `@playwright/test` TypeScript file for the candidate. */
export function generatePlaywrightCode(
  candidate: Pick<TestCandidate, 'id' | 'reviewId' | 'scenarioId' | 'name' | 'route' | 'preconditions' | 'steps' | 'expectedOutcome' | 'preservedBehaviour' | 'evidenceRefs'>,
  opts: CodegenOptions = {},
): string {
  const env = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(opts.baseUrlEnv ?? '') ? opts.baseUrlEnv! : 'BASE_URL';
  const profile = { ...BUILTIN_VIEWPORTS, ...(opts.viewports ?? {}) }[candidate.preconditions.viewport];
  const use = useOptions(profile);
  const steps = candidate.steps;
  const body: string[] = [];
  // The route is opened first unless the scenario's own first step already navigates.
  if (steps[0]?.action !== 'navigate') body.push(`await page.goto(BASE_URL + ${lit(candidate.route)});`);
  for (const step of steps) body.push(...stepCode(step));

  const lines = [
    '// Test candidate generated by Yomorai from behaviour observed in a preview deployment.',
    `// Behaviour preserved: ${lit(candidate.preservedBehaviour)}`,
    `// Expected outcome: ${lit(candidate.expectedOutcome)}`,
    `// Review: ${lit(candidate.reviewId)}  Scenario: ${lit(candidate.scenarioId)}  Candidate: ${lit(candidate.id)}`,
    `// Evidence: ${candidate.evidenceRefs.map(lit).join(', ')}`,
    `// Preconditions: viewport ${lit(candidate.preconditions.viewport)}, auth profile ${candidate.preconditions.authProfile === null ? 'none' : lit(candidate.preconditions.authProfile)}, seed data ${candidate.preconditions.seedSets.length ? candidate.preconditions.seedSets.map(lit).join(', ') : 'none'}`,
    `import { expect, test } from '@playwright/test';`,
    '',
    `const BASE_URL = (process.env[${lit(env)}] ?? '').replace(/\\/+$/, '');`,
    '',
    ...(use ? [use, ''] : [`// Viewport profile ${lit(candidate.preconditions.viewport)} is not a built-in profile; configure it in the Playwright project.`, '']),
    `test(${lit(candidate.name)}, async ({ page }) => {`,
    ...body.map((l) => '  ' + l),
    '});',
    '',
  ];
  return lines.join('\n');
}
