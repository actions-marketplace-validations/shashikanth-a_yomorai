/**
 * GitHub App authentication (GH-003): an RS256 JSON Web Token signed with the
 * App's private key, exchanged for a short-lived installation access token.
 *
 * WebCrypto only, so the same code runs in Workers and in Node. The private
 * key and the tokens never appear in an error message or a log line.
 *
 * https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
 * https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app
 */
import { YomoraiError } from '@yomorai/schemas';
import type { Clock } from '@yomorai/core';

export interface AppAuthOptions {
  appId: string | number;
  /** PEM, either PKCS#8 ("BEGIN PRIVATE KEY") or PKCS#1 ("BEGIN RSA PRIVATE KEY"). */
  privateKeyPem: string;
  installationId: string | number;
  fetch: typeof fetch;
  clock: Clock;
  apiBaseUrl?: string;
  apiVersion?: string;
  userAgent?: string;
  /** Refresh the installation token this long before it expires. Default five minutes. */
  refreshSkewMs?: number;
}

export interface AppAuth {
  /** A valid installation access token, from the cache when it is not about to expire. */
  getToken(): Promise<string>;
  /** A fresh App JWT (valid for about nine minutes). */
  createJwt(): Promise<string>;
  /** Drop the cached token, e.g. after GitHub answered 401. */
  invalidate(): void;
}

export const DEFAULT_API_BASE_URL = 'https://api.github.com';
export const DEFAULT_API_VERSION = '2022-11-28';
export const DEFAULT_USER_AGENT = 'yomorai';

const utf8 = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64Decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return [0x80 | bytes.length, ...bytes];
}

const der = (tag: number, content: Uint8Array | number[]): number[] => [tag, ...derLength(content.length), ...content];

/** AlgorithmIdentifier { rsaEncryption (1.2.840.113549.1.1.1), NULL } */
const RSA_ALGORITHM_ID = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];

/** Wrap a PKCS#1 RSAPrivateKey in a PKCS#8 PrivateKeyInfo (RFC 5208), which is what WebCrypto imports. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  return new Uint8Array(der(0x30, [0x02, 0x01, 0x00, ...RSA_ALGORITHM_ID, ...der(0x04, pkcs1)]));
}

/** Decode a PEM private key to PKCS#8 DER. Errors never quote the input. */
export function pemToPkcs8(pem: string): Uint8Array {
  const m = /-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]*?)-----END \1-----/.exec(pem.replace(/\\n/g, '\n'));
  if (!m) {
    throw new YomoraiError('invalid_config', 'GitHub App private key is not a PEM block of type "PRIVATE KEY" or "RSA PRIVATE KEY"');
  }
  let bytes: Uint8Array;
  try {
    bytes = base64Decode(m[2]!.replace(/\s+/g, ''));
  } catch {
    throw new YomoraiError('invalid_config', 'GitHub App private key is not valid base64');
  }
  return m[1] === 'RSA PRIVATE KEY' ? pkcs1ToPkcs8(bytes) : bytes;
}

interface CachedToken {
  token: string;
  expiresAtMs: number;
}

export function createAppAuth(opts: AppAuthOptions): AppAuth {
  const base = (opts.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  const skew = opts.refreshSkewMs ?? 5 * 60_000;
  let key: Promise<CryptoKey> | null = null;
  let cached: CachedToken | null = null;
  let inFlight: Promise<CachedToken> | null = null;

  const signingKey = (): Promise<CryptoKey> => {
    key ??= (async () => {
      const pkcs8 = pemToPkcs8(opts.privateKeyPem);
      try {
        return await crypto.subtle.importKey('pkcs8', pkcs8 as Uint8Array<ArrayBuffer>, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
      } catch {
        throw new YomoraiError('invalid_config', 'GitHub App private key could not be imported as an RSA key');
      }
    })();
    return key;
  };

  const createJwt = async (): Promise<string> => {
    const nowSec = Math.floor(opts.clock.now() / 1000);
    const part = (v: unknown) => base64UrlEncode(utf8.encode(JSON.stringify(v)));
    // iat is backdated by a minute for clock drift; GitHub allows at most ten minutes of validity.
    const signingInput = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: nowSec - 60, exp: nowSec + 9 * 60, iss: String(opts.appId) })}`;
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signingKey(), utf8.encode(signingInput));
    return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
  };

  const exchange = async (): Promise<CachedToken> => {
    const jwt = await createJwt();
    let res: Response;
    try {
      res = await opts.fetch(`${base}/app/installations/${encodeURIComponent(String(opts.installationId))}/access_tokens`, {
        method: 'POST',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${jwt}`,
          'x-github-api-version': opts.apiVersion ?? DEFAULT_API_VERSION,
          'user-agent': opts.userAgent ?? DEFAULT_USER_AGENT,
        },
      });
    } catch {
      // The cause is dropped on purpose: a fetch error may echo request headers.
      throw new YomoraiError('provider_unavailable', 'GitHub could not be reached to obtain an installation token', { retryable: true });
    }
    if (res.status === 429 || res.status >= 500) {
      throw new YomoraiError('provider_unavailable', `GitHub answered ${res.status} to the installation token request`, { retryable: true, details: { status: res.status } });
    }
    if (res.status === 404) {
      throw new YomoraiError('not_found', 'GitHub App installation not found', { details: { status: 404 } });
    }
    if (!res.ok) {
      throw new YomoraiError('not_authorized', `GitHub refused the installation token request (${res.status})`, { details: { status: res.status } });
    }
    const body = (await res.json().catch(() => null)) as { token?: unknown; expires_at?: unknown } | null;
    const expiresAtMs = typeof body?.expires_at === 'string' ? Date.parse(body.expires_at) : NaN;
    if (typeof body?.token !== 'string' || !body.token || Number.isNaN(expiresAtMs)) {
      throw new YomoraiError('provider_unavailable', 'GitHub returned an unusable installation token response', { retryable: true });
    }
    return { token: body.token, expiresAtMs };
  };

  return {
    createJwt,
    invalidate() {
      cached = null;
    },
    async getToken() {
      if (cached && cached.expiresAtMs - opts.clock.now() > skew) return cached.token;
      inFlight ??= exchange().finally(() => {
        inFlight = null;
      });
      cached = await inFlight;
      return cached.token;
    },
  };
}
