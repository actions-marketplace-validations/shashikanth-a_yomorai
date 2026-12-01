/**
 * Import graph over an in-memory map of file paths to contents. Pure: no file
 * system, no network. Paths are repository-relative with forward slashes.
 */
import type { ModuleFacts, Token } from './scan.ts';
import { extensionOf, scanModule, tokensOf } from './scan.ts';

export const GRAPH_EXTENSIONS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro', 'css', 'scss'];
const GRAPH_EXT = new Set(GRAPH_EXTENSIONS);
const RESOLVE_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro', '.css', '.scss'];
const JS_TO_TS: Record<string, string[]> = { js: ['ts', 'tsx'], jsx: ['tsx'], mjs: ['mts'], cjs: ['cts'] };

export function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const seg of path.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else parts.push('..');
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

export const dirname = (path: string): string => {
  const at = path.lastIndexOf('/');
  return at === -1 ? '' : path.slice(0, at);
};

export const joinPath = (...parts: string[]): string => normalizePath(parts.filter((p) => p !== '').join('/'));

export const isStylePath = (path: string): boolean => {
  const ext = extensionOf(path);
  return ext === 'css' || ext === 'scss';
};

const isGraphFile = (path: string): boolean => GRAPH_EXT.has(extensionOf(path)) && !path.endsWith('.d.ts') && !path.includes('node_modules/');

/**
 * Whether a path is part of the application rather than tests, stories,
 * tooling configuration or type declarations.
 */
export function isAppModule(path: string): boolean {
  if (!isGraphFile(path)) return false;
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (/\.(test|spec|stories|story|bench|e2e)\.[a-z]+$/.test(base)) return false;
  if (/\.config\.[a-z]+$/.test(base) || /^(vitest|jest|playwright)\.setup\./.test(base)) return false;
  const dirs = '/' + dirname(path) + '/';
  return !['/__tests__/', '/__mocks__/', '/e2e/', '/cypress/', '/test/', '/tests/', '/.storybook/', '/scripts/'].some((d) => dirs.includes(d));
}

export interface ImportEdge {
  from: string;
  to: string;
  specifier: string;
  kind: 'static' | 'dynamic' | 'require' | 'reexport' | 'css';
  /** Erased at build time (`import type`); ignored by impact analysis. */
  typeOnly: boolean;
}

export interface TokenUsage {
  file: string;
  /** `source`: a script/component file using `var(--x)` itself; `css`: a stylesheet rule. */
  kind: 'source' | 'css';
  classes: string[];
  global: boolean;
}

export interface EdgeFilter {
  includeTypeOnly?: boolean;
}

export interface ImportGraph {
  /** Every analysed file, sorted. */
  readonly files: string[];
  readonly edges: ImportEdge[];
  /** Bare (package) specifiers per importing file. */
  readonly externals: Record<string, string[]>;
  /** Relative or aliased specifiers that match no file in the map. */
  readonly unresolved: { from: string; specifier: string }[];
  has(file: string): boolean;
  source(file: string): string | undefined;
  /** Token stream of a file's script part, produced on demand. */
  tokens(file: string): Token[];
  facts(file: string): ModuleFacts | undefined;
  resolve(from: string, specifier: string): string | null;
  /** File that declares what `localName` refers to in `file`, following re-exports. */
  resolveBinding(file: string, localName: string): string | null;
  importsOf(file: string, filter?: EdgeFilter): string[];
  /** Reverse edges: the files that import `file`. */
  importersOf(file: string, filter?: EdgeFilter): string[];
  /** Files transitively imported by `file` (excluding `file` itself). */
  reachableFrom(file: string, filter?: EdgeFilter): string[];
  /** One shortest import chain `[from, …, to]`, or null when `to` is not reachable. */
  chain(from: string, to: string, filter?: EdgeFilter): string[] | null;
  /** Custom properties a stylesheet defines. */
  tokensDefinedIn(file: string): string[];
  /** Custom properties a file uses through `var(--x)`. */
  tokensUsedIn(file: string): string[];
  filesUsingToken(token: string): string[];
  tokenUsages(token: string): TokenUsage[];
  /** `tokens` plus every custom property whose definition refers to one of them. */
  expandTokens(tokens: string[]): string[];
  /** Files that mention a class name in a class context; `exact` is false for template prefixes. */
  filesReferencingClass(className: string): { file: string; exact: boolean }[];
}

