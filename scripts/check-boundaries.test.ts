import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./check-boundaries.mjs', import.meta.url));
const run = (root: string) => spawnSync(process.execPath, [script, root], { encoding: 'utf8' });

describe('dependency boundaries', () => {
  it('[DEPLOYOPS-003] rejects a Cloudflare import inside a core package', () => {
    const r = run(fileURLToPath(new URL('./fixtures/violations', import.meta.url)));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('imports "cloudflare:workers"');
    expect(r.stderr).toContain('core may depend only on');
  });

  it('[DEPLOYOPS-003] passes on the real repository', () => {
    const r = run(fileURLToPath(new URL('..', import.meta.url)));
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
