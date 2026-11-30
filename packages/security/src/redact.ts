/**
 * MODEL-004 / AUTH-004: secrets are removed from anything that leaves the
 * engine as a prompt, log line, trace, evidence item or report.
 */

export const REDACTED = '[REDACTED]';

const SENSITIVE_PARAM =
  /^(access_?token|id_?token|refresh_?token|token|api_?key|apikey|key|secret|client_?secret|password|passwd|pwd|auth|authorization|session|sid|sig|signature|code|jwt|otp)$/i;

type Replacer = (match: string, a?: string, b?: string) => string;

const PATTERNS: { re: RegExp; replace: Replacer }[] = [
  {
    re: /\b(authorization|proxy-authorization|x-api-key|cookie|set-cookie)\s*[:=]\s*[^\r\n]+/gi,
    replace: (_m, a) => a + ': ' + REDACTED,
  },
  { re: /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, replace: (_m, a) => a + ' ' + REDACTED },
  { re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, replace: () => REDACTED },
  { re: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, replace: () => REDACTED },
  { re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: () => REDACTED },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replace: () => REDACTED },
  { re: /\b(sk|pk|rk)-(lf-|live-|test-|proj-)?[A-Za-z0-9-]{16,}\b/g, replace: () => REDACTED },
  { re: /\b(sk|pk|rk)_(live_|test_)?[A-Za-z0-9]{16,}\b/g, replace: () => REDACTED },
  { re: /\bxox[abpors]-[A-Za-z0-9-]{10,}\b/g, replace: () => REDACTED },
  {
    re: /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)(["']?\s*[:=]\s*["']?)[^\s"',;&]{4,}/gi,
    replace: (_m, a, b) => (a ?? '') + (b ?? '') + REDACTED,
  },
];

function redactUrlParams(text: string): string {
  return text.replace(/([?&#;])([A-Za-z0-9_.\-[\]]+)=([^&#\s"'<>]*)/g, (all, sep: string, name: string) =>
    SENSITIVE_PARAM.test(name) ? sep + name + '=' + REDACTED : all,
  );
}

function base64(s: string): string {
  try {
    return btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  } catch {
    return s;
  }
}

export interface Redactor {
  /** Replace anything secret-shaped, and every configured secret value. */
  redact(text: string): string;
  /** True if the text contains a configured secret value in any known encoding. */
  containsSecret(text: string): boolean;
  /** Deep-redact strings in a JSON-like value. */
  redactValue<T>(value: T): T;
}

export function createRedactor(secretValues: Iterable<string> = []): Redactor {
  const secrets = [...new Set([...secretValues].filter((s) => typeof s === 'string' && s.length >= 4))];
  // Longest first, so a secret that contains another is replaced whole.
  const all = [...new Set(secrets.flatMap((s) => [s, encodeURIComponent(s), base64(s)]))]
    .filter((v) => v.length >= 4)
    .sort((a, b) => b.length - a.length);

  const containsSecret = (text: string) => all.some((s) => text.includes(s));

  const redact = (text: string) => {
    let out = text;
    for (const s of all) out = out.split(s).join(REDACTED);
    out = redactUrlParams(out);
    for (const p of PATTERNS) out = out.replace(p.re, p.replace as (...args: string[]) => string);
    return out;
  };

  const redactValue = <T>(value: T): T => {
    if (typeof value === 'string') return redact(value) as T;
    if (Array.isArray(value)) return value.map(redactValue) as T;
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [
          k,
          SENSITIVE_PARAM.test(k) && typeof v === 'string' ? REDACTED : redactValue(v),
        ]),
      ) as T;
    }
    return value;
  };

  return { redact, containsSecret, redactValue };
}
