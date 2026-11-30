import { readdirSync } from 'node:fs';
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
const project = (name: string, include: string[], extra: Record<string, unknown> = {}) => ({
  resolve: { alias },
  test: { name, include, exclude, ...extra },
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
      project('acceptance', ['verification/acceptance/*.test.ts', 'verification/traceability/**/*.test.ts', 'verification/benchmarks/*.test.ts']),
      project('contract', ['verification/contracts/**/*.test.ts']),
      project('property', ['verification/model-based/**/*.test.ts'], { testTimeout: 120_000 }),
      project('integration', ['verification/conformance/**/*.test.ts'], { testTimeout: 120_000 }),
      project('security', ['verification/adversarial/**/*.test.ts']),
      // CI splits this project three ways (--shard=<n>/3, VERIFY-014); concurrent tests (the golden reviews) run two at a time.
      project('e2e', ['verification/e2e/**/*.test.ts'], { testTimeout: 180_000, hookTimeout: 240_000, fileParallelism: false, maxConcurrency: 2 }),
    ],
  },
});
