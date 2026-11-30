/**
 * Bounded concurrency for one review (BROWSER-009, MODEL-007).
 *
 * A semaphore admits at most `size` tasks at once and starts waiting tasks
 * in the order they asked (FIFO), so the order in which work is admitted
 * follows the order in which it was requested, not the order in which
 * earlier work happened to finish.
 */
export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  /** Highest number of tasks that ran at the same time. */
  peak = 0;

  constructor(readonly size: number) {
    if (!Number.isInteger(size) || size < 1) throw new RangeError('a pool needs at least one slot, got ' + size);
  }

  get inFlight(): number {
    return this.active;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.size) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
    this.peak = Math.max(this.peak, this.active);
    try {
      return await task();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

/**
 * Maps `items` with at most `limit` calls of `fn` in flight. Results keep the
 * order of `items` whatever the completion order; the first rejection is
 * rethrown after every started call has settled, so nothing keeps running
 * behind a failed map.
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const gate = new Semaphore(Math.max(1, Math.min(limit, items.length || 1)));
  const settled = await Promise.allSettled(items.map((item, i) => gate.run(() => fn(item, i))));
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map((s) => (s as PromiseFulfilledResult<R>).value);
}

/** FNV-1a, 64-bit, as 13 base-32 characters: a short, stable token for derived identifiers. */
export function stableToken(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(32).padStart(13, '0');
}

/**
 * Identifiers derived from a stable seed (review, scenario, environment, pass,
 * attempt) instead of a shared counter, so that concurrent executions get the
 * same identifiers whatever order they finish in.
 */
export function derivedIds(seed: string): { next(prefix: string): string; token: string } {
  const token = stableToken(seed);
  let n = 0;
  return { token, next: (prefix: string) => prefix + '_' + token + '_' + ++n };
}
