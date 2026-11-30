import { useEffect } from 'react';

declare global {
  interface Window {
    __APP_READY__?: boolean;
  }
}

/**
 * Sets the document title and, once `loaded` is true, raises the readiness
 * signal `window.__APP_READY__`. Routes that fetch data pass `loaded` only
 * after that data has arrived.
 */
export function usePage(title: string, loaded = true): void {
  useEffect(() => {
    document.title = `${title} — Larkspur Goods`;
  }, [title]);

  useEffect(() => {
    if (loaded) window.__APP_READY__ = true;
  }, [loaded]);
}
