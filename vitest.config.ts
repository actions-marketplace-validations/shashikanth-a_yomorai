import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));
const alias = Object.fromEntries(
  readdirSync(`${root}packages`).map((name) => [
    `@yomorai/${name}`,
    `${root}packages/${name}/src/index.ts`,
  ]),
);

const exclude = ['**/node_modules/**', '**/dist/**', '**/fixtures/violations/**'];
/**
 * Every project: browsers the run leaves running are killed and fail the run (verification/browser-setup.ts).
 * Projects whose tests serve the sample application also build every variant once, before they start.
 */
const browsers = { globalSetup: ['verification/browser-setup.ts'] };
const variants = { globalSetup: ['verification/browser-setup.ts', 'verification/e2e/global-setup.ts'] };

/**
 * End-to-end test files run in parallel, each in its own worker with its own
 * servers (port 0), temporary directories, in-memory databases and browser;
 * they only read the prebuilt variant cache. Each file drives Chromium and the
 * engine, so the worker count stays well under the core count
 * (YOMORAI_E2E_WORKERS overrides it; docs/verification.md has the measurements).
 */
const E2E_MAX_WORKERS = 4;
const e2eWorkers = Number(process.env.YOMORAI_E2E_WORKERS) || Math.max(2, Math.min(E2E_MAX_WORKERS, Math.floor(availableParallelism() / 2)));
const project = (name: string, include: string[], extra: Record<string, unknown> = {}) => ({
  resolve: { alias },
  test: { name, include, exclude, ...browsers, ...extra },
});

/**
 * Test projects map to CI jobs and to verification methods in the
 * requirements registry. Test titles carry requirement IDs, e.g. "[LIFE-004]".
 */
export default defineConfig({
  resolve: { alias },
  test: {
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: 'verification/reports/junit.xml' },
    projects: [
      project('unit', ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'scripts/**/*.test.ts']),
      project('acceptance', ['verification/acceptance/*.test.ts', 'verification/traceability/**/*.test.ts', 'verification/benchmarks/*.test.ts'], variants),
      project('contract', ['verification/contracts/**/*.test.ts'], variants),
      project('property', ['verification/model-based/**/*.test.ts'], { testTimeout: 120_000, ...variants }),
      project('integration', ['verification/conformance/**/*.test.ts'], { testTimeout: 120_000, ...variants }),
      project('security', ['verification/adversarial/**/*.test.ts'], variants),
      // CI also splits this project three ways (--shard=<n>/3, VERIFY-014). Its own worker count needs its own group, run after the others.
      // Concurrent tests within a file (the golden reviews, each with its own servers and engine) run four at a time.
      project('e2e', ['verification/e2e/**/*.test.ts'], {
        testTimeout: 180_000,
        hookTimeout: 240_000,
        maxWorkers: e2eWorkers,
        maxConcurrency: 4,
        sequence: { groupOrder: 1 },
        ...variants,
      }),
    ],
  },
});
