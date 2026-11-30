import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Test selection for StrykerJS (stryker.config.mjs): the unit tests of the
 * mutated packages, the adversarial tests, and the fast model-conformance
 * tests. Tests that need a browser, and the execution conformance test (about
 * 45 s per run), are left out: Stryker runs the selection once per mutant.
 */
const root = fileURLToPath(new URL('../..', import.meta.url));
const alias = Object.fromEntries(
  readdirSync(`${root}packages`).map((name) => [`@yomorai/${name}`, `${root}packages/${name}/src/index.ts`]),
);

export default defineConfig({
  root,
  resolve: { alias },
  test: {
    include: [
      'packages/core/src/**/*.test.ts',
      'packages/security/src/**/*.test.ts',
      'packages/browser/src/**/*.test.ts',
      // Listed by name: other adversarial tests drive a browser or the sample application.
      'verification/adversarial/model-privacy.test.ts',
      'verification/adversarial/critical-modules.test.ts',
      'verification/model-based/approval.conformance.test.ts',
      'verification/model-based/budget.conformance.test.ts',
      'verification/model-based/classification.conformance.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 60_000,
  },
});