export interface GraphOptions {
  /** Extra aliases, e.g. `{ '@': 'src' }` or `{ '@/*': 'src/*' }` (targets relative to the repository root). */
  aliases?: Record<string, string>;
}

/** Strip comments and trailing commas from JSON-with-comments. */
function parseJsonc(text: string): unknown {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? n : end;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
    } else if (ch === ',') {
      let j = i + 1;
      while (j < n && /\s/.test(text[j]!)) j++;
      if (text[j] !== '}' && text[j] !== ']') out += ch;
      i++;
    } else {
      out += ch;
      i++;
    }
  }
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

interface AliasRule {
  prefix: string;
  suffix: string;
  wildcard: boolean;
  targets: string[];
}
interface AliasScope {
  dir: string;
  baseUrl: string | null;
  rules: AliasRule[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function toRule(pattern: string, targets: string[]): AliasRule {
  const star = pattern.indexOf('*');
  if (star === -1) return { prefix: pattern, suffix: '', wildcard: false, targets };
  return { prefix: pattern.slice(0, star), suffix: pattern.slice(star + 1), wildcard: true, targets };
}

function readAliasScopes(sources: Map<string, string>): AliasScope[] {
  const scopes: AliasScope[] = [];
  const load = (path: string, hops: number): { baseUrl: string | null; rules: AliasRule[] } | null => {
    const text = sources.get(path);
    if (text === undefined || hops > 5) return null;
    const json = parseJsonc(text);
    if (!isRecord(json)) return null;
    const dir = dirname(path);
    const options = isRecord(json.compilerOptions) ? json.compilerOptions : {};
    const baseUrl = typeof options.baseUrl === 'string' ? joinPath(dir, options.baseUrl) : null;
    const rules: AliasRule[] = [];
    if (isRecord(options.paths)) {
      for (const [pattern, value] of Object.entries(options.paths)) {
        if (!Array.isArray(value)) continue;
        const targets = value.filter((v): v is string => typeof v === 'string').map((v) => joinPath(baseUrl ?? dir, v));
        rules.push(toRule(pattern, targets));
      }
    }
    if (rules.length === 0 && baseUrl === null && typeof json.extends === 'string' && json.extends.startsWith('.')) {
      const parent = joinPath(dir, json.extends);
      return load(sources.has(parent) ? parent : parent + '.json', hops + 1);
    }
    return { baseUrl, rules };
  };
  for (const path of sources.keys()) {
    const base = path.slice(path.lastIndexOf('/') + 1);
    if (base !== 'tsconfig.json' && base !== 'jsconfig.json') continue;
    const loaded = load(path, 0);
    if (loaded && (loaded.rules.length > 0 || loaded.baseUrl !== null)) scopes.push({ dir: dirname(path), ...loaded });
  }
  // Nearest configuration first.
  return scopes.sort((a, b) => b.dir.length - a.dir.length || (a.dir < b.dir ? -1 : 1));
}

export function buildImportGraph(files: Record<string, string>, opts: GraphOptions = {}): ImportGraph {
  const sources = new Map<string, string>();
  for (const [path, content] of Object.entries(files)) sources.set(normalizePath(path), content);
  const nodes = [...sources.keys()].filter(isGraphFile).sort();
  const nodeSet = new Set(nodes);

  const scopes = readAliasScopes(sources);
  const extraRules = Object.entries(opts.aliases ?? {}).map(([pattern, target]) => {
    if (pattern.includes('*')) return toRule(pattern, [normalizePath(target)]);
    // '@' -> 'src' maps both '@' and '@/…'.
    return { prefix: pattern.endsWith('/') ? pattern : pattern + '/', suffix: '', wildcard: true, targets: [normalizePath(target) + '/*'] };
  });

  const tryFile = (candidate: string): string | null => {
    const p = normalizePath(candidate);
    if (nodeSet.has(p)) return p;
    const ext = extensionOf(p);
    const swaps = JS_TO_TS[ext];
    if (swaps) {
      const stem = p.slice(0, p.length - ext.length);
      for (const swap of swaps) if (nodeSet.has(stem + swap)) return stem + swap;
    }
    for (const e of RESOLVE_EXT) if (nodeSet.has(p + e)) return p + e;
    for (const e of RESOLVE_EXT) if (nodeSet.has(p + '/index' + e)) return p + '/index' + e;
    const slash = p.lastIndexOf('/');
    const partial = p.slice(0, slash + 1) + '_' + p.slice(slash + 1);
    for (const e of ['.scss', '.css', '']) if (nodeSet.has(partial + e)) return partial + e;
    if (nodeSet.has(p + '/_index.scss')) return p + '/_index.scss';
    return null;
  };

  const applyRules = (rules: AliasRule[], spec: string): string | null => {
    const ordered = [...rules].sort((a, b) => b.prefix.length - a.prefix.length);
    for (const rule of ordered) {
      let captured: string | null = null;
      if (!rule.wildcard) {
        if (spec === rule.prefix) captured = '';
      } else if (spec.length >= rule.prefix.length + rule.suffix.length && spec.startsWith(rule.prefix) && spec.endsWith(rule.suffix)) {
        captured = spec.slice(rule.prefix.length, spec.length - rule.suffix.length);
      }
      if (captured === null) continue;
      for (const target of rule.targets) {
        const hit = tryFile(target.includes('*') ? target.replace('*', captured) : target);
        if (hit !== null) return hit;
      }
    }
    return null;
  };

  type Resolution = { file: string } | { external: true } | { missing: true };
  const resolveSpec = (from: string, rawSpec: string): Resolution => {
    const q = rawSpec.indexOf('?');
    const spec = q === -1 ? rawSpec : rawSpec.slice(0, q);
    if (spec === '' || /^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith('//')) return { external: true };
    const dir = dirname(from);
    if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
      const hit = tryFile(joinPath(dir, spec) || '.');
      return hit !== null ? { file: hit } : { missing: true };
    }
    if (spec.startsWith('/')) {
      const hit = tryFile(spec.slice(1));
      return hit !== null ? { file: hit } : { missing: true };
    }
    const viaOption = applyRules(extraRules, spec);
    if (viaOption !== null) return { file: viaOption };
    const scope = scopes.find((s) => s.dir === '' || from === s.dir || from.startsWith(s.dir + '/'));
    if (scope) {
      const viaPaths = applyRules(scope.rules, spec);
      if (viaPaths !== null) return { file: viaPaths };
      if (scope.baseUrl !== null) {
        const hit = tryFile(joinPath(scope.baseUrl, spec));
        if (hit !== null) return { file: hit };
      }
      if (scope.rules.some((r) => r.wildcard && r.prefix !== '' && spec.startsWith(r.prefix))) return { missing: true };
    }
    if (isStylePath(from)) {
      // In CSS a specifier without ./ is still relative to the importing file.
      const hit = tryFile(joinPath(dir, spec));
      if (hit !== null) return { file: hit };
    }
    return { external: true };
  };

  const factsByFile = new Map<string, ModuleFacts>();
  for (const file of nodes) factsByFile.set(file, scanModule(file, sources.get(file) ?? ''));

  const edges: ImportEdge[] = [];
  const externals: Record<string, string[]> = {};
  const unresolved: { from: string; specifier: string }[] = [];
  const out = new Map<string, Map<string, boolean>>(); // target -> runtime?
  const incoming = new Map<string, Map<string, boolean>>();
  const link = (index: Map<string, Map<string, boolean>>, a: string, b: string, runtime: boolean): void => {
    let row = index.get(a);
    if (!row) {
      row = new Map();
      index.set(a, row);
    }
    row.set(b, (row.get(b) ?? false) || runtime);
  };
  for (const file of nodes) {
    const ext = new Set<string>();
    const seen = new Map<string, ImportEdge>();
    for (const ref of factsByFile.get(file)!.imports) {
      const res = resolveSpec(file, ref.spec);
      if ('external' in res) {
        ext.add(ref.spec);
        continue;
      }
      if ('missing' in res) {
        unresolved.push({ from: file, specifier: ref.spec });
        continue;
      }
      if (res.file === file) continue;
      const existing = seen.get(res.file);
      if (existing) {
        existing.typeOnly = existing.typeOnly && ref.typeOnly;
      } else {
        const edge: ImportEdge = { from: file, to: res.file, specifier: ref.spec, kind: ref.kind, typeOnly: ref.typeOnly };
        seen.set(res.file, edge);
        edges.push(edge);
      }
    }
    for (const edge of seen.values()) {
      link(out, edge.from, edge.to, !edge.typeOnly);
      link(incoming, edge.to, edge.from, !edge.typeOnly);
    }
    if (ext.size > 0) externals[file] = [...ext].sort();
  }

  const neighbours = (index: Map<string, Map<string, boolean>>, file: string, filter?: EdgeFilter): string[] => {
    const row = index.get(normalizePath(file));
    if (!row) return [];
    const list: string[] = [];
    for (const [other, runtime] of row) if (runtime || filter?.includeTypeOnly) list.push(other);
    return list.sort();
  };

  const resolve = (from: string, specifier: string): string | null => {
    const res = resolveSpec(normalizePath(from), specifier);
    return 'file' in res ? res.file : null;
  };

  const findExport = (file: string, name: string, hops: number, seen: Set<string>): string | null => {
    const key = file + '\u0000' + name;
    if (hops > 12 || seen.has(key)) return null;
    seen.add(key);
    const facts = factsByFile.get(file);
    if (!facts) return null;
    if (name === '*') return file;
    const local = facts.localExports.get(name);
    if (local !== undefined) {
      const binding = facts.bindings.get(local);
      if (binding) {
        const target = resolve(file, binding.spec);
        if (target !== null) return findExport(target, binding.imported, hops + 1, seen) ?? target;
      }
      return file;
    }
    for (const re of facts.reexports) {
      if (re.names === '*') continue;
      const imported = re.names.get(name);
      if (imported === undefined) continue;
      const target = resolve(file, re.spec);
      if (target !== null) return findExport(target, imported, hops + 1, seen) ?? target;
    }
    for (const re of facts.reexports) {
      if (re.names !== '*') continue;
      const target = resolve(file, re.spec);
      if (target === null) continue;
      const hit = findExport(target, name, hops + 1, seen);
      if (hit !== null) return hit;
    }
    return null;
  };

  const resolveBinding = (fileIn: string, localName: string): string | null => {
    const file = normalizePath(fileIn);
    const facts = factsByFile.get(file);
    if (!facts) return null;
    const binding = facts.bindings.get(localName);
    if (binding) {
      const target = resolve(file, binding.spec);
      if (target === null) return null;
      return findExport(target, binding.imported, 0, new Set()) ?? target;
    }
    const lazy = facts.lazy.get(localName);
    if (lazy !== undefined) return resolve(file, lazy);
    return facts.declared.has(localName) ? file : null;
  };

  const bfs = (from: string, to: string | null, filter?: EdgeFilter): Map<string, string | null> => {
    const parent = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head]!;
      if (cur === to) break;
      for (const next of neighbours(out, cur, filter)) {
        if (parent.has(next)) continue;
        parent.set(next, cur);
        queue.push(next);
      }
    }
    return parent;
  };

  // Token indexes.
  const tokenUsageIndex = new Map<string, TokenUsage[]>();
  const tokenDeps = new Map<string, Set<string>>(); // token -> tokens defined in terms of it
  const classIndex = new Map<string, Set<string>>();
  const prefixIndex: { prefix: string; file: string }[] = [];
  const pushUsage = (token: string, usage: TokenUsage): void => {
    const list = tokenUsageIndex.get(token);
    if (list) list.push(usage);
    else tokenUsageIndex.set(token, [usage]);
  };
  for (const file of nodes) {
    const facts = factsByFile.get(file)!;
    if (facts.css) {
      for (const use of facts.css.uses) pushUsage(use.token, { file, kind: 'css', classes: use.classes, global: use.global });
      for (const [token, refs] of facts.css.defines) {
        for (const ref of refs) {
          const set = tokenDeps.get(ref);
          if (set) set.add(token);
          else tokenDeps.set(ref, new Set([token]));
        }
      }
    } else {
      for (const token of facts.tokensUsed) pushUsage(token, { file, kind: 'source', classes: [], global: false });
    }
    for (const cls of facts.classRefs) {
      const set = classIndex.get(cls);
      if (set) set.add(file);
      else classIndex.set(cls, new Set([file]));
    }
    for (const prefix of facts.classPrefixes) prefixIndex.push({ prefix, file });
  }

  return {
    files: nodes,
    edges,
    externals,
    unresolved,
    has: (file) => nodeSet.has(normalizePath(file)),
    source: (file) => sources.get(normalizePath(file)),
    tokens: (file) => {
      const p = normalizePath(file);
      const text = sources.get(p);
      return text === undefined || !nodeSet.has(p) ? [] : tokensOf(p, text);
    },
    facts: (file) => factsByFile.get(normalizePath(file)),
    resolve,
    resolveBinding,
    importsOf: (file, filter) => neighbours(out, file, filter),
    importersOf: (file, filter) => neighbours(incoming, file, filter),
    reachableFrom: (file, filter) => {
      const start = normalizePath(file);
      return [...bfs(start, null, filter).keys()].filter((f) => f !== start).sort();
    },
    chain: (fromIn, toIn, filter) => {
      const from = normalizePath(fromIn);
      const to = normalizePath(toIn);
      if (!nodeSet.has(from) || !nodeSet.has(to)) return null;
      const parent = bfs(from, to, filter);
      if (!parent.has(to)) return null;
      const path: string[] = [];
      for (let cur: string | null | undefined = to; cur != null; cur = parent.get(cur)) path.push(cur);
      return path.reverse();
    },
    tokensDefinedIn: (file) => [...(factsByFile.get(normalizePath(file))?.css?.defines.keys() ?? [])].sort(),
    tokensUsedIn: (file) => [...(factsByFile.get(normalizePath(file))?.tokensUsed ?? [])].sort(),
    filesUsingToken: (token) => [...new Set((tokenUsageIndex.get(token) ?? []).map((u) => u.file))].sort(),
    tokenUsages: (token) => tokenUsageIndex.get(token) ?? [],
    expandTokens: (tokens) => {
      const all = new Set(tokens);
      const queue = [...tokens];
      for (let head = 0; head < queue.length; head++) {
        for (const dependent of tokenDeps.get(queue[head]!) ?? []) {
          if (!all.has(dependent)) {
            all.add(dependent);
            queue.push(dependent);
          }
        }
      }
      return [...all].sort();
    },
    filesReferencingClass: (className) => {
      const found = new Map<string, boolean>();
      for (const file of classIndex.get(className) ?? []) found.set(file, true);
      for (const { prefix, file } of prefixIndex) {
        if (className.startsWith(prefix) && className.length > prefix.length && !found.has(file)) found.set(file, false);
      }
      return [...found].map(([file, exact]) => ({ file, exact })).sort((a, b) => (a.file < b.file ? -1 : 1));
    },
  };
}
