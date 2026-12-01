/**
 * A small, dependency-free scanner for JavaScript/TypeScript (with JSX) and for
 * the script/markup/style parts of single-file components. It is not a parser:
 * it produces a flat token stream that is good enough to recognise imports,
 * route tables, request targets and navigation links without ever treating the
 * contents of comments or strings as code. All scanning is linear in the input.
 */
import type { CssFacts } from './css.ts';
import { cssVarNames, scanCss } from './css.ts';

export type TokenType = 'id' | 'p' | 'str' | 'tpl' | 'num' | 're' | 'jsxOpen' | 'jsxAttr' | 'jsxEnd' | 'jsxClose' | 'jsxText';

export interface Token {
  t: TokenType;
  /** Text. For `tpl` the literal chunks joined by {@link HOLE}. */
  v: string;
  /** For `tpl`: source text of each `${…}` expression. */
  x?: string[];
}

/** Marks an interpolation inside a template literal value. */
export const HOLE = '\u0001';

const OPERATORS = [
  '>>>=',
  '...',
  '===',
  '!==',
  '**=',
  '<<=',
  '>>=',
  '>>>',
  '&&=',
  '||=',
  '??=',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '?.',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '**',
  '<<',
  '>>',
];
const REGEX_AFTER_KEYWORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const JSX_AFTER_KEYWORD = new Set(['return', 'default', 'case', 'yield', 'else', 'do', 'await']);
const JSX_AFTER_PUNCT = new Set(['(', ',', '=', ':', '?', '[', '{', '}', ';', '&&', '||', '??', '=>', '!']);
const MAX_DEPTH = 1500;

const isIdStart = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isIdPart = (c: number): boolean => isIdStart(c) || isDigit(c);
const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11 || c === 0xa0 || c === 0xfeff;

class DepthExceeded extends Error {}

