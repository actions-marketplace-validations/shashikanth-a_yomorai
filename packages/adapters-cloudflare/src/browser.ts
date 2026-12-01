import { createPlaywrightProvider, type PlaywrightProviderOptions } from '@yomorai/browser';
import type { BrowserProvider } from '@yomorai/core';
import { YomoraiError } from '@yomorai/schemas';

/** The Browser Run binding (`browser` in the Wrangler configuration), as far as this adapter is concerned. */
export interface BrowserRunBindingLike {
  fetch: (input: never, init?: never) => Promise<unknown>;
}

/** `launch` of `@cloudflare/playwright`, declared structurally. */
export type BrowserRunLaunch = (binding: never, options?: { keep_alive?: number }) => Promise<unknown>;
/** `acquire` of `@cloudflare/playwright`: starts a session without connecting to it. */
export type BrowserRunAcquire = (binding: never, options?: { keep_alive?: number }) => Promise<{ sessionId: string }>;
/** `connect` of `@cloudflare/playwright`: attaches to an existing session. Closing that browser only disconnects. */
export type BrowserRunConnect = (binding: never, sessionId: string) => Promise<unknown>;

/**
 * Warm sessions of one repository (BROWSER-012), kept by its coordinating object. A session id is taken
 * for exclusive use and given back when the provider closes; a session that failed is dropped and never
 * offered again.
 */
export interface WarmSessions {
  take(): Promise<string | null>;
  give(sessionId: string): Promise<void>;
  drop(sessionId: string): Promise<void>;
  /** BROWSER-012: milliseconds to wait before launching a new browser, so launches stay under the account's rate. */
  launchTurn?(): Promise<number>;
}

export interface LaunchRetry {
  /** Attempts in all, the first included. */
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Jitter source, 0..1. */
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_LAUNCH_RETRY: LaunchRetry = { attempts: 4, baseDelayMs: 1000, maxDelayMs: 20_000 };

export interface BrowserRunOptions {
  /**
   * `launch` from `@cloudflare/playwright`. The Worker application depends on
   * that package and passes its functions in, so this package compiles and
   * tests without the Browser Run client installed.
   */
  launch: BrowserRunLaunch;
  /** `acquire` and `connect`: with both, sessions are acquired once and reconnected (warm sessions). */
  acquire?: BrowserRunAcquire;
  connect?: BrowserRunConnect;
  sessions?: WarmSessions;
  /**
   * Source text of axe-core, evaluated in the page for accessibility audits.
   * A Worker has no file system, so the application bundles the file as text
   * and passes it here. Without it audits are skipped and reported as missing.
   */
  axeSource?: string;
  /** Source of the pixelmatch module, to compare screenshots inside the browser (VISUAL-006). */
  pixelmatchSource?: string;
  /** Keep the remote browser alive this long between commands (10,000–600,000 ms). */
  keepAliveMs?: number;
  stepTimeoutMs?: number;
  navigationTimeoutMs?: number;
  retry?: LaunchRetry;
}

/** What a failed launch says about itself: rate-limited (with the server's wait), transient, or permanent. */
export function classifyLaunchError(error: unknown): { kind: 'rate_limited' | 'transient' | 'permanent'; retryAfterMs: number | null } {
  const e = error as { status?: unknown; statusCode?: unknown; headers?: { get?: (name: string) => string | null } | Record<string, string>; message?: unknown };
  const text = String(e?.message ?? error);
  const status = Number(e?.status ?? e?.statusCode ?? /\b(429|5\d\d)\b/.exec(text)?.[1] ?? NaN);
  const header = typeof e?.headers?.get === 'function' ? e.headers.get('retry-after') : (e?.headers as Record<string, string> | undefined)?.['retry-after'];
  const named = header ?? /retry-after\D{0,3}(\d+(?:\.\d+)?)/i.exec(text)?.[1] ?? null;
  const seconds = named === null ? NaN : Number(named);
  const retryAfterMs = Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : null;
  if (status === 429 || /too many requests|rate limit/i.test(text)) return { kind: 'rate_limited', retryAfterMs };
  if ((status >= 500 && status < 600) || /ECONNRESET|socket hang up|network|timed? ?out|websocket|unavailable|closed/i.test(text)) return { kind: 'transient', retryAfterMs };
  return { kind: 'permanent', retryAfterMs: null };
}

/**
 * BROWSER-011: opens a browser, retrying rate limits and transient failures with bounded, jittered
 * backoff that never waits less than the server's `Retry-After`. Exhausted or permanent failures end as
 * `browser_unavailable`, retryable, so that the stage or Workflow step is retried as a whole.
 */
export async function openWithRetry<T>(open: () => Promise<T>, retry: LaunchRetry = DEFAULT_LAUNCH_RETRY): Promise<T> {
  const sleep = retry.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = retry.random ?? Math.random;
  let last: unknown = null;
  for (let attempt = 1; attempt <= retry.attempts; attempt++) {
    try {
      return await open();
    } catch (error) {
      last = error;
      const c = classifyLaunchError(error);
      if (c.kind === 'permanent' || attempt === retry.attempts) break;
      const backoff = Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (attempt - 1));
      const floor = c.retryAfterMs ?? 0;
      // Jitter spreads the retries of concurrent reviews; it is added on top of the server's wait, never taken from it.
      await sleep(Math.max(floor, backoff / 2) + Math.round((backoff / 2) * random()));
    }
  }
  throw new YomoraiError('browser_unavailable', 'The remote browser could not be opened: ' + (last instanceof Error ? last.message.split('\n')[0] : String(last)), { retryable: true, cause: last });
}

