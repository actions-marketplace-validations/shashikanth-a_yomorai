/**
 * The dependency rule as CI runs it (DEPLOYOPS-003): the real check script,
 * over a copy of this repository's packages and apps, with forbidden imports
 * planted in the ways a change could introduce them, and the CI wiring that
 * makes a failure block the pipeline.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../..', import.meta.url));
const script = join(root, 'scripts', 'check-boundaries.mjs');

let copy: string;
beforeEach(() => {
  copy = mkdtempSync(join(tmpdir(), 'yomorai-boundaries-'));
  const skip = (src: string) => !/[\\/](node_modules|dist|\.turbo|\.wrangler|test-results)([\\/]|$)/.test(src);
  cpSync(join(root, 'packages'), join(copy, 'packages'), { recursive: true, filter: skip });
  cpSync(join(root, 'apps'), join(copy, 'apps'), { recursive: true, filter: skip });
});
afterEach(() => rmSync(copy, { recursive: true, force: true }));

const check = () => spawnSync(process.execPath, [script, copy], { encoding: 'utf8' });
const plant = (file: string, code: string) => appendFileSync(join(copy, file), '\n' + code + '\n');

describe('dependency boundaries in CI', () => {
  it('[DEPLOYOPS-003] the unmodified packages and apps pass', () => {
    const r = check();
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('[DEPLOYOPS-003] a core package importing cloudflare:workers fails the check and names the file', () => {
    plant('packages/core/src/index.ts', "import { env } from 'cloudflare:workers';\nexport const binding = env;");
    const r = check();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('packages/core/src/index.ts: imports "cloudflare:workers"');
  });

  it('[DEPLOYOPS-003] every way of reaching Cloudflare from an engine or analysis package is caught: dynamic import, type import, re-export, require', () => {
    plant('packages/engine/src/pipeline.ts', "const sockets = await import('cloudflare:sockets');\nvoid sockets;");
    plant('packages/analysis-visual/src/index.ts', "export type { D1Database } from '@cloudflare/workers-types';");
    plant('packages/scenarios/src/index.ts', "import type { Agent } from 'agents';\nexport type A = Agent;");
    plant('packages/deployments/src/index.ts', "const w = require('cloudflare:workers');\nvoid w;");
    const r = check();
    expect(r.status).toBe(1);
    for (const line of [
      'packages/engine/src/pipeline.ts: imports "cloudflare:sockets"',
      'packages/analysis-visual/src/index.ts: imports "@cloudflare/workers-types"',
      'packages/scenarios/src/index.ts: imports "agents"',
      'packages/deployments/src/index.ts: imports "cloudflare:workers"',
    ])
      expect(r.stderr).toContain(line);
  });

  it('[DEPLOYOPS-003] the adapter package and the Worker may use Cloudflare modules', () => {
    plant('packages/adapters-cloudflare/src/index.ts', "import type { DurableObject } from 'cloudflare:workers';\nexport type D = DurableObject;");
    plant('apps/worker/src/env.ts', "import { WorkflowEntrypoint } from 'cloudflare:workers';\nexport const W = WorkflowEntrypoint;");
    expect(check().status).toBe(0);
  });

  it('[DEPLOYOPS-003] core reaching the engine and an analysis package reaching a browser driver are caught too', () => {
    plant('packages/core/src/ports.ts', "import type { ReviewOutcome } from '@yomorai/engine';\nexport type O = ReviewOutcome;");
    plant('packages/analysis-dom/src/index.ts', "import type { Page } from 'playwright';\nexport type P = Page;");
    const r = check();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('packages/core/src/ports.ts: imports "@yomorai/engine" — core may depend only on');
    expect(r.stderr).toContain('packages/analysis-dom/src/index.ts: imports "playwright" — analysis-dom must stay free of adapters and browser drivers');
  });

  it('[DEPLOYOPS-003] CI runs the check on every push and pull request, in the job that gates the build', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.lint).toContain('node scripts/check-boundaries.mjs');
    const ci = parse(readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8')) as {
      on: Record<string, unknown>;
      jobs: Record<string, { steps: { run?: string; 'continue-on-error'?: boolean }[] }>;
    };
    expect(Object.keys(ci.on)).toEqual(expect.arrayContaining(['push', 'pull_request']));
    const lint = Object.values(ci.jobs)
      .flatMap((j) => j.steps)
      .filter((s) => s.run === 'pnpm lint');
    expect(lint).toHaveLength(1);
    // A failing check fails the job; it is not allowed to be ignored.
    expect(lint[0]!['continue-on-error']).toBeUndefined();
  });
});
