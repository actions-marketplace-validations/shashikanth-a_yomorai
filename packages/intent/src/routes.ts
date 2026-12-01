/**
 * Route discovery (INTENT-005): configured routes, file-system conventions of
 * the supported frameworks, React Router route tables and sitemap paths.
 */
import type { RouteConfig, RoutesConfig } from '@yomorai/schemas';
import { matchesAnyGlob } from '@yomorai/security';
import type { Token } from './scan.ts';
import { matchBrackets } from './scan.ts';
import type { GraphOptions, ImportGraph } from './source-graph.ts';
import { buildImportGraph, dirname, isAppModule, normalizePath } from './source-graph.ts';

export type RoutesConfigValue = ReturnType<typeof RoutesConfig.parse>;
export type RouteFramework = 'next' | 'react-router' | 'astro' | 'sveltekit' | 'none';

export interface DiscoveredRoute {
  /** URL pattern: `/products/:id`, `/docs/*`. */
  path: string;
  /** Module that renders the route; null when only the URL is known. */
  file: string | null;
  source: 'configured' | 'filesystem' | 'sitemap';
  dynamic: boolean;
  name?: string;
  /** The configured definition (auth profile, viewports, …) for configured routes. */
  config?: RouteConfig;
  /** Module holding the route table that declares this route (React Router). */
  definedIn?: string;
  /** Other modules rendered for this route: layouts, wrappers, the application shell. */
  via?: string[];
}

export interface DiscoverOptions extends GraphOptions {
  /** Reuse an already built graph of the same `files`. */
  graph?: ImportGraph;
  /** Paths from {@link routesFromSitemap}; used when `discover` includes `sitemap`. */
  sitemapPaths?: string[];
}

/** Leading slash, no empty segments, no trailing slash. */
export function normalizeRoutePath(path: string): string {
  return (
    '/' +
    path
      .split('/')
      .filter((s) => s !== '')
      .join('/')
  );
}

export const isDynamicRoute = (path: string): boolean => path.includes(':') || path.includes('*');

/** Identity of a route irrespective of parameter names: `/a/:id` equals `/a/:slug`. */
const routeKey = (path: string): string =>
  normalizeRoutePath(path)
    .split('/')
    .map((s) => (s.startsWith(':') ? ':' : s))
    .join('/');

/**
 * Score of `target` (a concrete or parametrised path) against a route pattern;
 * -1 when it does not match. Higher is more specific.
 */
export function matchRoutePath(pattern: string, target: string): number {
  const p = normalizeRoutePath(pattern)
    .split('/')
    .filter((s) => s !== '');
  const t = normalizeRoutePath(target)
    .split('/')
    .filter((s) => s !== '');
  const walk = (pi: number, ti: number): number => {
    if (pi === p.length) return ti === t.length ? 1 : -1;
    const seg = p[pi]!;
    if (seg === '*') return 1;
    const optional = seg.startsWith(':') && seg.endsWith('?');
    const got = t[ti];
    let best = -1;
    if (got !== undefined && (seg.startsWith(':') || seg === got)) {
      const rest = walk(pi + 1, ti + 1);
      if (rest >= 0) best = rest + (seg.startsWith(':') ? 2 : 4);
    }
    if (optional) best = Math.max(best, walk(pi + 1, ti));
    return best;
  };
  return walk(0, 0);
}

/** The discovered route that best matches a path, or undefined. */
export function bestRouteFor(routes: DiscoveredRoute[], target: string): DiscoveredRoute | undefined {
  let best: DiscoveredRoute | undefined;
  let bestScore = -1;
  for (const route of routes) {
    const score = matchRoutePath(route.path, target);
    if (score > bestScore) {
      best = route;
      bestScore = score;
    }
  }
  return best;
}