interface BrowserLike {
  isConnected?(): boolean;
  once?(event: 'disconnected', fn: () => void): unknown;
}

/**
 * Cloudflare Browser Run as a `BrowserProvider` (BROWSER-001, BROWSER-011): the same executor as local
 * Chromium. With `acquire` and `connect`, a warm session of the repository is reconnected when one is
 * free, otherwise a new one is acquired; either way every execution still gets a new context
 * (BROWSER-006). A session that cannot be connected, or disconnects, is dropped and never reused.
 *
 * https://developers.cloudflare.com/browser-run/playwright/
 */
export function browserRunProvider(binding: BrowserRunBindingLike, opts: BrowserRunOptions): BrowserProvider {
  const keepAlive = opts.keepAliveMs === undefined ? undefined : { keep_alive: opts.keepAliveMs };
  let session: { id: string; healthy: boolean; closing: boolean } | null = null;

  async function openSession(): Promise<unknown> {
    if (!opts.acquire || !opts.connect) return opts.launch(binding as never, keepAlive);
    const warm = await opts.sessions?.take();
    if (warm) {
      try {
        return watch(await opts.connect(binding as never, warm), warm);
      } catch {
        // Sessions also close when the service rolls out a release: a session that does not connect is gone.
        await opts.sessions?.drop(warm);
      }
    }
    // A wide fan-out starts its new browsers staggered (3 launches per second per account on Workers Paid).
    const wait = (await opts.sessions?.launchTurn?.()) ?? 0;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const { sessionId } = await opts.acquire(binding as never, keepAlive);
    try {
      return watch(await opts.connect(binding as never, sessionId), sessionId);
    } catch (error) {
      await opts.sessions?.drop(sessionId);
      throw error;
    }
  }
  const watch = (browser: unknown, id: string) => {
    const b = browser as BrowserLike;
    const current = { id, healthy: true, closing: false };
    session = current;
    b.once?.('disconnected', () => {
      // Our own close disconnects too; only a disconnect nobody asked for marks the session as gone.
      if (!current.closing) current.healthy = false;
    });
    return browser;
  };

  const inner = createPlaywrightProvider({
    name: 'cloudflare-browser-run',
    launch: () => openWithRetry(openSession, opts.retry) as ReturnType<PlaywrightProviderOptions['launch']>,
    ...(opts.axeSource === undefined ? {} : { axeSource: opts.axeSource }),
    ...(opts.pixelmatchSource === undefined ? {} : { pixelmatchSource: opts.pixelmatchSource }),
    ...(opts.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: opts.stepTimeoutMs }),
    ...(opts.navigationTimeoutMs === undefined ? {} : { navigationTimeoutMs: opts.navigationTimeoutMs }),
  });
  return {
    name: inner.name,
    execute: (request) => inner.execute(request),
    ...(inner.diffImages ? { diffImages: inner.diffImages.bind(inner) } : {}),
    async close() {
      // Closing a connected session only disconnects; a session that is still healthy is offered again.
      const held = session;
      session = null;
      if (held) held.closing = true;
      await inner.close();
      if (!held || !opts.sessions) return;
      if (held.healthy) await opts.sessions.give(held.id);
      else await opts.sessions.drop(held.id);
    },
  };
}
