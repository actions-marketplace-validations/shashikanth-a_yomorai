/**
 * Linear scanner for CSS/SCSS: `@import`/`@use` targets, custom properties a
 * stylesheet defines, and where it uses them (`var(--x)`), together with the
 * class names of the rule each use sits in.
 */

export interface CssTokenUse {
  token: string;
  /** Classes of the styled element; empty together with `global` for element/root selectors. */
  classes: string[];
  /** True when the rule has no class to attribute the use to (e.g. `body`, `a:hover`). */
  global: boolean;
}

export interface CssFacts {
  imports: string[];
  /** Custom property -> custom properties its value refers to. */
  defines: Map<string, string[]>;
  uses: CssTokenUse[];
}

const isNameChar = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95 || c > 127;

/** Names of the custom properties referenced through `var(--name …)` in `text`. */
export function cssVarNames(text: string): string[] {
  const out: string[] = [];
  let pos = 0;
  for (;;) {
    const at = text.indexOf('var(', pos);
    if (at === -1) break;
    let i = at + 4;
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) i++;
    pos = at + 4;
    if (text[i] !== '-' || text[i + 1] !== '-') continue;
    let j = i + 2;
    while (j < text.length && isNameChar(text.charCodeAt(j))) j++;
    if (j > i + 2) out.push(text.slice(i, j));
    pos = j;
  }
  return out;
}

/** Remove bracketed parts `( … )` and `[ … ]` from a selector. */
function stripGroups(selector: string): string {
  let out = '';
  let depth = 0;
  for (const ch of selector) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  return out;
}

function classesIn(compound: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < compound.length; i++) {
    if (compound[i] !== '.') continue;
    let j = i + 1;
    while (j < compound.length && isNameChar(compound.charCodeAt(j))) j++;
    if (j > i + 1 && !/[0-9]/.test(compound[i + 1]!)) out.push(compound.slice(i + 1, j));
    i = j - 1;
  }
  return out;
}

interface Frame {
  classes: string[];
  global: boolean;
  transparent: boolean;
}