/** Paths of sitemap `<loc>` entries whose origin is allowlisted; everything else is dropped. */
export function routesFromSitemap(xml: string, allowedOrigins: string[]): string[] {
  const allowed = new Set<string>();
  for (const origin of allowedOrigins) {
    try {
      allowed.add(new URL(origin).origin);
    } catch {
      /* not an origin */
    }
  }
  const out = new Set<string>();
  const lower = xml.toLowerCase();
  let pos = 0;
  for (;;) {
    const open = lower.indexOf('<loc', pos);
    if (open === -1) break;
    const start = lower.indexOf('>', open);
    const end = start === -1 ? -1 : lower.indexOf('</loc', start);
    if (start === -1 || end === -1) break;
    pos = end + 5;
    let text = xml.slice(start + 1, end).trim();
    if (text.startsWith('<![CDATA[') && text.endsWith(']]>')) text = text.slice(9, -3).trim();
    text = text.replace(/&amp;/g, '&');
    try {
      const url = new URL(text);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && allowed.has(url.origin)) out.add(normalizeRoutePath(url.pathname));
    } catch {
      /* not a URL */
    }
  }
  return [...out];
}

// ---- file-system conventions --------------------------------------------------------------

const PAGE_SCRIPT = /\.(tsx|ts|jsx|js)$/;

function bracketSegment(seg: string): string {
  if (seg.startsWith('[[...') && seg.endsWith(']]')) return '*';
  if (seg.startsWith('[...') && seg.endsWith(']')) return '*';
  if (seg.startsWith('[[') && seg.endsWith(']]')) return ':' + seg.slice(2, -2).split('=')[0] + '?';
  if (seg.startsWith('[') && seg.endsWith(']')) return ':' + seg.slice(1, -1).split('=')[0];
  return seg;
}

const toPath = (segs: string[]): string => {
  const out: string[] = [];
  for (const seg of segs) {
    out.push(seg);
    if (seg === '*') break;
  }
  return '/' + out.join('/');
};

interface Draft {
  path: string;
  file: string;
  definedIn?: string;
  via: string[];
}

function nextRoutes(paths: string[], prefix: string): Draft[] {
  const drafts: Draft[] = [];
  const slots: Draft[] = [];
  const all = new Set(paths);
  for (const root of [prefix + 'app/', prefix + 'src/app/']) {
    const specials = new Map<string, string[]>();
    for (const file of paths) {
      if (!file.startsWith(root)) continue;
      const base = file.slice(file.lastIndexOf('/') + 1);
      if (/^(layout|template|loading|error|not-found)\.(tsx|ts|jsx|js)$/.test(base)) {
        const dir = dirname(file);
        specials.set(dir, [...(specials.get(dir) ?? []), file]);
      }
    }
    for (const file of paths) {
      if (!file.startsWith(root)) continue;
      const rel = file.slice(root.length).split('/');
      const base = rel.pop()!;
      if (!/^page\.(tsx|ts|jsx|js|mdx|md)$/.test(base)) continue;
      const segs: string[] = [];
      let skip = false;
      for (const seg of rel) {
        if (/^\(\.{1,3}\)/.test(seg) || seg.startsWith('_')) {
          skip = true;
          break;
        } // intercepting / private
        if ((seg.startsWith('(') && seg.endsWith(')')) || seg.startsWith('@')) continue; // group / parallel slot
        segs.push(bracketSegment(seg));
      }
      if (skip) continue;
      const via: string[] = [];
      let dir = root.slice(0, -1);
      via.push(...(specials.get(dir) ?? []));
      for (const seg of rel) {
        dir += '/' + seg;
        via.push(...(specials.get(dir) ?? []));
      }
      // A parallel slot shares the URL of the page beside it, which stays the route's module.
      (rel.some((seg) => seg.startsWith('@')) ? slots : drafts).push({ path: toPath(segs), file, via });
    }
  }
  drafts.push(...slots);
  for (const root of [prefix + 'pages/', prefix + 'src/pages/']) {
    const shell = ['_app', '_document'].flatMap((n) => ['tsx', 'ts', 'jsx', 'js'].map((e) => `${root}${n}.${e}`)).filter((f) => all.has(f));
    for (const file of paths) {
      if (!file.startsWith(root) || !PAGE_SCRIPT.test(file)) continue;
      const rel = file.slice(root.length).replace(PAGE_SCRIPT, '').split('/');
      if (rel[0] === 'api' || rel.some((s) => s.startsWith('_'))) continue;
      if (rel[rel.length - 1] === 'index') rel.pop();
      drafts.push({ path: toPath(rel.map(bracketSegment)), file, via: shell });
    }
  }
  return drafts;
}

