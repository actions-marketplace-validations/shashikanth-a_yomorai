import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.LANDING_PORT ?? 4391);
export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    // The real GPU where there is one (macOS: ANGLE on Metal); otherwise software GL, where frame rate is recorded but not judged.
    launchOptions: { args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: { command: `PORT=${PORT} ../../node_modules/.bin/tsx scripts/serve.ts`, url: `http://127.0.0.1:${PORT}/`, reuseExistingServer: true, timeout: 30_000 },
});
