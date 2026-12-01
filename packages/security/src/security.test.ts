import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  codeBlock,
  codeSpan,
  createRedactor,
  decryptBlob,
  encryptBlob,
  escapeMarkdown,
  generateKeyHex,
  matchesGlob,
  matchesUrlGlob,
  profileAad,
  REDACTED,
  sha256Hex,
  signWebhookBody,
  timingSafeEqual,
  utf8,
  verifyWebhookSignature,
} from './index.ts';

describe('webhook signatures', () => {
  const secret = 'whsec_test_value';
  const body = '{"action":"opened","number":7}';

  it('[LIFE-009] accepts a correctly signed body', async () => {
    expect(await verifyWebhookSignature(secret, body, await signWebhookBody(secret, body))).toEqual({ ok: true });
  });

  it('[LIFE-009] rejects a missing, malformed or wrong signature and a tampered body', async () => {
    const good = await signWebhookBody(secret, body);
    expect(await verifyWebhookSignature(secret, body, null)).toEqual({ ok: false, reason: 'missing_signature' });
    expect(await verifyWebhookSignature(secret, body, 'sha1=abc')).toEqual({ ok: false, reason: 'malformed_signature' });
    expect(await verifyWebhookSignature(secret, body, await signWebhookBody('other', body))).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(await verifyWebhookSignature(secret, body + ' ', good)).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(await verifyWebhookSignature('', body, good)).toEqual({ ok: false, reason: 'missing_secret' });
  });

  it('[LIFE-009] compares digests without an early exit', () => {
    expect(timingSafeEqual(utf8('abcd'), utf8('abcd'))).toBe(true);
    expect(timingSafeEqual(utf8('abcd'), utf8('abce'))).toBe(false);
    expect(timingSafeEqual(utf8('abcd'), utf8('abc'))).toBe(false);
  });
});

describe('escaping untrusted text for publication', () => {
  it('[GH-003] makes HTML, mentions, links and Markdown inert', () => {
    const out = escapeMarkdown('@org/team <img src=x onerror=alert(1)> [x](https://evil.test) #12 **b** `c`');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
    expect(out).not.toMatch(/@org/);
    expect(out).not.toMatch(/https:\/\//);
    expect(out).not.toMatch(/(^|[^\\])\[x\]/);
    expect(out).not.toMatch(/(^|[^\\])\*\*/);
    expect(out).not.toMatch(/(^|[^\\])#12/);
  });

  it('[GH-003] removes line breaks and truncates', () => {
    expect(escapeMarkdown('a\n\n# heading')).not.toContain('\n');
    expect(escapeMarkdown('x'.repeat(900)).length).toBeLessThanOrEqual(500);
  });

  it('[GH-003] code spans and blocks cannot be closed from inside', () => {
    const tick = String.fromCharCode(96);
    const span = codeSpan('a' + tick + tick + ' b ' + tick + ' @me');
    expect(span.startsWith(tick.repeat(3))).toBe(true);
    expect(span).not.toContain('@me');
    const block = codeBlock('x\n' + tick.repeat(3) + '\n<script>', 'js');
    expect(block.startsWith(tick.repeat(4) + 'js\n')).toBe(true);
    expect(block.endsWith('\n' + tick.repeat(4))).toBe(true);
  });
});

describe('redaction', () => {
  const r = createRedactor(['correct-horse-battery', 'p@ss word/1']);

  it('[MODEL-004] removes configured secret values in plain, URL-encoded and base64 form', () => {
    const text = 'pw=correct-horse-battery url=' + encodeURIComponent('p@ss word/1') + ' b64=' + btoa('correct-horse-battery');
    const out = r.redact(text);
    expect(out).not.toContain('correct-horse-battery');
    expect(out).not.toContain(encodeURIComponent('p@ss word/1'));
    expect(out).not.toContain(btoa('correct-horse-battery'));
    expect(r.containsSecret(text)).toBe(true);
    expect(r.containsSecret(out)).toBe(false);
  });

  it('[MODEL-004] redacts token-bearing URL parameters', () => {
    expect(r.redact('GET https://api.test/v1/me?access_token=abc123&page=2')).toBe('GET https://api.test/v1/me?access_token=' + REDACTED + '&page=2');
  });

  it('[MODEL-004, AUTH-004] redacts headers, bearer tokens, JWTs, provider keys and private keys', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
    const samples = [
      'Authorization: Bearer abcdef0123456789',
      'cookie: session=s3cr3tvalue; theme=dark',
      'token ' + jwt,
      'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'sk-lf-00000000-1111-2222-3333-444444444444',
      'sk_live_abcdefghijklmnop1234',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----',
      'password: "hunter2hunter2"',
    ];
    for (const s of samples) {
      const out = r.redact(s);
      expect(out, s).toContain(REDACTED);
      expect(out).not.toMatch(/abcdef0123456789|s3cr3tvalue|SflKxw|ghp_abc|sk-lf-0000|sk_live_abc|MIIabc|hunter2/);
    }
  });

  it('[MODEL-004] deep-redacts values and sensitive keys, and leaves ordinary text alone', () => {
    const v = r.redactValue({ url: '/x?token=abc', nested: [{ password: 'pw-value-1' }], note: 'Button moved 24px' });
    expect(v).toEqual({ url: '/x?token=' + REDACTED, nested: [{ password: REDACTED }], note: 'Button moved 24px' });
  });
});

describe('profile encryption', () => {
  it('[AUTH-004] round-trips with the right key and binding', async () => {
    const key = generateKeyHex();
    const aad = profileAad('acme/shop', 'preview', 'viewer');
    const blob = await encryptBlob(key, 'k1', aad, '{"cookies":[]}');
    expect(blob.ciphertext).not.toContain('cookies');
    expect(await decryptBlob(key, aad, blob)).toBe('{"cookies":[]}');
  });

  it('[AUTH-004] fails for another repository, environment, profile or key', async () => {
    const key = generateKeyHex();
    const blob = await encryptBlob(key, 'k1', profileAad('acme/shop', 'preview', 'viewer'), 'secret-state');
    await expect(decryptBlob(key, profileAad('acme/other', 'preview', 'viewer'), blob)).rejects.toThrow();
    await expect(decryptBlob(key, profileAad('acme/shop', 'production', 'viewer'), blob)).rejects.toThrow();
    await expect(decryptBlob(key, profileAad('acme/shop', 'preview', 'admin'), blob)).rejects.toThrow();
    await expect(decryptBlob(generateKeyHex(), profileAad('acme/shop', 'preview', 'viewer'), blob)).rejects.toThrow();
  });

  it('uses a fresh IV for every encryption', async () => {
    const key = generateKeyHex();
    const a = await encryptBlob(key, 'k1', 'x', 'same');
    const b = await encryptBlob(key, 'k1', 'x', 'same');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });
});

describe('hashing and globs', () => {
  it('hashes and canonicalises deterministically', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
  });

  it('matches path and URL globs', () => {
    expect(matchesGlob('apps/web/**', 'apps/web/src/a.tsx')).toBe(true);
    expect(matchesGlob('apps/web/*', 'apps/web/src/a.tsx')).toBe(false);
    expect(matchesGlob('docs/**', 'apps/web/readme.md')).toBe(false);
    expect(matchesUrlGlob('https://app.test/api/search*', 'https://app.test/api/search?q=a')).toBe(true);
    expect(matchesUrlGlob('https://app.test/api/search*', 'https://app.test/api/orders')).toBe(false);
  });
});