/** Classes of the element a selector list styles, resolving SCSS `&` against the parent rule. */
function selectorTarget(prelude: string, parent: Frame | undefined): Frame {
  const classes = new Set<string>();
  let global = false;
  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < prelude.length; i++) {
    const ch = prelude[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(prelude.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(prelude.slice(start));
  for (const part of parts) {
    const plain = stripGroups(part).trim();
    if (plain === '') continue;
    const compounds = plain.split(/[\s>+~]+/).filter((c) => c !== '');
    let found: string[] = [];
    for (let i = compounds.length - 1; i >= 0 && found.length === 0; i--) {
      const compound = compounds[i]!;
      if (compound.startsWith('&') && parent && !parent.global) {
        const suffix = /^&([\w-]+)/.exec(compound)?.[1];
        const own = classesIn(compound.slice(1 + (suffix?.length ?? 0)));
        if (suffix !== undefined) found = parent.classes.map((c) => c + suffix);
        else found = own.length > 0 ? own : [...parent.classes];
      } else found = classesIn(compound);
    }
    if (found.length === 0 && parent && !parent.global && parent.classes.length > 0 && !plain.startsWith(':root') && plain !== 'html' && plain !== 'body') {
      // Nested rule without a class of its own (`.card { h2 { … } }`): attribute to the parent.
      found = [...parent.classes];
    }
    if (found.length === 0) global = true;
    for (const c of found) classes.add(c);
  }
  return { classes: [...classes], global, transparent: false };
}

function importTargets(statement: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < statement.length) {
    const ch = statement[i]!;
    if (ch === '"' || ch === "'") {
      const end = statement.indexOf(ch, i + 1);
      if (end === -1) break;
      out.push(statement.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    if (statement.startsWith('url(', i)) {
      const end = statement.indexOf(')', i);
      if (end === -1) break;
      const inner = statement.slice(i + 4, end).trim();
      const q = inner[0];
      out.push((q === '"' || q === "'") && inner.endsWith(q) ? inner.slice(1, -1) : inner);
      i = end + 1;
      continue;
    }
    i++;
  }
  return out.filter((s) => s !== '');
}

export function scanCss(src: string, scss: boolean): CssFacts {
  const facts: CssFacts = { imports: [], defines: new Map(), uses: [] };
  const n = src.length;
  const stack: Frame[] = [];
  let parts: string[] = [];
  let segStart = 0;
  let paren = 0;
  let i = 0;

  const take = (end: number): string => {
    parts.push(src.slice(segStart, end));
    const text = parts.join('').trim();
    parts = [];
    return text;
  };
  const context = (): Frame | undefined => {
    for (let k = stack.length - 1; k >= 0; k--) if (!stack[k]!.transparent) return stack[k];
    return undefined;
  };
  const statement = (text: string): void => {
    if (text === '') return;
    if (text.startsWith('@')) {
      const name = /^@([\w-]+)/.exec(text)?.[1] ?? '';
      if (name === 'import' || name === 'use' || name === 'forward') {
        const targets = importTargets(text.slice(name.length + 1));
        // `@import url(x)` is an import; a bare url() elsewhere is not.
        facts.imports.push(...(name === 'import' ? targets : targets.slice(0, 1)));
      }
      return;
    }
    const colon = text.indexOf(':');
    if (colon === -1) return;
    const prop = text.slice(0, colon).trim();
    const refs = cssVarNames(text.slice(colon + 1));
    if (prop.startsWith('--')) {
      facts.defines.set(prop, [...new Set([...(facts.defines.get(prop) ?? []), ...refs])]);
      return;
    }
    if (prop.startsWith('$') || refs.length === 0) return;
    const frame = context();
    for (const token of refs) {
      facts.uses.push(frame ? { token, classes: frame.classes, global: frame.global } : { token, classes: [], global: true });
    }
  };

  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 47 && src.charCodeAt(i + 1) === 42) {
      parts.push(src.slice(segStart, i));
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      segStart = i;
      continue;
    }
    if (scss && c === 47 && src.charCodeAt(i + 1) === 47 && paren === 0 && (i === 0 || /[\s;{}]/.test(src[i - 1]!))) {
      parts.push(src.slice(segStart, i));
      const end = src.indexOf('\n', i);
      i = end === -1 ? n : end;
      segStart = i;
      continue;
    }
    if (c === 34 || c === 39) {
      i++;
      while (i < n) {
        const d = src.charCodeAt(i);
        if (d === 92) {
          i += 2;
          continue;
        }
        if (d === c || d === 10) break;
        i++;
      }
      i++;
      continue;
    }
    if (c === 40) {
      paren++;
      i++;
      continue;
    }
    if (c === 41) {
      paren = Math.max(0, paren - 1);
      i++;
      continue;
    }
    if (c === 35 && src.charCodeAt(i + 1) === 123) {
      const end = src.indexOf('}', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (paren === 0 && c === 123) {
      const prelude = take(i);
      if (prelude.startsWith('@')) stack.push({ classes: [], global: false, transparent: true });
      else stack.push(selectorTarget(prelude, context()));
      i++;
      segStart = i;
      continue;
    }
    if (paren === 0 && c === 125) {
      statement(take(i));
      stack.pop();
      i++;
      segStart = i;
      continue;
    }
    if (paren === 0 && c === 59) {
      statement(take(i));
      i++;
      segStart = i;
      continue;
    }
    i++;
  }
  statement(take(n));
  return facts;
}

/** Custom properties whose declarations appear on added or removed lines of a unified diff. */
export function cssPatchChanges(patch: string): { tokens: string[]; other: boolean } {
  const tokens = new Set<string>();
  let other = false;
  for (const line of patch.split('\n')) {
    if (line.length === 0 || (line[0] !== '+' && line[0] !== '-')) continue;
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    const text = line.slice(1).trim();
    if (text === '' || text === '{' || text === '}' || text.startsWith('/*') || text.startsWith('*') || text.startsWith('//')) continue;
    const colon = text.indexOf(':');
    const prop = colon === -1 ? '' : text.slice(0, colon).trim();
    if (prop.startsWith('--') && !/\s/.test(prop)) tokens.add(prop);
    else other = true;
  }
  return { tokens: [...tokens].sort(), other };
}
