import type { Environment, RepoConfig } from '@yomorai/schemas';
import { matchesUrlGlob } from '@yomorai/security';

/**
 * Request policy for a browser execution (SCEN-003, BROWSER-007). Pure, so the
 * rules can be tested exhaustively without a browser.
 */

export type SafeRequests = RepoConfig['environments'][Environment]['safeRequests'];

export interface GuardRequest {
  method: string;
  url: string;
  /** True for a top-level document navigation. */
  isMainFrameNavigation: boolean;
}

export interface GuardPolicy {
  environment: Environment;
  /** Origins of the environment under review. */
  allowedOrigins: string[];
  safeRequests: SafeRequests;
}

export type GuardDecision =
  | { action: 'allow' }
  | { action: 'block'; by: 'production_guard' | 'navigation_allowlist'; reason: string };

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

export const isMutating = (method: string): boolean => !READ_ONLY.has(method.toUpperCase());

export function isSafeListed(method: string, url: string, safeRequests: SafeRequests): boolean {
  return safeRequests.some((s) => s.method === method.toUpperCase() && matchesUrlGlob(s.url, url));
}

export function decideRequest(request: GuardRequest, policy: GuardPolicy): GuardDecision {
  const origin = originOf(request.url);

  // BROWSER-007: top-level navigation stays inside the environment's allowlist.
  if (request.isMainFrameNavigation) {
    if (request.url === 'about:blank') return { action: 'allow' };
    if (!origin || !policy.allowedOrigins.includes(origin)) {
      return { action: 'block', by: 'navigation_allowlist', reason: 'top-level navigation to ' + (origin ?? 'a non-http URL') + ' is outside the origin allowlist' };
    }
  }

  // SCEN-003: production is read-only. A request that could change state is
  // stopped before it leaves the browser unless its exact method and URL
  // pattern were declared safe.
  if (policy.environment === 'production' && isMutating(request.method) && origin !== null && policy.allowedOrigins.includes(origin)) {
    if (!isSafeListed(request.method, request.url, policy.safeRequests)) {
      return { action: 'block', by: 'production_guard', reason: request.method.toUpperCase() + ' to production is not on the safe-request allowlist' };
    }
  }
  return { action: 'allow' };
}

/**
 * SCEN-008: would production guard this request? Used while running preview,
 * where nothing is blocked, to learn which step production must stop before.
 */
export function wouldBeGuardedInProduction(
  request: { method: string; url: string },
  previewOrigins: string[],
  production: { productionOrigin: string; safeRequests: SafeRequests },
): boolean {
  const origin = originOf(request.url);
  if (!origin || !previewOrigins.includes(origin) || !isMutating(request.method)) return false;
  const mirrored = production.productionOrigin + request.url.slice(origin.length);
  return !isSafeListed(request.method, mirrored, production.safeRequests);
}

/** AUTH-006: keep only the cookies and storage that belong to the declared origins. */
export function restrictStorageState(state: unknown, origins: string[]): { cookies: Record<string, unknown>[]; origins: { origin: string; localStorage: unknown[] }[] } {
  const hosts = origins.map((o) => new URL(o).hostname);
  const s = (state ?? {}) as { cookies?: Record<string, unknown>[]; origins?: { origin: string; localStorage: unknown[] }[] };
  const cookieAllowed = (domain: unknown) => {
    if (typeof domain !== 'string') return false;
    const d = domain.replace(/^\./, '');
    // A cookie for a parent domain would also be sent to sibling hosts; require an exact host match.
    return hosts.includes(d);
  };
  return {
    cookies: (s.cookies ?? []).filter((c) => cookieAllowed(c.domain)),
    origins: (s.origins ?? []).filter((o) => origins.includes(o.origin)),
  };
}
