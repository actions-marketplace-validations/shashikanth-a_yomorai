import { describe, expect, it } from 'vitest';
import { judge, LIMIT_MS } from './latency.ts';

describe('latency benchmark thresholds', () => {
  it('[VERIFY-009] the nightly run fails above 60 seconds, or more than 20% above the previous baseline', () => {
    expect(judge({ totalMs: 35_000 }, null).ok).toBe(true);
    expect(judge({ totalMs: LIMIT_MS + 1 }, null)).toMatchObject({ ok: false });
    expect(judge({ totalMs: 40_000 }, { totalMs: 34_000 }).ok).toBe(true);
    expect(judge({ totalMs: 41_000 }, { totalMs: 34_000 })).toMatchObject({ ok: false, reason: expect.stringContaining('20%') });
  });
});
