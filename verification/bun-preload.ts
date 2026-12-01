/**
 * Loaded before every test file by `bun test` (scripts/test.ts).
 *
 * Bun 1.4.5 has no `expect.poll` or `expect.soft` yet (its documentation
 * already describes them), so they are provided here with the Vitest
 * behaviour our tests rely on:
 *
 * - `expect.poll(fn, { timeout = 1000, interval = 50 }).<matcher>(...)` calls
 *   `fn` until the matcher passes or the timeout ends, then fails with the
 *   matcher's last error.
 * - `expect.soft(value)` is `expect(value)`: it fails at the first miss
 *   instead of at the end of the test, which is stricter, never laxer.
 */
// Loaded by name at run time: the code base is type-checked against Node's types, which know no `bun:test`.
const BUN_TEST = 'bun:test';
const { expect } = (await import(BUN_TEST)) as { expect: unknown };

type Matchers = Record<string, (...args: unknown[]) => unknown>;
const e = expect as unknown as ((value: unknown) => Matchers) & { poll?: unknown; soft?: unknown };

if (typeof e.poll !== 'function') {
  e.poll = (fn: () => unknown, opts: { timeout?: number; interval?: number } = {}) => {
    const timeout = opts.timeout ?? 1000;
    const interval = opts.interval ?? 50;
    return new Proxy(
      {},
      {
        get:
          (_, matcher: string) =>
          async (...args: unknown[]) => {
            const deadline = Date.now() + timeout;
            for (;;) {
              try {
                const value = await fn();
                return e(value)[matcher]!(...args);
              } catch (error) {
                if (Date.now() >= deadline) throw error;
                await new Promise((r) => setTimeout(r, interval));
              }
            }
          },
      },
    );
  };
}

if (typeof e.soft !== 'function') e.soft = (value: unknown) => e(value);

export {};
