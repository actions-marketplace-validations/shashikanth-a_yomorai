import type { RuntimeEvent } from '@yomorai/schemas';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Hex runs of 8+ mixing digits and letters, so ordinary words made of a–f and plain numbers survive. */
const HEX = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const CLOCK = /\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g;
const EPOCH = /\b1\d{9}(?:\d{3})?\b/g;
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>)\]]+/gi;
/** Bundler content hashes that are not hex: 8+ characters mixing lower case, upper case and digits. */
const MIXED_HASH = /(?<=[._/-])(?=[A-Za-z0-9]*[a-z])(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{8,}(?=[./?]|$)/g;

const stripIds = (text: string): string => text.replace(UUID, '<uuid>').replace(ISO_TIME, '<time>').replace(HEX, '<hash>');

/**
 * A URL reduced to what identifies the resource across environments and
 * builds: no scheme, host or port; no fragment; ids, hashes and numbers
 * replaced by placeholders in the path and query.
 */
export function normalizeUrl(url: string): string {
  if (url === '') return '';
  let rest = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '');
  // Trailing ":line:column" as browsers print it in stack frames.
  rest = rest.replace(/(?::\d+){1,2}$/, '');
  const hash = rest.indexOf('#');
  if (hash >= 0) rest = rest.slice(0, hash);
  const q = rest.indexOf('?');
  const path = (q >= 0 ? rest.slice(0, q) : rest) || '/';
  const query = q >= 0 ? rest.slice(q + 1) : '';
  const clean = (part: string) => stripIds(part).replace(MIXED_HASH, '<hash>').replace(/\d+/g, '<n>');
  const params = query === '' ? '' : `?${query.split('&').filter(Boolean).map(clean).sort().join('&')}`;
  return clean(path) + params;
}

/** A message with URLs reduced to normalised paths and volatile ids, hashes and timestamps replaced. */
export function normalizeMessage(message: string): string {
  return stripIds(message.replace(URL_IN_TEXT, (u) => normalizeUrl(u)))
    .replace(CLOCK, '<time>')
    .replace(EPOCH, '<time>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * RUNTIME-002: the comparison key of an event — type, normalised message,
 * normalised URL path and status. Production and preview have different
 * origins, so the origin is never part of the key.
 */
export function normalizeEvent(e: RuntimeEvent): string {
  return [e.type, normalizeMessage(e.message), normalizeUrl(e.url), e.status ?? ''].join(' | ');
}
