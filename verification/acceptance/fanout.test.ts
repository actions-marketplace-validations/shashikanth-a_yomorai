import { describe, expect, it } from 'vitest';
import { browserRunProvider } from '@yomorai/adapters-cloudflare';
import { BrowserSlots, browserLimitOf, launchIntervalOf } from '../../apps/worker/src/browser-slots.ts';
import { memoryKv } from '../../apps/worker/src/kv.ts';
import { chunk } from '../../apps/worker/src/review-steps.ts';

/** BROWSER-016: wide fan-out on Browser Run, within the account's concurrency and launch rate. */
describe('wide fan-out within the launch rate', () => {
  it('[BROWSER-016] the default limit fans a 12-scenario wave out one scenario per browser, never above the account limit, with launches spaced', () => {
    expect(browserLimitOf({ BROWSER_ACCOUNT_LIMIT: '200' })).toBe(12);
    expect(browserLimitOf({ BROWSER_ACCOUNT_LIMIT: '3' })).toBe(3);
    const lanes = browserLimitOf({ BROWSER_ACCOUNT_LIMIT: '200' });
    const wave = Array.from({ length: 12 }, (_, i) => i);
    // The batch size review-steps uses: as small as one scenario per lane.
    expect(chunk(wave, Math.min(4, Math.max(1, Math.ceil(wave.length / lanes)))).map((b) => b.length)).toEqual(Array.from({ length: 12 }, () => 1));
    const slots = new BrowserSlots(memoryKv(new Map()), { limit: lanes, leaseMs: 60_000, keepAliveMs: 600_000, launchIntervalMs: launchIntervalOf({}) });
    const waits = wave.map(() => slots.reserveLaunch(0));
    // 400 ms apart: 2.5 launches a second, under Browser Run's 3 new browsers per second.
    expect(waits.at(-1)).toBe(11 * 400);
    expect(1000 / launchIntervalOf({})).toBeLessThan(3);
  });

  it('[BROWSER-016] the adapter waits for its launch turn before acquiring a new browser', async () => {
    const events: string[] = [];
    const provider = browserRunProvider(
      { fetch: async () => undefined } as never,
      {
        launch: (async () => {
          throw new Error('not used');
        }) as never,
        acquire: (async () => (events.push('acquire'), { sessionId: 's1' })) as never,
        connect: (async () => {
          events.push('connect');
          throw Object.assign(new Error('session closed'), { status: 400 });
        }) as never,
        sessions: { take: async () => null, give: async () => {}, drop: async () => void events.push('drop'), launchTurn: async () => (events.push('turn'), 30) },
        retry: { attempts: 1, baseMs: 1, maxMs: 1 },
      } as never,
    );
    const started = Date.now();
    await expect(provider.execute({ scenario: { steps: [] } } as never)).rejects.toThrow();
    expect(events.slice(0, 2)).toEqual(['turn', 'acquire']);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    await provider.close();
  });
});
