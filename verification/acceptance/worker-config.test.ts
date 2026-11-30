import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkWorkerConfig, parseJsonc } from '../../apps/cli/src/worker-config.ts';

describe('generated Cloudflare configuration', () => {
  it('[DEPLOYOPS-006] the Worker configuration sets smart placement and an explicit CPU limit, and doctor passes it', () => {
    const text = readFileSync(new URL('../../apps/worker/wrangler.jsonc', import.meta.url), 'utf8');
    const config = parseJsonc(text) as { placement?: { mode?: string }; limits?: { cpu_ms?: number } };
    expect(config.placement).toEqual({ mode: 'smart' });
    expect(config.limits?.cpu_ms).toBe(300_000);
    expect(checkWorkerConfig(text, 'paid')).toMatchObject({ status: 'pass' });
  });

  it('[DEPLOYOPS-006] doctor reports a missing CPU limit as an error on a paid plan, a warning on a free one, and missing placement as a warning', () => {
    const without = '{ // no limits\n "name": "x", "placement": { "mode": "smart" }, }';
    expect(checkWorkerConfig(without, 'paid')).toMatchObject({ status: 'fail', reason: expect.stringContaining('cpu_ms') });
    expect(checkWorkerConfig(without, 'free')).toMatchObject({ status: 'warn' });
    expect(checkWorkerConfig('{ "limits": { "cpu_ms": 300000 } }', 'paid')).toMatchObject({ status: 'warn', reason: expect.stringContaining('smart placement') });
    expect(checkWorkerConfig('{ "limits": { "cpu_ms": 900000 }, "placement": { "mode": "smart" } }', 'paid')).toMatchObject({ status: 'fail' });
    // Strings that look like comments are left alone.
    expect(parseJsonc('{ "url": "https://example.com/*x*/", /* c */ "n": 1 }')).toEqual({ url: 'https://example.com/*x*/', n: 1 });
  });
});