function astroRoutes(paths: string[], prefix: string): Draft[] {
  const root = prefix + 'src/pages/';
  const drafts: Draft[] = [];
  for (const file of paths) {
    if (!file.startsWith(root) || !/\.(astro|md|mdx|html)$/.test(file)) continue;
    const rel = file
      .slice(root.length)
      .replace(/\.(astro|md|mdx|html)$/, '')
      .split('/');
    if (rel.some((s) => s.startsWith('_'))) continue;
    if (rel[rel.length - 1] === 'index') rel.pop();
    drafts.push({ path: toPath(rel.map(bracketSegment)), file, via: [] });
  }
  return drafts;
}

function svelteKitRoutes(paths: string[], prefix: string): Draft[] {
  const root = prefix + 'src/routes/';
  const drafts: Draft[] = [];
  const byDir = new Map<string, string[]>();
  for (const file of paths) {
    if (!file.startsWith(root)) continue;
    const base = file.slice(file.lastIndexOf('/') + 1);
    if (/^\+(layout|page)(\.server)?(@[^.]*)?\.(svelte|ts|js)$/.test(base) || /^\+error\.svelte$/.test(base)) {
      const dir = dirname(file);
      byDir.set(dir, [...(byDir.get(dir) ?? []), file]);
    }
  }
  for (const file of paths) {
    if (!file.startsWith(root)) continue;
    const rel = file.slice(root.length).split('/');
    const base = rel.pop()!;
    if (!/^\+page(@[^.]*)?\.svelte$/.test(base)) continue;
    const segs: string[] = [];
    for (const seg of rel) {
      if (seg.startsWith('(') && seg.endsWith(')')) continue;
      segs.push(bracketSegment(seg));
    }
    const via: string[] = [];
    let dir = root.slice(0, -1);
    const collect = (d: string, own: boolean): void => {
      for (const f of byDir.get(d) ?? []) {
        const b = f.slice(f.lastIndexOf('/') + 1);
        if (f !== file && (b.startsWith('+layout') || (own && !b.startsWith('+error')))) via.push(f);
      }
    };
    collect(dir, rel.length === 0);
    rel.forEach((seg, at) => {
      dir += '/' + seg;
      collect(dir, at === rel.length - 1);
    });
    drafts.push({ path: toPath(segs), file, via });
  }
  return drafts;
}

// ---- React Router -------------------------------------------------------------------------

const COMPONENT_KEYS = ['element', 'Component', 'component', 'lazy'];
const RELATED_KEYS = ['errorElement', 'ErrorBoundary', 'HydrateFallback', 'hydrateFallbackElement', 'loader', 'action'];

function joinRoute(parent: string, child: string | undefined): string {
  if (child === undefined || child === '') return normalizeRoutePath(parent);
  if (child.startsWith('/')) return normalizeRoutePath(child);
  return normalizeRoutePath(parent + '/' + child);
}

interface Parsed {
  tokens: Token[];
  match: Int32Array;
}
interface ParentContext {
  path: string;
  via: string[];
}

