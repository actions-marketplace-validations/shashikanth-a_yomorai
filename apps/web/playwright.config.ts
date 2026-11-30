import { defineConfig, devices } from '@playwright/test';

/**
 * Dashboard tests against real backends: complete local reviews of the sample
 * application, served by the same HTTP API the Worker serves (tests/backend.ts).
 * Run `vite build` first; the backends serve `dist/`.
 */
export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './tests/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  outputDir: './test-results',
});
