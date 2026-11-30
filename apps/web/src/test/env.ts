/**
 * The little of a browser the dashboard's modules touch when they load, for
 * rendering screens to HTML in Node, and a `fetch` that sends the dashboard's
 * relative API paths to a real local server as a chosen caller.
 *
 * Import this before any dashboard module.
 */
const g = globalThis as Record<string, unknown>;
g.window ??= { location: { hash: '', pathname: '/', search: '' } };
g.history ??= { replaceState: () => undefined };
// No token in storage: every request is authorised by `useCaller` below.
g.sessionStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const realFetch = globalThis.fetch.bind(globalThis);
let base: string | null = null;
let bearer: string | null = null;

/** Relative paths go to `url` with `Authorization: Bearer <token>`; absolute URLs are untouched. */
export function useCaller(url: string, token: string): void {
  base = url;
  bearer = token;
}

globalThis.fetch = (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
  if (typeof input === 'string' && input.startsWith('/') && base) {
    const headers = new Headers(init.headers);
    if (bearer) headers.set('authorization', 'Bearer ' + bearer);
    return realFetch(base + input, { ...init, headers });
  }
  return realFetch(input, init);
};