function reactRouterRoutes(graph: ImportGraph, candidates: string[]): Draft[] {
  const drafts: Draft[] = [];
  const cache = new Map<string, Parsed>();
  const parsed = (file: string): Parsed => {
    let p = cache.get(file);
    if (!p) {
      const tokens = graph.tokens(file);
      p = { tokens, match: matchBrackets(tokens) };
      cache.set(file, p);
    }
    return p;
  };
  const isP = (t: Token[], k: number, v: string): boolean => t[k] !== undefined && t[k]!.t === 'p' && t[k]!.v === v;

  /** Direct properties of the object literal opening at `open`: key -> [start, end) of the value. */
  const propsOf = (p: Parsed, open: number): Map<string, [number, number]> => {
    const props = new Map<string, [number, number]>();
    const close = p.match[open]!;
    let k = open + 1;
    while (k < close) {
      const tok = p.tokens[k]!;
      let end = k;
      while (end < close) {
        const cur = p.tokens[end]!;
        if (cur.t === 'p') {
          if (cur.v === ',') break;
          const c = p.match[end]!;
          if (c > end) {
            end = c + 1;
            continue;
          }
        }
        end++;
      }
      if ((tok.t === 'id' || tok.t === 'str') && isP(p.tokens, k + 1, ':')) props.set(tok.v, [k + 2, end]);
      else if (tok.t === 'id' && end === k + 1) props.set(tok.v, [k, end]);
      k = end + 1;
    }
    return props;
  };

  const looksLikeRoute = (props: Map<string, [number, number]>, p: Parsed): boolean => {
    const hasComponent = COMPONENT_KEYS.some((key) => props.has(key));
    const pathRange = props.get('path');
    const literalPath = pathRange !== undefined && pathRange[1] - pathRange[0] === 1 && p.tokens[pathRange[0]]!.t === 'str';
    const index = props.has('index');
    if (props.has('children') && (hasComponent || literalPath)) return true;
    return (literalPath || index) && (hasComponent || RELATED_KEYS.some((key) => props.has(key)));
  };

  /** Files referred to by identifiers and JSX tags inside a value. */
  const refsIn = (file: string, p: Parsed, range: [number, number] | undefined): string[] => {
    if (!range) return [];
    const out: string[] = [];
    for (let k = range[0]; k < range[1]; k++) {
      const tok = p.tokens[k]!;
      if (tok.t === 'id' && tok.v === 'import' && isP(p.tokens, k + 1, '(') && p.tokens[k + 2]?.t === 'str') {
        const target = graph.resolve(file, p.tokens[k + 2]!.v);
        if (target !== null) out.push(target);
        continue;
      }
      if (tok.t !== 'jsxOpen' && tok.t !== 'id') continue;
      if (tok.t === 'id' && isP(p.tokens, k - 1, '.')) continue;
      const name = tok.v.split('.')[0]!;
      if (!/^[A-Za-z_$]/.test(name) || (tok.t === 'jsxOpen' && /^[a-z]/.test(name))) continue;
      const target = graph.resolveBinding(file, name);
      if (target !== null) out.push(target);
    }
    return out;
  };

  /** Token index of the `[` of `const name = [ … ]` in a file, following an import if needed. */
  const findArray = (file: string, name: string): { file: string; open: number } | null => {
    const local = (f: string, n: string): number => {
      const p = parsed(f);
      for (let k = 0; k < p.tokens.length; k++) {
        const tok = p.tokens[k]!;
        if (tok.t !== 'id' || tok.v !== n) continue;
        const prev = p.tokens[k - 1];
        if (!prev || prev.t !== 'id' || !['const', 'let', 'var'].includes(prev.v)) continue;
        for (let j = k + 1; j < Math.min(p.tokens.length, k + 40); j++) {
          if (isP(p.tokens, j, '=')) {
            let open = j + 1;
            // createBrowserRouter([...]) / [...] satisfies …
            while (open < j + 4 && !isP(p.tokens, open, '[')) open++;
            return isP(p.tokens, open, '[') && p.match[open]! > open ? open : -1;
          }
        }
      }
      return -1;
    };
    const here = local(file, name);
    if (here >= 0) return { file, open: here };
    const binding = graph.facts(file)?.bindings.get(name);
    if (!binding) return null;
    const target = graph.resolveBinding(file, name);
    if (target === null || target === file) return null;
    const there = local(target, binding.imported === 'default' ? name : binding.imported);
    return there >= 0 ? { file: target, open: there } : null;
  };

  const claimed = new Set<string>();
  const add = (draft: Draft): void => {
    drafts.push(draft);
  };

  const visitArray = (file: string, open: number, parent: ParentContext, hops: number): void => {
    const p = parsed(file);
    const close = p.match[open]!;
    for (let k = open + 1; k < close; k++) {
      const tok = p.tokens[k]!;
      if (tok.t !== 'p') continue;
      const c = p.match[k]!;
      if (tok.v === '{' && c > k) visitObject(file, k, parent, hops);
      if (c > k) k = c;
    }
  };

  function visitObject(file: string, open: number, parent: ParentContext, hops: number): void {
    const p = parsed(file);
    const key = `${file}#${open}`;
    if (hops > 30) return;
    claimed.add(key);
    const props = propsOf(p, open);
    if (!looksLikeRoute(props, p)) return;
    const pathRange = props.get('path');
    const seg = pathRange && pathRange[1] - pathRange[0] === 1 && p.tokens[pathRange[0]]!.t === 'str' ? p.tokens[pathRange[0]]!.v : undefined;
    const indexRange = props.get('index');
    const isIndex = indexRange !== undefined && !(p.tokens[indexRange[0]]?.t === 'id' && p.tokens[indexRange[0]]!.v === 'false');
    const full = isIndex ? normalizeRoutePath(parent.path) : joinRoute(parent.path, seg);
    const own = COMPONENT_KEYS.flatMap((k) => refsIn(file, p, props.get(k)));
    const related = RELATED_KEYS.flatMap((k) => refsIn(file, p, props.get(k)));
    const primary = own[own.length - 1];
    const via = [...parent.via, ...own.slice(0, -1), ...related];
    const children = props.get('children');
    let childIndex = false;
    if (children) {
      const childParent: ParentContext = { path: full, via: primary !== undefined ? [...via, primary] : via };
      const first = p.tokens[children[0]]!;
      let target: { file: string; open: number } | null = null;
      if (first.t === 'p' && first.v === '[' && p.match[children[0]]! > children[0]) target = { file, open: children[0] };
      else if (first.t === 'id') target = findArray(file, first.v);
      if (target) {
        const tp = parsed(target.file);
        for (let k = target.open + 1; k < tp.match[target.open]!; k++) {
          const tok = tp.tokens[k]!;
          const c = tp.match[k]!;
          if (tok.t === 'p' && tok.v === '{' && c > k) {
            const childProps = propsOf(tp, k);
            const cp = childProps.get('path');
            if (childProps.has('index') || (cp && tp.tokens[cp[0]]!.t === 'str' && tp.tokens[cp[0]]!.v === '')) childIndex = true;
          }
          if (tok.t === 'p' && c > k) k = c;
        }
        claimed.add(`${target.file}@${target.open}`);
        visitArray(target.file, target.open, childParent, hops + 1);
      }
    }
    if ((seg !== undefined || isIndex) && (!children || (!childIndex && primary !== undefined))) {
      add({ path: full, file: primary ?? file, definedIn: file, via });
    }
  }

  const visitJsx = (file: string): void => {
    const p = parsed(file);
    const stack: ParentContext[] = [];
    const top = (): ParentContext => stack[stack.length - 1] ?? { path: '/', via: [] };
    for (let k = 0; k < p.tokens.length; k++) {
      const tok = p.tokens[k]!;
      if (tok.t === 'jsxClose' && tok.v === 'Route') {
        stack.pop();
        continue;
      }
      if (tok.t !== 'jsxOpen' || tok.v !== 'Route') continue;
      const attrs = new Map<string, [number, number]>();
      let end = k + 1;
      for (; end < p.tokens.length; end++) {
        const cur = p.tokens[end]!;
        if (cur.t === 'jsxEnd') break;
        if (cur.t === 'jsxAttr') {
          if (isP(p.tokens, end + 1, '=')) {
            const c = p.match[end + 2]!;
            const stop = c > end + 2 ? c + 1 : end + 3;
            attrs.set(cur.v, [end + 2, stop]);
            end = stop - 1;
          } else attrs.set(cur.v, [end, end]);
        } else if (cur.t === 'p' && p.match[end]! > end) end = p.match[end]!;
      }
      const selfClosing = p.tokens[end]?.v === '/>';
      const pathRange = attrs.get('path');
      let seg: string | undefined;
      if (pathRange) {
        const direct = p.tokens[pathRange[0]]!;
        const inner = p.tokens[pathRange[0] + 1];
        if (direct.t === 'str') seg = direct.v;
        else if (inner && inner.t === 'str' && pathRange[1] - pathRange[0] === 3) seg = inner.v;
      }
      const isIndex = attrs.has('index');
      const parent = top();
      const full = isIndex ? normalizeRoutePath(parent.path) : joinRoute(parent.path, seg);
      const own = COMPONENT_KEYS.flatMap((key) => refsIn(file, p, attrs.get(key)));
      const related = RELATED_KEYS.flatMap((key) => refsIn(file, p, attrs.get(key)));
      const primary = own[own.length - 1];
      const via = [...parent.via, ...own.slice(0, -1), ...related];
      if (selfClosing) {
        if (seg !== undefined || isIndex) add({ path: full, file: primary ?? file, definedIn: file, via });
      } else {
        // A parent route: its children carry the paths; it renders as their layout.
        stack.push({ path: full, via: primary !== undefined ? [...via, primary] : via });
      }
      k = end;
    }
  };

  /** `route('about', './about.tsx')`, `index(…)`, `layout(…, [ … ])`, `prefix('x', [ … ])`. */
  const visitConfigCalls = (file: string, a: number, b: number, parent: ParentContext, hops: number): void => {
    if (hops > 30) return;
    const p = parsed(file);
    const resolveFile = (k: number): string | null => {
      const tok = p.tokens[k];
      if (!tok || tok.t !== 'str') return null;
      return graph.resolve(file, tok.v.startsWith('.') ? tok.v : './' + tok.v);
    };
    for (let k = a; k < b; k++) {
      const tok = p.tokens[k]!;
      if (tok.t === 'p' && tok.v === '[' && p.match[k]! > k) {
        visitConfigCalls(file, k + 1, p.match[k]!, parent, hops + 1);
        k = p.match[k]!;
        continue;
      }
      if (tok.t !== 'id' || !['route', 'index', 'layout', 'prefix'].includes(tok.v) || !isP(p.tokens, k + 1, '(')) continue;
      const close = p.match[k + 1]!;
      if (close < k) continue;
      const args: number[] = [k + 2];
      for (let j = k + 2; j < close; j++) {
        const cur = p.tokens[j]!;
        if (cur.t !== 'p') continue;
        if (cur.v === ',') args.push(j + 1);
        else if (p.match[j]! > j) j = p.match[j]!;
      }
      const strAt = (n: number): string | undefined => (args[n] !== undefined && p.tokens[args[n]!]?.t === 'str' ? p.tokens[args[n]!]!.v : undefined);
      const arrayAt = (n: number): number => (args[n] !== undefined && isP(p.tokens, args[n]!, '[') ? args[n]! : -1);
      if (tok.v === 'index') {
        const target = resolveFile(args[0]!);
        add({ path: normalizeRoutePath(parent.path), file: target ?? file, definedIn: file, via: parent.via });
      } else if (tok.v === 'route') {
        const target = args[1] !== undefined ? resolveFile(args[1]) : null;
        const full = joinRoute(parent.path, strAt(0));
        const kids = arrayAt(2);
        if (kids >= 0) visitConfigCalls(file, kids + 1, p.match[kids]!, { path: full, via: target ? [...parent.via, target] : parent.via }, hops + 1);
        else add({ path: full, file: target ?? file, definedIn: file, via: parent.via });
      } else if (tok.v === 'layout') {
        const target = resolveFile(args[0]!);
        const kids = arrayAt(1);
        if (kids >= 0) visitConfigCalls(file, kids + 1, p.match[kids]!, { path: parent.path, via: target ? [...parent.via, target] : parent.via }, hops + 1);
      } else {
        const kids = arrayAt(1);
        if (kids >= 0) visitConfigCalls(file, kids + 1, p.match[kids]!, { path: joinRoute(parent.path, strAt(0)), via: parent.via }, hops + 1);
      }
      k = close;
    }
  };

  // Arrays referenced as `children: name` belong to their parent route; find them first.
  const roots: { file: string; open: number }[] = [];
  for (const file of candidates) {
    const src = graph.source(file) ?? '';
    if (src.includes('@react-router/dev/routes')) {
      const p = parsed(file);
      visitConfigCalls(file, 0, p.tokens.length, { path: '/', via: [] }, 0);
      continue;
    }
    if (!(src.includes('path') || src.includes('children')) || !['element', 'omponent', 'lazy', 'children', 'loader'].some((w) => src.includes(w))) continue;
    const p = parsed(file);
    for (let k = 0; k < p.tokens.length; k++) {
      const tok = p.tokens[k]!;
      if (tok.t === 'p' && tok.v === '{' && p.match[k]! > k && looksLikeRoute(propsOf(p, k), p)) roots.push({ file, open: k });
    }
  }
  const referenced = new Set<string>();
  for (const root of roots) {
    const p = parsed(root.file);
    const children = propsOf(p, root.open).get('children');
    const first = children ? p.tokens[children[0]] : undefined;
    if (first && first.t === 'id') {
      const target = findArray(root.file, first.v);
      if (target) referenced.add(`${target.file}@${target.open}`);
    }
  }
  const inReferenced = (file: string, open: number): boolean => {
    const p = parsed(file);
    for (const key of referenced) {
      const at = key.lastIndexOf('@');
      if (key.slice(0, at) !== file) continue;
      const start = Number(key.slice(at + 1));
      if (open > start && open < p.match[start]!) return true;
    }
    return false;
  };
  const done: { file: string; from: number; to: number }[] = [];
  for (const root of roots) {
    if (claimed.has(`${root.file}#${root.open}`) || inReferenced(root.file, root.open)) continue;
    if (done.some((d) => d.file === root.file && root.open > d.from && root.open < d.to)) continue;
    visitObject(root.file, root.open, { path: '/', via: [] }, 0);
    done.push({ file: root.file, from: root.open, to: parsed(root.file).match[root.open]! });
  }
  for (const file of candidates) {
    if ((graph.source(file) ?? '').includes('<Route')) visitJsx(file);
  }

  // The modules that import a route table render around every route in it.
  const shell = new Map<string, string[]>();
  for (const table of new Set(drafts.map((d) => d.definedIn).filter((f): f is string => f !== undefined))) {
    const seen = new Set<string>([table]);
    const queue = [table];
    for (let head = 0; head < queue.length; head++) {
      for (const importer of graph.importersOf(queue[head]!)) {
        if (seen.has(importer) || !isAppModule(importer)) continue;
        seen.add(importer);
        queue.push(importer);
      }
    }
    seen.delete(table);
    shell.set(table, [...seen].sort());
  }
  for (const draft of drafts) {
    if (draft.definedIn !== undefined) draft.via = [...draft.via, ...(shell.get(draft.definedIn) ?? [])];
  }
  return drafts;
}