/** Tokenize script source. `jsx` enables JSX element recognition. Never throws. */
export function tokenize(src: string, jsx: boolean): Token[] {
  const out: Token[] = [];
  const n = src.length;
  let i = 0;
  let depth = 0;

  const last = (): Token | undefined => out[out.length - 1];

  const regexAllowed = (): boolean => {
    const p = last();
    if (!p) return true;
    if (p.t === 'p') return p.v !== ')' && p.v !== ']' && p.v !== '}';
    if (p.t === 'id') return REGEX_AFTER_KEYWORD.has(p.v);
    return false;
  };

  const jsxAllowed = (): boolean => {
    const p = last();
    if (!p) return true;
    if (p.t === 'p') return JSX_AFTER_PUNCT.has(p.v);
    if (p.t === 'id') return JSX_AFTER_KEYWORD.has(p.v);
    return false;
  };

  const skipSpace = (): void => {
    while (i < n && isSpace(src.charCodeAt(i))) i++;
  };

  /** Decide whether `<` at `i` opens a JSX element rather than a generic or a comparison. */
  const looksLikeJsx = (): boolean => {
    let j = i + 1;
    const c = src.charCodeAt(j);
    if (c === 62) return true; // fragment
    if (!isIdStart(c)) return false;
    while (j < n) {
      const d = src.charCodeAt(j);
      if (isIdPart(d) || d === 46 || d === 45 || d === 58) j++;
      else break;
    }
    const name = src.slice(i + 1, j);
    while (j < n && isSpace(src.charCodeAt(j))) j++;
    const d = src.charCodeAt(j);
    if (d === 44 || d === 61) return false; // <T,> or <T = X>
    if (src.startsWith('extends', j) && !isIdPart(src.charCodeAt(j + 7))) {
      let k = j + 7;
      while (k < n && isSpace(src.charCodeAt(k))) k++;
      if (src.charCodeAt(k) !== 61) return false; // <T extends U>
    }
    if (d === 62) {
      let k = j + 1;
      while (k < n && isSpace(src.charCodeAt(k))) k++;
      const upper = name.charCodeAt(0) >= 65 && name.charCodeAt(0) <= 90;
      // <T>(x: T) => … : a generic arrow function, unless a closing tag follows soon.
      if (src.charCodeAt(k) === 40 && upper && !src.slice(k, k + 4000).includes(`</${name}>`)) return false;
    }
    return true;
  };

  const readString = (quote: number): void => {
    const start = ++i;
    let hasEscape = false;
    while (i < n) {
      const c = src.charCodeAt(i);
      if (c === 92) {
        hasEscape = true;
        i += 2;
        continue;
      }
      if (c === quote || c === 10) break;
      i++;
    }
    let v = src.slice(start, Math.min(i, n));
    if (hasEscape) v = v.replace(/\\(.)/g, '$1');
    if (i < n && src.charCodeAt(i) === quote) i++;
    out.push({ t: 'str', v });
  };

  const readTemplate = (): void => {
    i++;
    const chunks: string[] = [];
    const exprs: string[] = [];
    let chunkStart = i;
    while (i < n) {
      const c = src.charCodeAt(i);
      if (c === 92) {
        i += 2;
        continue;
      }
      if (c === 96) break;
      if (c === 36 && src.charCodeAt(i + 1) === 123) {
        chunks.push(src.slice(chunkStart, i));
        i += 2;
        const exprStart = i;
        const keep = out.length;
        lexJs(true);
        out.length = keep;
        exprs.push(src.slice(exprStart, i).trim());
        i++;
        chunkStart = i;
        continue;
      }
      i++;
    }
    chunks.push(src.slice(chunkStart, Math.min(i, n)));
    i++;
    out.push({ t: 'tpl', v: chunks.join(HOLE), x: exprs });
  };

  const readBraced = (): void => {
    out.push({ t: 'p', v: '{' });
    i++;
    lexJs(true);
    out.push({ t: 'p', v: '}' });
    i++;
  };

  const lexJsx = (): void => {
    if (++depth > MAX_DEPTH) throw new DepthExceeded();
    i++; // <
    let j = i;
    while (j < n) {
      const d = src.charCodeAt(j);
      if (isIdPart(d) || d === 46 || d === 45 || d === 58) j++;
      else break;
    }
    out.push({ t: 'jsxOpen', v: src.slice(i, j) });
    i = j;
    let selfClosed = false;
    for (;;) {
      skipSpace();
      if (i >= n) {
        depth--;
        return;
      }
      const c = src.charCodeAt(i);
      if (c === 47 && src.charCodeAt(i + 1) === 62) {
        out.push({ t: 'jsxEnd', v: '/>' });
        i += 2;
        selfClosed = true;
        break;
      }
      if (c === 62) {
        out.push({ t: 'jsxEnd', v: '>' });
        i++;
        break;
      }
      if (c === 123) {
        readBraced();
        continue;
      }
      if (isIdStart(c)) {
        let k = i;
        while (k < n) {
          const d = src.charCodeAt(k);
          if (isIdPart(d) || d === 45 || d === 58 || d === 46) k++;
          else break;
        }
        out.push({ t: 'jsxAttr', v: src.slice(i, k) });
        i = k;
        skipSpace();
        if (src.charCodeAt(i) === 61) {
          out.push({ t: 'p', v: '=' });
          i++;
          skipSpace();
          const q = src.charCodeAt(i);
          if (q === 34 || q === 39) {
            const end = src.indexOf(String.fromCharCode(q), i + 1);
            const stop = end === -1 ? n : end;
            out.push({ t: 'str', v: src.slice(i + 1, stop) });
            i = stop + 1;
          } else if (q === 123) readBraced();
          else if (q === 60) lexJsx();
        }
        continue;
      }
      i++;
    }
    if (selfClosed) {
      depth--;
      return;
    }
    for (;;) {
      if (i >= n) break;
      const c = src.charCodeAt(i);
      if (c === 60) {
        if (src.charCodeAt(i + 1) === 47) {
          const end = src.indexOf('>', i);
          const stop = end === -1 ? n : end;
          out.push({ t: 'jsxClose', v: src.slice(i + 2, stop).trim() });
          i = stop + 1;
          break;
        }
        const d = src.charCodeAt(i + 1);
        if (isIdStart(d) || d === 62) {
          lexJsx();
          continue;
        }
        i++;
        continue;
      }
      if (c === 123) {
        readBraced();
        continue;
      }
      let k = i;
      while (k < n) {
        const d = src.charCodeAt(k);
        if (d === 60 || d === 123) break;
        k++;
      }
      const text = src.slice(i, k);
      if (text.trim() !== '') out.push({ t: 'jsxText', v: text });
      i = k;
    }
    depth--;
  };

  /** Lex until end of input, or (when `stopAtBrace`) until the unmatched `}`; leaves `i` on it. */
  function lexJs(stopAtBrace: boolean): void {
    if (++depth > MAX_DEPTH) throw new DepthExceeded();
    let braces = 0;
    while (i < n) {
      const c = src.charCodeAt(i);
      if (isSpace(c)) {
        i++;
        continue;
      }
      if (c === 47) {
        const d = src.charCodeAt(i + 1);
        if (d === 47) {
          const end = src.indexOf('\n', i);
          i = end === -1 ? n : end;
          continue;
        }
        if (d === 42) {
          const end = src.indexOf('*/', i + 2);
          i = end === -1 ? n : end + 2;
          continue;
        }
        if (regexAllowed()) {
          let j = i + 1;
          let inClass = false;
          let ok = false;
          const limit = Math.min(n, i + 4000);
          while (j < limit) {
            const e = src.charCodeAt(j);
            if (e === 10) break;
            if (e === 92) {
              j += 2;
              continue;
            }
            if (e === 91) inClass = true;
            else if (e === 93) inClass = false;
            else if (e === 47 && !inClass) {
              ok = true;
              break;
            }
            j++;
          }
          if (ok) {
            j++;
            while (j < n && isIdPart(src.charCodeAt(j))) j++;
            out.push({ t: 're', v: '' });
            i = j;
            continue;
          }
        }
      }
      if (c === 34 || c === 39) {
        readString(c);
        continue;
      }
      if (c === 96) {
        readTemplate();
        continue;
      }
      if (isDigit(c) || (c === 46 && isDigit(src.charCodeAt(i + 1)))) {
        let j = i + 1;
        while (j < n) {
          const e = src.charCodeAt(j);
          if (isIdPart(e) || (e === 46 && isDigit(src.charCodeAt(j + 1)))) j++;
          else break;
        }
        out.push({ t: 'num', v: src.slice(i, j) });
        i = j;
        continue;
      }
      if (isIdStart(c)) {
        let j = i + 1;
        while (j < n && isIdPart(src.charCodeAt(j))) j++;
        out.push({ t: 'id', v: src.slice(i, j) });
        i = j;
        continue;
      }
      if (c === 60 && jsx && jsxAllowed() && looksLikeJsx()) {
        lexJsx();
        continue;
      }
      if (c === 123) {
        braces++;
        out.push({ t: 'p', v: '{' });
        i++;
        continue;
      }
      if (c === 125) {
        if (braces === 0 && stopAtBrace) {
          depth--;
          return;
        }
        braces--;
        out.push({ t: 'p', v: '}' });
        i++;
        continue;
      }
      let op = '';
      for (const candidate of OPERATORS) {
        if (src.startsWith(candidate, i)) {
          op = candidate;
          break;
        }
      }
      if (op === '') op = src[i]!;
      out.push({ t: 'p', v: op });
      i += op.length;
    }
    depth--;
  }

  try {
    lexJs(false);
  } catch (error) {
    if (!(error instanceof DepthExceeded)) throw error;
  }
  return out;
}

/** For every opening bracket token, the index of its partner (and vice versa); -1 otherwise. */
export function matchBrackets(t: Token[]): Int32Array {
  const m = new Int32Array(t.length).fill(-1);
  const stack: number[] = [];
  for (let k = 0; k < t.length; k++) {
    const tok = t[k]!;
    if (tok.t !== 'p') continue;
    const v = tok.v;
    if (v === '(' || v === '[' || v === '{') stack.push(k);
    else if (v === ')' || v === ']' || v === '}') {
      const want = v === ')' ? '(' : v === ']' ? '[' : '{';
      const top = stack[stack.length - 1];
      if (top !== undefined && t[top]!.v === want) {
        stack.pop();
        m[top] = k;
        m[k] = top;
      }
    }
  }
  return m;
}

