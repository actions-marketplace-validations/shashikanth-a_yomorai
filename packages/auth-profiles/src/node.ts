/**
 * Node-only: a human signs in through a visible Chromium on the machine that
 * runs the review (AUTH-002, the CLI's channel). Not exported from the package
 * index, so that portable hosts never load a browser driver.
 */
import type { Browser } from 'playwright';
import type { HumanAuthChannel } from './resolver.ts';

export interface LocalHeadedOptions {
  /** Replaces the default launch of a headed Chromium. */
  launch?: () => Promise<Browser>;
}

export function localHeadedChannel(opts: LocalHeadedOptions = {}): HumanAuthChannel {
  return {
    async open(input) {
      const browser = await (opts.launch ?? (async () => (await import('playwright')).chromium.launch({ headless: false })))();
      let closed = false;
      const close = async () => {
        if (closed) return;
        closed = true;
        await browser.close().catch(() => {});
      };
      try {
        // A context of its own: the person's session shares nothing with any other browser state.
        const context = await browser.newContext({ serviceWorkers: 'block' });
        const page = await context.newPage();
        await page.goto(input.loginUrl, { waitUntil: 'load' });
        return {
          sessionUrl: null,
          expiresAt: input.expiresAt,
          async waitForCompletion(signal) {
            try {
              if (signal.aborted) return null;
              const gone = new Promise<null>((resolve) => {
                page.once('close', () => resolve(null));
                browser.once('disconnected', () => resolve(null));
                signal.addEventListener('abort', () => resolve(null), { once: true });
              });
              // Without a success selector there is nothing to observe; closing the window ends the session.
              const confirmed = input.successSelector
                ? page
                    .locator(input.successSelector)
                    .first()
                    .waitFor({ state: 'visible', timeout: 0 })
                    .then(
                      () => true as const,
                      () => null,
                    )
                : new Promise<null>(() => {});
              if ((await Promise.race([confirmed, gone])) !== true) return null;
              return { storageState: await context.storageState() };
            } catch {
              return null;
            } finally {
              await close();
            }
          },
        };
      } catch (error) {
        await close();
        throw new Error('The local browser could not open the sign-in page: ' + (error instanceof Error ? error.message.split('\n')[0] : String(error)));
      }
    },
  };
}
