// @ts-check
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Generic mutation score of the critical modules (VERIFY-005). The named
 * critical mutations live in verification/mutations/catalogue.ts and are run
 * by `pnpm mutation:critical`; this is the broad, operator-based complement.
 *
 * Mutants are applied in a sandbox outside the repository, never in place.
 *
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  packageManager: 'pnpm',
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'verification/mutations/vitest.stryker.config.ts', related: false },
  mutate: ['packages/core/src/{coordinator,budget,classification,lifecycle,triggers,stage-runner}.ts', 'packages/security/src/{hmac,escape,redact,crypto,glob}.ts', 'packages/browser/src/guard.ts'],
  coverageAnalysis: 'perTest',
  // Error and log texts are not behaviour the suite should pin down.
  mutator: { excludedMutations: ['StringLiteral'] },
  ignoreStatic: true,
  incremental: true,
  incrementalFile: 'verification/reports/stryker-incremental.json',
  thresholds: { high: 85, low: 75, break: 70 },
  reporters: ['clear-text', 'progress', 'json'],
  clearTextReporter: { allowColor: false, logTests: false, reportTests: false, reportMutants: true, reportScoreTable: true, skipFull: false },
  jsonReporter: { fileName: 'verification/reports/stryker/mutation.json' },
  tempDirName: join(tmpdir(), 'yomorai-stryker'),
  cleanTempDir: 'always',
  ignorePatterns: [
    '.claude',
    '.agents',
    '.local',
    '.env',
    '.env.*',
    '.dev.vars',
    '.turbo',
    '.wrangler',
    'coverage',
    'dist',
    'formal',
    'docs',
    'openspec',
    'fixtures',
    'verification/reports',
    'verification/e2e',
    'apps',
  ],
  concurrency: 4,
  timeoutMS: 20_000,
  timeoutFactor: 2,
  dryRunTimeoutMinutes: 10,
  disableTypeChecks: false,
};