export interface ImportRef {
  spec: string;
  kind: 'static' | 'dynamic' | 'require' | 'reexport' | 'css';
  typeOnly: boolean;
}
export interface Binding {
  spec: string;
  imported: string;
  typeOnly: boolean;
}
export interface ReExport {
  spec: string;
  names: Map<string, string> | '*';
}
export interface RequestFacts {
  /** Resolved request targets and the top-level function that issues them. */
  endpoints: { url: string; fn: string | null }[];
  /** Request calls whose target could not be resolved statically. */
  unresolved: { fn: string | null }[];
  /** Local functions that pass one of their parameters on as the request URL. */
  wrappers: Map<string, { index: number; prefix: string }>;
  /** Calls of plain functions with a URL-like literal argument (resolved against wrappers later). */
  urlCalls: { callee: string; index: number; url: string; fn: string | null }[];
}
export interface ModuleFacts {
  kind: 'script' | 'style';
  imports: ImportRef[];
  bindings: Map<string, Binding>;
  reexports: ReExport[];
  /** exported name -> local name, for exports declared in this module. */
  localExports: Map<string, string>;
  /** `const X = lazy(() => import('./x'))` style bindings. */
  lazy: Map<string, string>;
  /** Names declared at the top level of the module. */
  declared: Set<string>;
  componentName: string | null;
  classRefs: Set<string>;
  classPrefixes: Set<string>;
  tokensUsed: Set<string>;
  css: CssFacts | null;
  navTargets: string[];
  requests: RequestFacts;
}

export const emptyFacts = (kind: 'script' | 'style'): ModuleFacts => ({
  kind,
  imports: [],
  bindings: new Map(),
  reexports: [],
  localExports: new Map(),
  lazy: new Map(),
  declared: new Set(),
  componentName: null,
  classRefs: new Set(),
  classPrefixes: new Set(),
  tokensUsed: new Set(),
  css: null,
  navTargets: [],
  requests: { endpoints: [], unresolved: [], wrappers: new Map(), urlCalls: [] },
});

const PARAM = '\u0002';

/** Turn a raw target (with {@link HOLE}/param markers) into a normalised URL pattern, or null. */
export function normalizeUrl(raw: string): string | null {
  let u = raw.split(HOLE).join(PARAM).trim();
  let collapsed = '';
  for (let k = 0; k < u.length; k++) {
    if (u[k] === PARAM && collapsed.endsWith(PARAM)) continue;
    collapsed += u[k];
  }
  u = collapsed;
  if (u.startsWith(PARAM)) {
    // A leading unknown followed by a path is read as "<base URL>/path".
    if (u[1] !== '/') return null;
    u = u.slice(1);
  }
  const cut = Math.min(
    ...['?', '#'].map((c) => {
      const at = u.indexOf(c);
      return at === -1 ? u.length : at;
    }),
  );
  u = u.slice(0, cut).split(PARAM).join(':param');
  if (u.length > 1 && u.endsWith('/') && !u.endsWith('://')) u = u.slice(0, -1);
  if (u === '' || u === ':param') return null;
  return u;
}

/** Normalise an in-app navigation target; null when it is external, relative or empty. */
export function normalizeNavTarget(raw: string): string | null {
  const u = normalizeUrl(raw);
  if (u === null || !u.startsWith('/') || u.startsWith('//')) return null;
  return u;
}

const STYLE_HELPERS = new Set(['clsx', 'cn', 'cx', 'classNames', 'classnames', 'cva', 'twMerge', 'twJoin']);
const CLASS_ATTRS = new Set(['className', 'class', 'class:list', 'classList']);
const CLASS_WORD = /^-?[A-Za-z_][\w-]*$/;
const NAV_TAGS = new Set(['a', 'A', 'Link', 'NavLink', 'Navigate', 'RouterLink', 'NuxtLink', 'router-link', 'nuxt-link']);
const NAV_FUNCS = new Set(['navigate', 'redirect', 'goto', 'permanentRedirect', 'redirectDocument']);
const NAV_RECEIVERS = new Set(['router', 'history', 'navigation', '$router', 'Astro']);
const NAV_METHODS = new Set(['push', 'replace', 'navigate', 'prefetch', 'redirect']);
const REQUEST_FUNCS = new Set(['fetch', '$fetch', 'ofetch', 'useFetch', 'axios', 'ky', 'got', 'useSWR', 'useSWRImmutable', 'useSWRInfinite', 'useSWRMutation']);
const KEYED_FUNCS = new Set(['useSWR', 'useSWRImmutable', 'useSWRInfinite', 'useSWRMutation']);
const QUERY_FUNCS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useMutation', 'queryOptions', 'createQuery']);
const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'request']);
const HTTP_CLIENTS = new Set(['axios', 'ky', 'got', 'http', 'api', 'client', 'apiClient', 'httpClient', 'instance', '$http', '$axios', '$api']);
const SERVER_RECEIVERS = new Set(['app', 'router', 'server', 'route', 'routes', 'hono', 'fastify']);
const DECL = new Set(['const', 'let', 'var']);

function addClassWords(facts: ModuleFacts, tok: Token): void {
  const pieces = tok.v.split(HOLE);
  for (let p = 0; p < pieces.length; p++) {
    const piece = pieces[p]!;
    const words = piece.split(/\s+/).filter((w) => w !== '');
    if (words.length === 0) continue;
    let from = 0;
    let to = words.length;
    if (p > 0 && !/^\s/.test(piece)) from = 1; // continues an interpolation
    if (p < pieces.length - 1 && !/\s$/.test(piece)) {
      to -= 1;
      const prefix = words[words.length - 1]!;
      if (to >= from && CLASS_WORD.test(prefix)) facts.classPrefixes.add(prefix);
    }
    for (let w = from; w < to; w++) if (CLASS_WORD.test(words[w]!)) facts.classRefs.add(words[w]!);
  }
}

interface FnRange {
  name: string;
  start: number;
  end: number;
  params: string[];
}

