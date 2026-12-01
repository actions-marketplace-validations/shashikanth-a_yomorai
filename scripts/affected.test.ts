import { describe, expect, it } from 'vitest';
import { affected } from './affected.ts';

describe('what a change can reach', () => {
  it('[VERIFY-014] documentation alone selects no test and no stage', () => {
    expect(affected(['docs/status.md', 'openspec/changes/x/tasks.md', 'README.md'])).toMatchObject({ all: false, tests: [], stages: [] });
  });

  it('[VERIFY-014] a toolchain change selects everything', () => {
    for (const f of ['pnpm-lock.yaml', 'package.json', 'apps/cli/package.json', 'tsconfig.base.json', 'scripts/test.ts', '.github/workflows/ci.yml']) {
      const a = affected([f]);
      expect(a.all, f).toBe(true);
      expect(a.stages, f).toEqual(expect.arrayContaining(['tlc', 'mutations', 'playwright-web']));
    }
  });

  it('[VERIFY-014] a file no test reaches selects everything rather than nothing', () => {
    expect(affected(['fixtures/variants/form-regression/overlay/new-file.html']).all).toBe(true);
  });

  it('[VERIFY-014] a source file selects the tests that import it, directly or through other modules, and no others', () => {
    const a = affected(['packages/core/src/classification.ts']);
    expect(a.all).toBe(false);
    expect(a.tests).toEqual(expect.arrayContaining(['verification/adversarial/gate-laundering.test.ts', 'verification/model-based/classification.conformance.test.ts']));
    // The security package does not depend on core; a test naming a path in a string does reach it (this file).
    expect(a.tests).not.toContain('packages/security/src/security.test.ts');
    expect(a.stages).toContain('mutations');
  });

  it('[VERIFY-014] an entry point a test starts as a process selects that test', () => {
    expect(affected(['apps/cli/src/main.ts']).tests).toContain('verification/contracts/cli.contract.test.ts');
  });

  it('[VERIFY-014] the dashboard selects its Playwright suite', () => {
    const a = affected(['apps/web/src/App.tsx']);
    expect(a.all).toBe(false);
    expect(a.stages).toContain('playwright-web');
    expect(a.stages).not.toContain('tlc');
  });

  it('[VERIFY-014] a file a named mutation mutates, or a test that kills one, selects the mutations', () => {
    expect(affected(['packages/github/src/client.ts']).stages).toContain('mutations');
    expect(affected(['verification/contracts/github.contract.test.ts']).stages).toContain('mutations');
  });

  it('[VERIFY-014] a fixture, read through computed paths, selects everything', () => {
    expect(affected(['fixtures/variants/visual-regression/model.json']).all).toBe(true);
  });

  it("[VERIFY-014] a helper the dashboard suite's backends import selects that suite", () => {
    expect(affected(['verification/e2e/review.ts']).stages).toContain('playwright-web');
  });
});