// ---- entry point --------------------------------------------------------------------------

function detectFramework(files: Record<string, string>, paths: string[], prefix: string, graph: ImportGraph): RouteFramework {
  const deps = new Set<string>();
  for (const manifest of [prefix + 'package.json']) {
    const text = files[manifest] ?? (prefix === '' ? files['./package.json'] : undefined);
    if (text === undefined) continue;
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
        const value = json[field];
        if (typeof value === 'object' && value !== null) for (const name of Object.keys(value)) deps.add(name);
      }
    } catch {
      /* malformed manifest: fall back to files */
    }
  }
  if (deps.has('next')) return 'next';
  if (deps.has('@sveltejs/kit')) return 'sveltekit';
  if (deps.has('astro')) return 'astro';
  if (['react-router', 'react-router-dom', '@remix-run/react', '@react-router/dev'].some((d) => deps.has(d))) return 'react-router';
  const scoped = paths.filter((p) => p.startsWith(prefix));
  if (scoped.some((p) => p.startsWith(prefix + 'src/routes/') && /\/\+page(@[^.]*)?\.svelte$/.test(p))) return 'sveltekit';
  if (scoped.some((p) => p.startsWith(prefix + 'src/pages/') && p.endsWith('.astro'))) return 'astro';
  if (scoped.some((p) => /^(src\/)?app\/(.*\/)?page\.(tsx|ts|jsx|js)$/.test(p.slice(prefix.length)) || /^next\.config\.[a-z]+$/.test(p.slice(prefix.length)))) return 'next';
  const usesRouter = (file: string): boolean =>
    (graph.externals[file] ?? []).some((s) => s === 'react-router' || s === 'react-router-dom' || s.startsWith('react-router/') || s.startsWith('@react-router/') || s === '@remix-run/react');
  if (scoped.some(usesRouter)) return 'react-router';
  return 'none';
}