/** Extract everything the analysis needs from one token stream. */
export function scanScript(t: Token[], facts: ModuleFacts): void {
  const m = matchBrackets(t);
  const len = t.length;
  const isP = (k: number, v: string): boolean => {
    const tok = t[k];
    return tok !== undefined && tok.t === 'p' && tok.v === v;
  };
  const isId = (k: number, v?: string): boolean => {
    const tok = t[k];
    return tok !== undefined && tok.t === 'id' && (v === undefined || tok.v === v);
  };
  const closeOf = (k: number): number => {
    const c = m[k];
    return c === undefined ? -1 : c;
  };

  /** Index of the first `v` token at nesting depth 0 in [a, b), or -1. */
  const findTop = (a: number, b: number, v: string): number => {
    for (let k = a; k < b; k++) {
      const tok = t[k]!;
      if (tok.t === 'p') {
        if (tok.v === v) return k;
        const c = closeOf(k);
        if (c > k) k = c;
      }
    }
    return -1;
  };
  const splitTop = (a: number, b: number, v: string): [number, number][] => {
    const out: [number, number][] = [];
    let start = a;
    for (;;) {
      const at = findTop(start, b, v);
      if (at === -1) break;
      out.push([start, at]);
      start = at + 1;
    }
    if (start < b || out.length > 0) out.push([start, b]);
    return out;
  };

  const paramNames = (open: number, close: number): string[] => {
    const names: string[] = [];
    let expect = true;
    let angle = 0;
    for (let k = open + 1; k < close; k++) {
      const tok = t[k]!;
      if (tok.t === 'p') {
        const c = closeOf(k);
        if (c > k) {
          if (expect) {
            names.push('');
            expect = false;
          }
          k = c;
          continue;
        }
        if (tok.v === '<') angle++;
        else if (tok.v === '>') angle--;
        else if (tok.v === '>>') angle -= 2;
        else if (tok.v === ',' && angle <= 0) expect = true;
      } else if (expect && tok.t === 'id') {
        if (tok.v === 'public' || tok.v === 'private' || tok.v === 'protected' || tok.v === 'readonly') continue;
        names.push(tok.v);
        expect = false;
      }
    }
    return names;
  };

  // ---- pass 1: top-level declarations, constants, function ranges -------------------------
  const consts = new Map<string, string>();
  const fns: FnRange[] = [];
  const TYPE_PREFIX = new Set([':', '|', '&', '<', ',', '(', '=>', '[', '=']);
  const STATEMENT = new Set(['export', 'const', 'let', 'var', 'class', 'import', 'interface', 'enum']);
  for (let k = 0; k < len;) {
    const tok = t[k]!;
    if (tok.t === 'p') {
      const c = closeOf(k);
      k = c > k ? c + 1 : k + 1;
      continue;
    }
    if (tok.t !== 'id') {
      k++;
      continue;
    }
    if (tok.v === 'function' || tok.v === 'class') {
      let nameAt = k + 1;
      if (isP(nameAt, '*')) nameAt++;
      if (!isId(nameAt)) {
        k++;
        continue;
      }
      const name = t[nameAt]!.v;
      facts.declared.add(name);
      if (tok.v === 'class') {
        k = nameAt + 1;
        continue;
      }
      let paren = nameAt + 1;
      while (paren < len && !isP(paren, '(') && !isP(paren, '{') && !isP(paren, ';')) paren++;
      const close = isP(paren, '(') ? closeOf(paren) : -1;
      if (close < 0) {
        k = nameAt + 1;
        continue;
      }
      let body = -1;
      for (let j = close + 1; j < len; j++) {
        const cur = t[j]!;
        if (cur.t !== 'p') continue;
        if (cur.v === ';') break;
        const c = closeOf(j);
        if (cur.v === '{') {
          const prev = t[j - 1]!;
          if (prev.t === 'p' && TYPE_PREFIX.has(prev.v) && c > j) {
            j = c;
            continue;
          }
          body = j;
          break;
        }
        if (c > j) j = c;
      }
      const end = body >= 0 && closeOf(body) > body ? closeOf(body) : close;
      fns.push({ name, start: k, end, params: paramNames(paren, close) });
      k = end + 1;
      continue;
    }
    if (DECL.has(tok.v) && isId(k + 1)) {
      const name = t[k + 1]!.v;
      facts.declared.add(name);
      let eq = k + 2;
      while (eq < len) {
        const cur = t[eq]!;
        if (cur.t === 'p') {
          if (cur.v === '=' || cur.v === ';') break;
          const c = closeOf(eq);
          if (c > eq) {
            eq = c + 1;
            continue;
          }
        }
        eq++;
      }
      if (!isP(eq, '=')) {
        k = eq + 1;
        continue;
      }
      const v = eq + 1;
      let end = v;
      while (end < len) {
        const cur = t[end]!;
        if (cur.t === 'p') {
          if (cur.v === ';') break;
          const c = closeOf(end);
          if (c > end) {
            end = c + 1;
            continue;
          }
        } else if (cur.t === 'id' && end > v + 1 && (STATEMENT.has(cur.v) || cur.v === 'function')) {
          const prev = t[end - 1]!;
          const continues = prev.t === 'p' && prev.v !== ')' && prev.v !== ']' && prev.v !== '}';
          if (!continues && !(prev.t === 'id' && (prev.v === 'async' || prev.v === 'new' || prev.v === 'await'))) break;
        }
        end++;
      }
      const first = t[v];
      if (first && end - v === 1 && (first.t === 'str' || (first.t === 'tpl' && (first.x?.length ?? 0) === 0))) consts.set(name, first.v);
      let p = v;
      if (isId(p, 'async')) p++;
      let params: string[] = [];
      if (isId(p, 'function')) {
        while (p < end && !isP(p, '(')) p++;
      }
      if (isP(p, '(') && closeOf(p) > p) params = paramNames(p, closeOf(p));
      else if (isId(p) && isP(p + 1, '=>')) params = [t[p]!.v];
      fns.push({ name, start: k, end: end - 1, params });
      k = end;
      continue;
    }
    k++;
  }
  let fnCursor = 0;
  const fnAt = (k: number): FnRange | null => {
    while (fnCursor < fns.length && fns[fnCursor]!.end < k) fnCursor++;
    const f = fns[fnCursor];
    return f !== undefined && f.start <= k ? f : null;
  };

  // ---- request target resolution ----------------------------------------------------------
  type Part = { k: 'lit'; v: string } | { k: 'param'; i: number } | { k: 'dyn' };
  interface Resolved {
    urls: string[];
    wrapper: { index: number; prefix: string } | null;
  }
  const NONE: Resolved = { urls: [], wrapper: null };

  const identPart = (name: string, params: string[]): Part => {
    const c = consts.get(name);
    if (c !== undefined) return { k: 'lit', v: c };
    const at = params.indexOf(name);
    return at >= 0 ? { k: 'param', i: at } : { k: 'dyn' };
  };
  const tokenParts = (tok: Token, params: string[]): Part[] => {
    if (tok.t === 'str') return [{ k: 'lit', v: tok.v }];
    if (tok.t === 'id') return [identPart(tok.v, params)];
    if (tok.t !== 'tpl') return [{ k: 'dyn' }];
    const out: Part[] = [];
    const chunks = tok.v.split(HOLE);
    chunks.forEach((chunk, at) => {
      if (chunk !== '') out.push({ k: 'lit', v: chunk });
      const expr = tok.x?.[at];
      if (expr !== undefined) out.push(/^[A-Za-z_$][\w$]*$/.test(expr) ? identPart(expr, params) : { k: 'dyn' });
    });
    return out;
  };
  const fromParts = (parts: Part[]): Resolved => {
    const lits = parts.filter((p) => p.k === 'lit');
    const paramParts = parts.filter((p) => p.k === 'param');
    const lastPart = parts[parts.length - 1];
    if (lits.length === 0) {
      return parts.length === 1 && lastPart?.k === 'param' ? { urls: [], wrapper: { index: lastPart.i, prefix: '' } } : NONE;
    }
    const prefix = lits.map((p) => (p.k === 'lit' ? p.v : '')).join('');
    if (lastPart?.k === 'param' && paramParts.length === 1 && lits.length === parts.length - 1 && !prefix.endsWith('/')) {
      return { urls: [], wrapper: { index: lastPart.i, prefix } };
    }
    const url = normalizeUrl(parts.map((p) => (p.k === 'lit' ? p.v : PARAM)).join(''));
    return url === null ? NONE : { urls: [url], wrapper: null };
  };
  const merge = (a: Resolved, b: Resolved): Resolved => ({ urls: [...a.urls, ...b.urls], wrapper: a.wrapper ?? b.wrapper });
  const resolveTarget = (a0: number, b0: number, params: string[], hops = 0): Resolved => {
    let a = a0;
    let b = b0;
    while (a < b && isP(a, '(') && closeOf(a) === b - 1) {
      a++;
      b--;
    }
    if (a >= b || hops > 6) return NONE;
    if (isId(a, 'await')) a++;
    if (isP(a, '[') && closeOf(a) === b - 1) {
      const comma = findTop(a + 1, b - 1, ',');
      return resolveTarget(a + 1, comma === -1 ? b - 1 : comma, params, hops + 1);
    }
    if (isId(a, 'new') && (isId(a + 1, 'URL') || isId(a + 1, 'Request')) && isP(a + 2, '(') && closeOf(a + 2) > a) {
      const close = closeOf(a + 2);
      const comma = findTop(a + 3, close, ',');
      return resolveTarget(a + 3, comma === -1 ? close : comma, params, hops + 1);
    }
    if (isP(a, '{') && closeOf(a) === b - 1) {
      for (const [s, e] of splitTop(a + 1, b - 1, ',')) {
        if (isId(s, 'url') && isP(s + 1, ':')) return resolveTarget(s + 2, e, params, hops + 1);
      }
      return NONE;
    }
    const q = findTop(a, b, '?');
    if (q >= 0) {
      const colon = findTop(q + 1, b, ':');
      if (colon >= 0) return merge(resolveTarget(q + 1, colon, params, hops + 1), resolveTarget(colon + 1, b, params, hops + 1));
    }
    for (const op of ['??', '||']) {
      const at = findTop(a, b, op);
      if (at >= 0) return merge(resolveTarget(a, at, params, hops + 1), resolveTarget(at + 1, b, params, hops + 1));
    }
    const parts: Part[] = [];
    for (const [s, e] of splitTop(a, b, '+')) {
      if (e - s === 1) parts.push(...tokenParts(t[s]!, params));
      else parts.push({ k: 'dyn' });
    }
    if (parts.length === 0 && b - a === 1) parts.push(...tokenParts(t[a]!, params));
    return fromParts(parts);
  };

  /** Index of the `(` that starts the call whose callee ends at token k, allowing `<T>` type arguments. */
  const callParen = (k: number): number => {
    if (isP(k + 1, '(')) return k + 1;
    if (isP(k + 1, '<')) {
      for (let j = k + 2; j < Math.min(len, k + 16); j++) {
        if ((isP(j, '>') || isP(j, '>>')) && isP(j + 1, '(')) return j + 1;
      }
    }
    return -1;
  };
  const firstArg = (open: number): [number, number] => {
    const close = closeOf(open);
    const comma = findTop(open + 1, close, ',');
    return [open + 1, comma === -1 ? close : comma];
  };

  const requests = facts.requests;
  const recordRequest = (open: number, k: number, countUnresolved: boolean, urlOnly: boolean): void => {
    const close = closeOf(open);
    if (close <= open + 1) return;
    const fn = fnAt(k);
    const [a, b] = firstArg(open);
    const res = resolveTarget(a, b, fn?.params ?? []);
    const urls = urlOnly ? res.urls.filter((u) => u.startsWith('/') || /^https?:/.test(u)) : res.urls;
    for (const url of urls) requests.endpoints.push({ url, fn: fn?.name ?? null });
    if (res.wrapper && fn) requests.wrappers.set(fn.name, res.wrapper);
    else if (res.urls.length === 0 && countUnresolved) requests.unresolved.push({ fn: fn?.name ?? null });
  };

  const addNav = (tok: Token | undefined): void => {
    if (!tok || (tok.t !== 'str' && tok.t !== 'tpl')) return;
    const target = normalizeNavTarget(tok.v);
    if (target !== null) facts.navTargets.push(target);
  };
  const addVars = (text: string): void => {
    if (text.includes('var(')) for (const name of cssVarNames(text)) facts.tokensUsed.add(name);
  };
  const collectClasses = (a: number, b: number): void => {
    for (let k = a; k < b; k++) {
      const tok = t[k]!;
      if (tok.t === 'str' || tok.t === 'tpl') addClassWords(facts, tok);
    }
  };

  /** Parse `{ a, b as c, type T }` between the braces at [open, close]. */
  const namedList = (open: number, close: number): { local: string; other: string; typeOnly: boolean }[] => {
    const out: { local: string; other: string; typeOnly: boolean }[] = [];
    for (const [s, e] of splitTop(open + 1, close, ',')) {
      const ids: string[] = [];
      for (let k = s; k < e; k++) {
        const tok = t[k]!;
        if (tok.t === 'id' || tok.t === 'str') ids.push(tok.v);
      }
      let typeOnly = false;
      if (ids.length > 1 && ids[0] === 'type' && ids[1] !== 'as') {
        typeOnly = true;
        ids.shift();
      }
      if (ids.length === 1) out.push({ local: ids[0]!, other: ids[0]!, typeOnly });
      else if (ids.length === 3 && ids[1] === 'as') out.push({ local: ids[0]!, other: ids[2]!, typeOnly });
    }
    return out;
  };

  let defaultName: string | null = null;
  const exportedNames: string[] = [];

  // ---- pass 2: everything else ------------------------------------------------------------
  for (let k = 0; k < len; k++) {
    const tok = t[k]!;
    if (tok.t === 'str' || tok.t === 'tpl' || tok.t === 'jsxText') {
      addVars(tok.v);
      continue;
    }

    if (tok.t === 'jsxOpen') {
      const nav = NAV_TAGS.has(tok.v);
      for (let j = k + 1; j < len; j++) {
        const cur = t[j]!;
        if (cur.t === 'jsxEnd') break;
        if (cur.t === 'jsxAttr' && isP(j + 1, '=')) {
          const val = t[j + 2];
          const isClass = CLASS_ATTRS.has(cur.v);
          const isNav = nav && (cur.v === 'href' || cur.v === 'to');
          if (val && val.t === 'str') {
            if (isClass) addClassWords(facts, val);
            if (isNav) addNav(val);
            j += 2;
          } else if (val && val.t === 'p' && val.v === '{' && closeOf(j + 2) > j) {
            const close = closeOf(j + 2);
            if (isClass) collectClasses(j + 3, close);
            if (isNav && close === j + 4) addNav(t[j + 3]);
            // Nested elements inside the attribute are visited by the outer loop.
            j = close;
          }
        } else if (cur.t === 'p') {
          const c = closeOf(j);
          if (c > j) j = c;
        }
      }
      continue;
    }

    if (tok.t !== 'id') continue;
    const prev = t[k - 1];
    const prevDot = prev !== undefined && prev.t === 'p' && (prev.v === '.' || prev.v === '?.');
    const name = tok.v;

    if (name === 'import' && !prevDot) {
      const next = t[k + 1];
      if (!next) continue;
      if (next.t === 'str') {
        facts.imports.push({ spec: next.v, kind: 'static', typeOnly: false });
        continue;
      }
      if (next.t === 'p' && next.v === '(') {
        const arg = t[k + 2];
        if (arg && (arg.t === 'str' || (arg.t === 'tpl' && (arg.x?.length ?? 0) === 0))) {
          facts.imports.push({ spec: arg.v, kind: 'dynamic', typeOnly: false });
        }
        continue;
      }
      if (next.t === 'p' && next.v === '.') continue;
      let from = -1;
      for (let j = k + 1; j < Math.min(len, k + 2000); j++) {
        const cur = t[j]!;
        if (cur.t === 'id' && cur.v === 'from' && t[j + 1]?.t === 'str') {
          from = j;
          break;
        }
        if ((cur.t === 'p' && (cur.v === ';' || cur.v === '(')) || (cur.t === 'id' && cur.v === 'import')) break;
      }
      if (from === -1) continue;
      const spec = t[from + 1]!.v;
      let c = k + 1;
      let typeOnly = false;
      if (isId(c, 'type') && c + 1 < from && !isP(c + 1, ',')) {
        typeOnly = true;
        c++;
      }
      facts.imports.push({ spec, kind: 'static', typeOnly });
      if (isId(c) && c < from) {
        facts.bindings.set(t[c]!.v, { spec, imported: 'default', typeOnly });
        c++;
        if (isP(c, ',')) c++;
      }
      if (isP(c, '*') && isId(c + 1, 'as') && isId(c + 2)) facts.bindings.set(t[c + 2]!.v, { spec, imported: '*', typeOnly });
      else if (isP(c, '{') && closeOf(c) > c) {
        for (const item of namedList(c, closeOf(c))) {
          facts.bindings.set(item.other, { spec, imported: item.local, typeOnly: typeOnly || item.typeOnly });
        }
      }
      k = from + 1;
      continue;
    }

    if (name === 'export' && !prevDot) {
      let c = k + 1;
      let typeOnly = false;
      if (isId(c, 'type') && (isP(c + 1, '{') || isP(c + 1, '*'))) {
        typeOnly = true;
        c++;
      }
      if (isP(c, '*')) {
        let j = c + 1;
        let alias: string | null = null;
        if (isId(j, 'as') && t[j + 1] !== undefined) {
          alias = t[j + 1]!.v;
          j += 2;
        }
        if (isId(j, 'from') && t[j + 1]?.t === 'str') {
          const spec = t[j + 1]!.v;
          facts.imports.push({ spec, kind: 'reexport', typeOnly });
          facts.reexports.push({ spec, names: alias === null ? '*' : new Map([[alias, '*']]) });
          k = j + 1;
        }
        continue;
      }
      if (isP(c, '{') && closeOf(c) > c) {
        const close = closeOf(c);
        const list = namedList(c, close);
        if (isId(close + 1, 'from') && t[close + 2]?.t === 'str') {
          const spec = t[close + 2]!.v;
          facts.imports.push({ spec, kind: 'reexport', typeOnly: typeOnly || (list.length > 0 && list.every((item) => item.typeOnly)) });
          facts.reexports.push({ spec, names: new Map(list.map((item) => [item.other, item.local])) });
          k = close + 2;
        } else {
          for (const item of list) facts.localExports.set(item.other, item.local);
          k = close;
        }
        continue;
      }
      if (isId(c, 'default')) {
        let j = c + 1;
        if (isId(j, 'async')) j++;
        if (isId(j, 'function') || isId(j, 'class')) {
          let nameAt = j + 1;
          if (isP(nameAt, '*')) nameAt++;
          if (isId(nameAt)) defaultName = t[nameAt]!.v;
          facts.localExports.set('default', defaultName ?? 'default');
        } else if (isId(j) && !isP(j + 1, '(') && !isP(j + 1, '.')) {
          facts.localExports.set('default', t[j]!.v);
          if (defaultName === null && /^[A-Z]/.test(t[j]!.v)) defaultName = t[j]!.v;
        } else facts.localExports.set('default', 'default');
        continue;
      }
      if (isId(c, 'declare')) c++;
      if (isId(c, 'abstract')) c++;
      if (isId(c, 'async')) c++;
      if (isId(c, 'function') || isId(c, 'class') || isId(c, 'enum') || (isId(c) && DECL.has(t[c]!.v))) {
        const fnLike = isId(c, 'function') || isId(c, 'class') || DECL.has(t[c]!.v);
        let nameAt = c + 1;
        if (isP(nameAt, '*')) nameAt++;
        if (isId(nameAt)) {
          facts.localExports.set(t[nameAt]!.v, t[nameAt]!.v);
          if (fnLike) exportedNames.push(t[nameAt]!.v);
        }
      }
      continue;
    }

    if (name === 'require' && !prevDot && isP(k + 1, '(') && t[k + 2]?.t === 'str' && isP(k + 3, ')')) {
      facts.imports.push({ spec: t[k + 2]!.v, kind: 'require', typeOnly: false });
      continue;
    }

    if (DECL.has(name) && isId(k + 1) && isP(k + 2, '=')) {
      for (let j = k + 3; j < Math.min(len, k + 60); j++) {
        if (isP(j, ';')) break;
        if (isId(j, 'import') && isP(j + 1, '(') && t[j + 2]?.t === 'str') {
          facts.lazy.set(t[k + 1]!.v, t[j + 2]!.v);
          break;
        }
      }
    }

    // class names: `className = …`, `classes: …`, clsx(…)
    if (!prevDot && STYLE_HELPERS.has(name) && isP(k + 1, '(') && closeOf(k + 1) > k) collectClasses(k + 2, closeOf(k + 1));
    else if (/class/i.test(name) && (isP(k + 1, '=') || isP(k + 1, ':'))) {
      const stopAtComma = isP(k + 1, ':');
      let d = 0;
      for (let j = k + 2; j < Math.min(len, k + 200); j++) {
        const cur = t[j]!;
        if (cur.t === 'p') {
          if (cur.v === '(' || cur.v === '[' || cur.v === '{') d++;
          else if (cur.v === ')' || cur.v === ']' || cur.v === '}') {
            if (--d < 0) break;
          } else if (d === 0 && (cur.v === ';' || (stopAtComma && cur.v === ','))) break;
        } else if (cur.t === 'str' || cur.t === 'tpl') addClassWords(facts, cur);
        else if (cur.t === 'jsxOpen' || (cur.t === 'id' && d === 0 && (DECL.has(cur.v) || cur.v === 'return' || cur.v === 'function'))) break;
      }
    }

    // navigation
    if ((name === 'to' || name === 'href') && isP(k + 1, ':') && (prev === undefined || (prev.t === 'p' && (prev.v === '{' || prev.v === ',')))) {
      addNav(t[k + 2]);
    }
    if (isP(k + 1, '(') && closeOf(k + 1) > k) {
      const [a, b] = firstArg(k + 1);
      if (b - a === 1) {
        if (!prevDot && NAV_FUNCS.has(name)) addNav(t[a]);
        else if (prevDot && NAV_FUNCS.has(name) && name !== 'redirect') addNav(t[a]);
        else if (prevDot && NAV_METHODS.has(name) && isId(k - 2) && NAV_RECEIVERS.has(t[k - 2]!.v)) addNav(t[a]);
      }
    }

    // requests
    const open = callParen(k);
    if (open === -1 || closeOf(open) < open) continue;
    const close = closeOf(open);
    const isDefinition = isP(close + 1, '{') || (prev !== undefined && prev.t === 'id' && (prev.v === 'function' || prev.v === 'async'));
    if (!prevDot && REQUEST_FUNCS.has(name)) {
      if (!isDefinition) recordRequest(open, k, true, KEYED_FUNCS.has(name));
    } else if (prevDot && name === 'fetch' && isId(k - 2) && ['window', 'globalThis', 'self'].includes(t[k - 2]!.v)) {
      recordRequest(open, k, true, false);
    } else if (prevDot && HTTP_METHODS.has(name) && isId(k - 2)) {
      const receiver = t[k - 2]!.v;
      if (HTTP_CLIENTS.has(receiver)) recordRequest(open, k, true, false);
      else if (!SERVER_RECEIVERS.has(receiver) && !isDefinition) {
        const [a, b] = firstArg(open);
        const first = t[a];
        if (b - a === 1 && first && (first.t === 'str' || first.t === 'tpl')) {
          const url = normalizeUrl(first.v);
          if (url !== null && (url === '/api' || url.startsWith('/api/') || /^https?:\/\//.test(url))) requests.endpoints.push({ url, fn: fnAt(k)?.name ?? null });
        }
      }
    } else if ((prevDot && name === 'sendBeacon') || (name === 'EventSource' && isId(k - 1, 'new'))) {
      recordRequest(open, k, false, false);
    } else if (!prevDot && QUERY_FUNCS.has(name)) {
      let inner = false;
      for (let j = open + 1; j < close; j++) {
        const cur = t[j]!;
        if (cur.t === 'id' && (REQUEST_FUNCS.has(cur.v) || HTTP_CLIENTS.has(cur.v))) {
          inner = true;
          break;
        }
      }
      if (!inner) {
        for (let j = open + 1; j < close; j++) {
          const cur = t[j]!;
          if (cur.t !== 'str' && cur.t !== 'tpl') continue;
          const url = normalizeUrl(cur.v);
          if (url !== null && url.length > 1 && (url.startsWith('/') || /^https?:\/\//.test(url))) requests.endpoints.push({ url, fn: fnAt(k)?.name ?? null });
        }
      }
    } else if (!prevDot && !isDefinition) {
      const args = splitTop(open + 1, close, ',');
      for (let index = 0; index < Math.min(args.length, 2); index++) {
        const [a, b] = args[index]!;
        const arg = t[a];
        if (b - a !== 1 || !arg || (arg.t !== 'str' && arg.t !== 'tpl')) continue;
        const url = normalizeUrl(arg.v);
        if (url !== null && (url.startsWith('/') || /^https?:\/\//.test(url))) requests.urlCalls.push({ callee: name, index, url, fn: fnAt(k)?.name ?? null });
      }
    }
  }

  // Best effort: a default-exported function/class, else the first capitalised export.
  facts.componentName = defaultName ?? exportedNames.find((n) => /^[A-Z]/.test(n)) ?? null;
}

/** Split a single-file component into its script, style and markup parts. */
export function splitComponentFile(src: string, astro: boolean): { script: string; style: string; markup: string } {
  let script = '';
  let style = '';
  let markup = '';
  let rest = src;
  if (astro) {
    const lead = src.length - src.trimStart().length;
    if (src.startsWith('---', lead)) {
      const end = src.indexOf('\n---', lead + 3);
      if (end !== -1) {
        script += src.slice(lead + 3, end) + '\n;\n';
        rest = src.slice(end + 4);
      }
    }
  }
  const lower = rest.toLowerCase();
  let pos = 0;
  for (;;) {
    const s = lower.indexOf('<script', pos);
    const c = lower.indexOf('<style', pos);
    const at = s === -1 ? c : c === -1 ? s : Math.min(s, c);
    if (at === -1) break;
    const isScript = at === s;
    const tagEnd = rest.indexOf('>', at);
    if (tagEnd === -1) break;
    markup += rest.slice(pos, at);
    const closeAt = lower.indexOf(isScript ? '</script' : '</style', tagEnd);
    const bodyEnd = closeAt === -1 ? rest.length : closeAt;
    const body = rest.slice(tagEnd + 1, bodyEnd);
    if (isScript) script += body + '\n;\n';
    else style += body + '\n';
    const after = rest.indexOf('>', bodyEnd);
    pos = after === -1 ? rest.length : after + 1;
  }
  markup += rest.slice(pos);
  return { script, style, markup };
}

/** Pull class names, link targets and custom-property uses out of template markup. */
function scanMarkup(markup: string, facts: ModuleFacts): void {
  for (const name of cssVarNames(markup)) facts.tokensUsed.add(name);
  const attrValues = (attr: string): string[] => {
    const out: string[] = [];
    let pos = 0;
    for (;;) {
      const at = markup.indexOf(attr + '=', pos);
      if (at === -1) break;
      pos = at + attr.length + 1;
      const before = at === 0 ? ' ' : markup[at - 1]!;
      if (!/[\s:"']/.test(before)) continue;
      const quote = markup[pos];
      if (quote !== '"' && quote !== "'") continue;
      const end = markup.indexOf(quote, pos + 1);
      if (end === -1) break;
      out.push(markup.slice(pos + 1, end));
      pos = end + 1;
    }
    return out;
  };
  for (const value of attrValues('class')) addClassWords(facts, { t: 'str', v: value });
  for (const attr of ['href', 'to']) {
    for (let value of attrValues(attr)) {
      value = value.trim();
      const q = value[0];
      if ((q === "'" || q === '`' || q === '"') && value.endsWith(q)) value = value.slice(1, -1);
      const target = normalizeNavTarget(value.replace(/\$?\{[^}]*\}/g, HOLE));
      if (target !== null) facts.navTargets.push(target);
    }
  }
}

const STYLE_EXT = new Set(['css', 'scss']);
const JSX_EXT = new Set(['tsx', 'jsx', 'js']);

export const extensionOf = (path: string): string => {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  return dot > slash + 0 ? path.slice(dot + 1).toLowerCase() : '';
};

/** Token stream of the script part of a file (empty for stylesheets). */
export function tokensOf(path: string, content: string): Token[] {
  const ext = extensionOf(path);
  if (STYLE_EXT.has(ext)) return [];
  if (ext === 'vue' || ext === 'svelte' || ext === 'astro') return tokenize(splitComponentFile(content, ext === 'astro').script, false);
  return tokenize(content, JSX_EXT.has(ext));
}

/** Scan one file of any supported kind. */
export function scanModule(path: string, content: string): ModuleFacts {
  const ext = extensionOf(path);
  if (STYLE_EXT.has(ext)) {
    const facts = emptyFacts('style');
    facts.css = scanCss(content, ext === 'scss');
    for (const spec of facts.css.imports) facts.imports.push({ spec, kind: 'css', typeOnly: false });
    for (const use of facts.css.uses) facts.tokensUsed.add(use.token);
    return facts;
  }
  const facts = emptyFacts('script');
  if (ext === 'vue' || ext === 'svelte' || ext === 'astro') {
    const parts = splitComponentFile(content, ext === 'astro');
    scanScript(tokenize(parts.script, false), facts);
    scanMarkup(parts.markup, facts);
    if (parts.style.trim() !== '') {
      const css = scanCss(parts.style, true);
      for (const spec of css.imports) facts.imports.push({ spec, kind: 'css', typeOnly: false });
      for (const use of css.uses) facts.tokensUsed.add(use.token);
    }
    if (facts.componentName === null) {
      const base = path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.'));
      facts.componentName = /^[A-Za-z]/.test(base) ? base : null;
    }
    return facts;
  }
  scanScript(tokenize(content, JSX_EXT.has(ext)), facts);
  return facts;
}
