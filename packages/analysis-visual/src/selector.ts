import type { DomNode } from '@yomorai/schemas';

/**
 * Mask selectors are matched against captured snapshots, not a live document,
 * so only a subset of CSS is supported:
 *
 *   - a tag name or `*`
 *   - `#id`
 *   - `.class` (any number)
 *   - `[attr]`, `[attr=value]`, `[attr^=value]`, `[attr$=value]`, `[attr*=value]`, `[attr~=value]`
 *     (values may be quoted)
 *   - any combination of the above on one element, e.g. `div.card[data-state="open"]`
 *   - comma-separated lists of such compound selectors
 *
 * Combinators (descendant, `>`, `+`, `~`) and pseudo-classes are not
 * supported; a selector using them is reported as unsupported and masks nothing.
 */
interface AttrTest {
  name: string;
  op: string | null;
  value: string;
}
interface Compound {
  tag: string | null;
  id: string | null;
  classes: string[];
  attrs: AttrTest[];
}

const TAG = /^([a-zA-Z][\w-]*|\*)/;
const ID = /^#([\w-]+)/;
const CLASS = /^\.([\w-]+)/;
const ATTR = /^\[\s*([\w:-]+)\s*(?:([~^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]/;

function parseCompound(source: string): Compound | null {
  let rest = source.trim();
  if (rest === '') return null;
  const out: Compound = { tag: null, id: null, classes: [], attrs: [] };
  const tag = TAG.exec(rest);
  if (tag) {
    out.tag = tag[1] === '*' ? null : (tag[1] ?? '').toLowerCase();
    rest = rest.slice(tag[0].length);
  }
  while (rest !== '') {
    let m: RegExpExecArray | null;
    if ((m = ID.exec(rest))) out.id = m[1] ?? '';
    else if ((m = CLASS.exec(rest))) out.classes.push(m[1] ?? '');
    else if ((m = ATTR.exec(rest))) out.attrs.push({ name: m[1] ?? '', op: m[2] ?? null, value: m[3] ?? m[4] ?? m[5] ?? '' });
    else return null;
    rest = rest.slice(m[0].length);
  }
  return out;
}

function splitList(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const c of selector) {
    if (quote) {
      if (c === quote) quote = '';
      current += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      current += c;
      continue;
    }
    if (c === '[') depth += 1;
    if (c === ']') depth -= 1;
    if (c === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += c;
  }
  parts.push(current);
  return parts;
}

/** Returns a matcher for the selector, or null when it is outside the supported subset. */
export function compileSelector(selector: string): ((node: DomNode) => boolean) | null {
  const compounds: Compound[] = [];
  for (const part of splitList(selector)) {
    const compound = parseCompound(part);
    if (!compound) return null;
    compounds.push(compound);
  }
  const test = (c: Compound, n: DomNode): boolean => {
    if (c.tag !== null && n.tag.toLowerCase() !== c.tag) return false;
    if (c.id !== null && n.attrs['id'] !== c.id) return false;
    if (c.classes.length > 0) {
      const classes = (n.attrs['class'] ?? '').split(/\s+/);
      if (!c.classes.every((k) => classes.includes(k))) return false;
    }
    return c.attrs.every((a) => {
      const v = n.attrs[a.name];
      if (v === undefined) return false;
      switch (a.op) {
        case null:
          return true;
        case '=':
          return v === a.value;
        case '^=':
          return a.value !== '' && v.startsWith(a.value);
        case '$=':
          return a.value !== '' && v.endsWith(a.value);
        case '*=':
          return a.value !== '' && v.includes(a.value);
        case '~=':
          return v.split(/\s+/).includes(a.value);
        default:
          return false;
      }
    });
  };
  return (node) => compounds.some((c) => test(c, node));
}
