/**
 * The test suites run by `bun test` (scripts/test.ts): which files, with what
 * timeout and how many workers. Used by scripts/test.ts and scripts/affected.ts.
 */
import { globSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const EXCLUDE = ['**/node_modules/**', '**/dist/**', '**/fixtures/violations/**'];

export interface Suite {
  name: string;
  include: string[];
  /** Builds the sample-application variants first. */
  variants: boolean;
  /** Worker processes when none are given. */
  workers: (cores: number) => number;
  extra?: string[];
}

const share = (cores: number) => Math.max(1, Math.floor(cores / 2));

/**
 * Per-test and per-hook timeouts. `bun test` takes one timeout per process, and all suites but e2e run in one
 * process (one coordinator keeps every worker busy), so they share the longest any of them needs: the property
 * and integration tests replay long generated runs. Tests that need less still fail at their own explicit limit.
 */
export const TIMEOUT = { rest: 120_000, e2e: 240_000 } as const;

export const SUITES: Suite[] = [
  { name: 'unit', include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'scripts/**/*.test.ts'], variants: false, workers: share },
  {
    name: 'acceptance',
    include: ['verification/acceptance/*.test.ts', 'verification/traceability/**/*.test.ts', 'verification/benchmarks/*.test.ts'],
    variants: true,
    workers: share,
  },
  { name: 'contract', include: ['verification/contracts/**/*.test.ts'], variants: true, workers: share },
  { name: 'property', include: ['verification/model-based/**/*.test.ts'], variants: true, workers: share },
  { name: 'integration', include: ['verification/conformance/**/*.test.ts'], variants: true, workers: share },
  { name: 'security', include: ['verification/adversarial/**/*.test.ts'], variants: true, workers: share },
  // Each e2e file drives Chromium and the engine, so the worker count stays well under the core count
  // (docs/verification.md has the measurements). Hooks start servers and browsers: TIMEOUT.e2e covers them too.
  // The golden reviews inside one file run four at a time (test.concurrent).
  {
    name: 'e2e',
    include: ['verification/e2e/**/*.test.ts'],
    variants: true,
    workers: (c) => Number(process.env.YOMORAI_E2E_WORKERS) || Math.max(2, Math.min(4, Math.floor(c / 2))),
    extra: ['--max-concurrency=4'],
  },
];

export const NON_E2E = SUITES.filter((s) => s.name !== 'e2e').map((s) => s.name);

export function filesOf(suite: Suite): string[] {
  return suite.include.flatMap((p) => globSync(p, { cwd: root, exclude: EXCLUDE })).sort();
}

/** The suite of every test file, computed once. */
let bySuite: Map<string, Suite> | undefined;

/** The suite a test file belongs to, or null. */
export function suiteOf(file: string): Suite | null {
  bySuite ??= new Map(SUITES.flatMap((s) => filesOf(s).map((f) => [f, s] as const)));
  const rel = relative(root, join(root, file)).split('\\').join('/');
  return bySuite.get(rel) ?? null;
}
