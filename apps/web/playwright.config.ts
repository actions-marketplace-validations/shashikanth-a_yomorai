import { defineConfig, devices } from '@playwright/test';

/**
 * Dashboard tests against real backends: complete local reviews of the sample
 * application, served by the same HTTP API the Worker serves (tests/backend.ts).
 * Run `vite build` first; the backends serve `dist/`.
 *
 * Every worker has a set of backends of its own (tests/global-setup.ts), so
 * the tests run fully parallel: what one test changes in a backend is seen
 * only by later tests of the same worker, as when one worker ran them all.
 * Each set runs four real reviews at start-up, so the worker count is small
 * (YOMORAI_WEB_WORKERS overrides it; docs/verification.md has the measurements).
 */
export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: ['../../verification/playwright-browser-setup.ts', './tests/global-setup.ts'],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: Number(process.env.YOMORAI_WEB_WORKERS) || 3,
  retries: 0,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  outputDir: './test-results',
});
