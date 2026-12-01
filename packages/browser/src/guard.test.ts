import { describe, expect, it } from 'vitest';
import { decideRequest, isSafeListed, wouldBeGuardedInProduction, type GuardPolicy } from './guard.ts';

const prod: GuardPolicy = {
  environment: 'production',
  allowedOrigins: ['https://app.example.com'],
  safeRequests: [{ method: 'POST', url: 'https://app.example.com/api/search*', reason: 'read-only search' }],
};
const prev: GuardPolicy = { environment: 'preview', allowedOrigins: ['https://preview.example.com'], safeRequests: [] };
const req = (method: string, url: string, isMainFrameNavigation = false) => ({ method, url, isMainFrameNavigation });

describe('request guard', () => {
  it('[SCEN-003] blocks every state-changing method to production origins', () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'post', 'CONNECT', 'PROPFIND', 'MADEUP']) {
      expect(decideRequest(req(m, 'https://app.example.com/api/orders'), prod), m).toMatchObject({ action: 'block', by: 'production_guard' });
    }
    for (const m of ['GET', 'HEAD', 'OPTIONS', 'get']) expect(decideRequest(req(m, 'https://app.example.com/api/orders'), prod), m).toEqual({ action: 'allow' });
  });

  it('[SCEN-003] lets through only the exact method and URL pattern on the safe-request allowlist', () => {
    expect(decideRequest(req('POST', 'https://app.example.com/api/search?q=mug'), prod)).toEqual({ action: 'allow' });
    expect(decideRequest(req('PUT', 'https://app.example.com/api/search?q=mug'), prod).action).toBe('block');
    expect(decideRequest(req('POST', 'https://app.example.com/api/orders?next=/api/search'), prod).action).toBe('block');
    expect(isSafeListed('POST', 'https://evil.example.net/api/search', prod.safeRequests)).toBe(false);
  });

  it('[SCEN-003] does not block preview, nor third-party requests from production pages', () => {
    expect(decideRequest(req('POST', 'https://preview.example.com/api/orders'), prev)).toEqual({ action: 'allow' });
    expect(decideRequest(req('POST', 'https://analytics.example.net/collect'), prod)).toEqual({ action: 'allow' });
  });

  it('[BROWSER-007] confines top-level navigation to the allowlist in both environments', () => {
    expect(decideRequest(req('GET', 'https://evil.example.net/', true), prev)).toMatchObject({ action: 'block', by: 'navigation_allowlist' });
    expect(decideRequest(req('GET', 'https://app.example.com.evil.example.net/', true), prod).action).toBe('block');
    expect(decideRequest(req('GET', 'javascript:alert(1)', true), prev).action).toBe('block');
    expect(decideRequest(req('GET', 'data:text/html,<h1>x</h1>', true), prev).action).toBe('block');
    expect(decideRequest(req('GET', 'https://preview.example.com/pricing', true), prev)).toEqual({ action: 'allow' });
    // Sub-resources from other origins are allowed.
    expect(decideRequest(req('GET', 'https://cdn.example.net/app.js'), prev)).toEqual({ action: 'allow' });
  });

  it('[SCEN-008] judges a preview request as production would', () => {
    const production = { productionOrigin: 'https://app.example.com', safeRequests: prod.safeRequests };
    const origins = ['https://preview.example.com'];
    expect(wouldBeGuardedInProduction({ method: 'POST', url: 'https://preview.example.com/api/orders' }, origins, production)).toBe(true);
    expect(wouldBeGuardedInProduction({ method: 'POST', url: 'https://preview.example.com/api/search?q=a' }, origins, production)).toBe(false);
    expect(wouldBeGuardedInProduction({ method: 'GET', url: 'https://preview.example.com/api/orders' }, origins, production)).toBe(false);
    expect(wouldBeGuardedInProduction({ method: 'POST', url: 'https://analytics.example.net/collect' }, origins, production)).toBe(false);
  });
});