/** Discover the application's routes. Configured routes always win over discovered ones with the same path. */
export function discoverRoutes(files: Record<string, string>, routesConfig: RoutesConfigValue, opts: DiscoverOptions = {}): DiscoveredRoute[] {
  const graph = opts.graph ?? buildImportGraph(files, opts);
  const appDir = normalizePath(routesConfig.appDir);
  const prefix = appDir === '' ? '' : appDir + '/';
  const paths = Object.keys(files)
    .map(normalizePath)
    .filter((p) => p.startsWith(prefix) && !p.includes('node_modules/'))
    .sort();

  let drafts: Draft[] = [];
  if (routesConfig.discover.includes('filesystem')) {
    const framework = routesConfig.framework === 'auto' ? detectFramework(files, paths, prefix, graph) : routesConfig.framework;
    if (framework === 'next') drafts = nextRoutes(paths, prefix);
    else if (framework === 'astro') drafts = astroRoutes(paths, prefix);
    else if (framework === 'sveltekit') drafts = svelteKitRoutes(paths, prefix);
    else if (framework === 'react-router') {
      drafts = reactRouterRoutes(
        graph,
        paths.filter((p) => graph.has(p) && graph.facts(p)?.kind === 'script' && isAppModule(p)),
      );
    }
  }

  const byKey = new Map<string, DiscoveredRoute>();
  for (const draft of drafts) {
    const path = normalizeRoutePath(draft.path);
    if (matchesAnyGlob(routesConfig.exclude, path) || matchesAnyGlob(routesConfig.exclude, draft.file)) continue;
    const key = routeKey(path);
    const via = [...new Set(draft.via)].filter((f) => f !== draft.file);
    const existing = byKey.get(key);
    if (existing) {
      // Same URL declared twice (parallel slots, duplicate tables): keep the first, remember the rest.
      existing.via = [...new Set([...(existing.via ?? []), ...(draft.file !== existing.file ? [draft.file] : []), ...via])];
      continue;
    }
    const route: DiscoveredRoute = { path, file: draft.file, source: 'filesystem', dynamic: isDynamicRoute(path) };
    if (draft.definedIn !== undefined) route.definedIn = draft.definedIn;
    if (via.length > 0) route.via = via;
    byKey.set(key, route);
  }

  for (const cfg of routesConfig.include) {
    const path = normalizeRoutePath(cfg.path);
    const key = routeKey(path);
    const found = byKey.get(key);
    const route: DiscoveredRoute = { ...(found ?? { file: null }), path, source: 'configured', dynamic: isDynamicRoute(path), config: cfg };
    if (cfg.name !== undefined) route.name = cfg.name;
    byKey.set(key, route);
  }

  if (routesConfig.discover.includes('sitemap')) {
    for (const raw of opts.sitemapPaths ?? []) {
      const path = normalizeRoutePath(raw);
      if (matchesAnyGlob(routesConfig.exclude, path)) continue;
      const known = [...byKey.values()];
      const best = bestRouteFor(known, path);
      // A concrete URL already covered by a (non catch-all) route adds nothing.
      if (best && !best.path.endsWith('*')) continue;
      byKey.set(routeKey(path), { path, file: null, source: 'sitemap', dynamic: false });
    }
  }

  return [...byKey.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
