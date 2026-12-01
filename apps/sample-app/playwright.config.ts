import { defineConfig, devices } from '@playwright/test';

// No webServer block: the spec builds the app itself and starts its own
// servers on free ports. Those servers are made in beforeAll, which runs once
// per worker, so each worker has its own and no server state is shared
// between workers; the tests run fully parallel on two workers (VERIFY-014).
export default defineConfig({
  testDir: './e2e',
  globalSetup: '../../verification/playwright-browser-setup.ts',
  outputDir: './test-results',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  timeout: 30_000,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
