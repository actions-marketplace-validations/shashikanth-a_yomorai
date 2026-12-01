import type { DomNode, DomSnapshot } from '@yomorai/schemas';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HEX_TOKEN = /^[0-9a-f]{8,}$/i;
const BASE64_TOKEN = /^[A-Za-z0-9+/=_-]{16,}$/;

/**
 * True for values that look generated rather than authored: a UUID, a hex run
 * of 8+ characters mixing digits and letters, or a 16+ character base64-like
 * token mixing upper case, lower case and digits. Such values differ between
 * builds and page loads, so they are not used as match keys.
 */
export function looksRandom(value: string): boolean {
  const v = value.trim();
  if (v === '') return false;
  if (UUID.test(v)) return true;
  for (const token of v.split(/[\s:._-]+/)) {
    if (HEX_TOKEN.test(token) && /\d/.test(token) && /[a-f]/i.test(token)) return true;
  }
  for (const token of v.split(/[\s:.]+/)) {
    if (BASE64_TOKEN.test(token) && /[a-z]/.test(token) && /[A-Z]/.test(token) && /\d/.test(token)) return true;
  }
  return false;
}

const testIdOf = (n: DomNode): string | null => n.attrs['data-testid'] ?? n.attrs['data-test-id'] ?? n.attrs['data-test'] ?? null;

const stableIdOf = (n: DomNode): string | null => {
  const id = n.attrs['id'];
  return id !== undefined && id !== '' && !looksRandom(id) ? id : null;
};

/**
 * A human-readable locator for a node: its test id, else its (non-generated)
 * id, else its snapshot path.
 */
export function selectorFor(node: DomNode): string {
  const testId = testIdOf(node);
  if (testId !== null && testId !== '') return `[data-testid="${testId}"]`;
  const id = stableIdOf(node);
  if (id !== null) return `${node.tag}#${id}`;
  return node.path !== '' ? node.path : node.tag;
}

export interface NodeMatch {
  /** `[productionNodeId, previewNodeId]`, in production document order. */
  pairs: [number, number][];
  onlyProduction: number[];
  onlyPreview: number[];
}

type KeyFn = (n: DomNode) => string | null;

const KEYS: KeyFn[] = [
  (n) => {
    const t = testIdOf(n);
    return t !== null && t !== '' ? t : null;
  },
  stableIdOf,
  (n) => (n.role !== null && n.name !== null && n.name.trim() !== '' ? `${n.role}\u0000${n.name.trim()}\u0000${n.tag}` : null),
  // Same role and name under another tag, e.g. an h1 that became an h2.
  (n) => (n.role !== null && n.name !== null && n.name.trim() !== '' ? `${n.role}\u0000${n.name.trim()}` : null),
  (n) => (n.path !== '' ? n.path : null),
];

/**
 * Pairs the elements of two snapshots (DOM-001). Keys are tried in order of
 * stability: `data-testid`, then `id`, then role + accessible name + tag, then
 * role + accessible name alone, then the snapshot path. Within one key, nodes sharing a path are paired first and
 * the rest in document order. A node is never paired twice, and the result
 * depends only on the two snapshots.
 */
export function matchNodes(production: DomSnapshot, preview: DomSnapshot): NodeMatch {
  const matchedProd = new Map<number, number>();
  const matchedPrev = new Set<number>();

  for (const keyOf of KEYS) {
    const candidates = new Map<string, DomNode[]>();
    for (const node of preview.nodes) {
      if (matchedPrev.has(node.id)) continue;
      const key = keyOf(node);
      if (key === null) continue;
      const list = candidates.get(key);
      if (list) list.push(node);
      else candidates.set(key, [node]);
    }
    const waiting = new Map<string, DomNode[]>();
    for (const node of production.nodes) {
      if (matchedProd.has(node.id)) continue;
      const key = keyOf(node);
      if (key === null || !candidates.has(key)) continue;
      const list = waiting.get(key);
      if (list) list.push(node);
      else waiting.set(key, [node]);
    }
    for (const [key, prodNodes] of waiting) {
      const prevNodes = candidates.get(key) ?? [];
      const pair = (p: DomNode, q: DomNode) => {
        matchedProd.set(p.id, q.id);
        matchedPrev.add(q.id);
      };
      // Same path first, so removing one of several like-named elements does not shift the others.
      for (const p of prodNodes) {
        const q = prevNodes.find((c) => !matchedPrev.has(c.id) && c.path === p.path);
        if (q) pair(p, q);
      }
      const rest = prevNodes.filter((c) => !matchedPrev.has(c.id));
      let next = 0;
      for (const p of prodNodes) {
        if (matchedProd.has(p.id)) continue;
        const q = rest[next];
        if (!q) break;
        next += 1;
        pair(p, q);
      }
    }
  }

  const pairs: [number, number][] = [];
  const onlyProduction: number[] = [];
  for (const node of production.nodes) {
    const other = matchedProd.get(node.id);
    if (other === undefined) onlyProduction.push(node.id);
    else pairs.push([node.id, other]);
  }
  const onlyPreview = preview.nodes.filter((n) => !matchedPrev.has(n.id)).map((n) => n.id);
  return { pairs, onlyProduction, onlyPreview };
}

/** Attributes with authored values; generated-looking values are left out. */
function stableAttrs(node: DomNode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(node.attrs)) out[k] = looksRandom(v) ? '\u0000generated' : v;
  return out;
}

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * CLASS-009 `data_only`: the two matched nodes differ in their own text while
 * tag, role, attributes, visibility and box size are the same.
 */
export function isDataOnlyTextChange(production: DomNode, preview: DomNode): boolean {
  if (production.text === preview.text) return false;
  if (production.tag !== preview.tag || production.role !== preview.role || production.visible !== preview.visible) return false;
  if (!sameRecord(stableAttrs(production), stableAttrs(preview))) return false;
  const a = production.box;
  const b = preview.box;
  if (a === null || b === null) return a === b;
  return Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
}

export const indexNodes = (snapshot: DomSnapshot): Map<number, DomNode> => new Map(snapshot.nodes.map((n) => [n.id, n]));

/** True when `ancestorId` is on the parent chain of `node`. */
export function hasAncestor(node: DomNode, ancestorId: number, byId: Map<number, DomNode>): boolean {
  let current = node.parent;
  let guard = 0;
  while (current !== null && guard++ < 10_000) {
    if (current === ancestorId) return true;
    current = byId.get(current)?.parent ?? null;
  }
  return false;
}
