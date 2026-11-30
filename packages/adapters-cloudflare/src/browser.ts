import { createPlaywrightProvider, type PlaywrightProviderOptions } from '@yomorai/browser';
import type { BrowserProvider } from '@yomorai/core';

/** The Browser Run binding (`browser` in the Wrangler configuration), as far as this adapter is concerned. */
export interface BrowserRunBindingLike {
  fetch: (input: never, init?: never) => Promise<unknown>;
}

/** `launch` of `@cloudflare/playwright`, declared structurally. */
export type BrowserRunLaunch = (binding: never, options?: { keep_alive?: number }) => Promise<unknown>;

export interface BrowserRunOptions {
  /**
   * `launch` from `@cloudflare/playwright`. The Worker application depends on
   * that package and passes its `launch` in, so this package compiles and
   * tests without the Browser Run client installed.
   */
  launch: BrowserRunLaunch;
  /**
   * Source text of axe-core, evaluated in the page for accessibility audits.
   * A Worker has no file system, so the application bundles the file as text
   * and passes it here. Without it audits are skipped and reported as missing.
   */
  axeSource?: string;
  /** Keep the remote browser alive this long between commands (10,000–1,200,000 ms). */
  keepAliveMs?: number;
  stepTimeoutMs?: number;
  navigationTimeoutMs?: number;
}

/**
 * Cloudflare Browser Run as a `BrowserProvider` (BROWSER-001): the same
 * executor as local Chromium, opened with `launch` from `@cloudflare/playwright`.
 * One remote browser per provider; every execution gets its own context.
 *
 * https://developers.cloudflare.com/browser-run/playwright/
 */
export function browserRunProvider(binding: BrowserRunBindingLike, opts: BrowserRunOptions): BrowserProvider {
  const options: PlaywrightProviderOptions = {
    name: 'cloudflare-browser-run',
    launch: () =>
      opts.launch(binding as never, opts.keepAliveMs === undefined ? undefined : { keep_alive: opts.keepAliveMs }) as ReturnType<PlaywrightProviderOptions['launch']>,
    ...(opts.axeSource === undefined ? {} : { axeSource: opts.axeSource }),
    ...(opts.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: opts.stepTimeoutMs }),
    ...(opts.navigationTimeoutMs === undefined ? {} : { navigationTimeoutMs: opts.navigationTimeoutMs }),
  };
  return createPlaywrightProvider(options);
}
