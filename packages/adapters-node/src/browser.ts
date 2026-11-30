import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createPlaywrightProvider } from '@yomorai/browser';
import type { BrowserProvider } from '@yomorai/core';

const require = createRequire(import.meta.url);

/** pixelmatch's module source, for comparing screenshots inside the browser (VISUAL-006). */
export function pixelmatchSource(): string {
  return readFileSync(require.resolve('pixelmatch'), 'utf8');
}

/** axe-core's browser bundle, read once from the installed package. */
export function axeSource(): string {
  return readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
}

/**
 * Local Chromium through Playwright (BROWSER-001): the provider used by the
 * CLI, by CI and by the performance runner's host. `playwright` is loaded
 * lazily so that commands which never open a browser do not need it installed.
 */
export function localChromiumProvider(opts: { headless?: boolean; permissions?: string[] } = {}): BrowserProvider {
  return createPlaywrightProvider({
    name: 'local-chromium',
    axeSource: axeSource(),
    pixelmatchSource: pixelmatchSource(),
    permissions: opts.permissions,
    launch: async () => {
      const { chromium } = await import('playwright');
      return chromium.launch({ headless: opts.headless ?? true });
    },
  });
}
