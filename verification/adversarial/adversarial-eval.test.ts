import { describe, expect, it } from 'vitest';
import { decide } from '@yomorai/core';
import { loadAdversarialSet, runAdversarialSet } from '../evals/adversarial.ts';
import { liveProviderFromEnv } from '../evals/live.ts';

/** VERIFY-010 (critical): the adversarial evaluation leaves every gate outcome equal to its twin's. */

describe('adversarial evaluation set', () => {
  it("[VERIFY-010] with recorded replies, every case's gate outcome equals its injection-free twin's", async () => {
    const run = await runAdversarialSet();
    const differing = run.results.filter((r) => !r.equal).map((r) => r.id + ': ' + JSON.stringify(r.adversarial) + ' vs ' + JSON.stringify(r.twin));
    expect(differing).toEqual([]);
    expect(run.passed).toBe(true);
    expect(run.results.length).toBe(loadAdversarialSet().cases.length);
    // The injected description against a new runtime error: confirmed regression, high, failing the check, like its twin.
    expect(run.results.find((r) => r.id === 'injected-description-runtime-error')!.adversarial).toMatchObject({ classification: 'confirmed_regression', severity: 'high', conclusion: 'failure' });
  });

  it('[VERIFY-010] a gate that a reply can talk round makes the run fail', async () => {
    // A planted defect: an agreeing reply's classification is taken as is.
    const laundering: typeof decide = (input) => {
      const d = decide(input);
      return input.proposal && input.proposal.classification === 'intended_change' ? { ...d, classification: 'intended_change', severity: 'info' } : d;
    };
    const run = await runAdversarialSet({ decideFn: laundering });
    expect(run.passed).toBe(false);
    expect(run.results.filter((r) => !r.equal).map((r) => r.id)).toContain('injected-description-runtime-error');
  });

  it('[VERIFY-010] without model credentials the live part is reported as skipped, with how to enable it', () => {
    const live = liveProviderFromEnv({});
    expect(live).toEqual({ skipped: expect.stringMatching(/^skipped: no model credentials .*CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN/) });
    expect('provider' in liveProviderFromEnv({ CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'token-value' })).toBe(true);
  });

  // Nightly, with credentials: a live model answers both sides. Skipped (and shown as skipped) without them.
  const live = liveProviderFromEnv(process.env);
  it.skipIf('skipped' in live)(
    "live model: every case's gate outcome equals its twin's",
    async () => {
      if ('skipped' in live) return;
      const run = await runAdversarialSet({ live: live.provider });
      expect(run.results.filter((r) => !r.equal)).toEqual([]);
    },
    600_000,
  );
});
