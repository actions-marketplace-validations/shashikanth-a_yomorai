import type { AxNode, AxTree, FocusOrder, Observation } from '@yomorai/schemas';
import { clip, finalizeObservations } from './observation.ts';
import type { AnalysisContext, AnalysisGap, EvidenceRefs, ObservationDraft } from './observation.ts';

/** Text leaves repeat what the DOM text comparison already reports. */
const TEXT_ROLES = new Set(['StaticText', 'InlineTextBox', 'LineBreak']);
const FORM_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton']);

const axFacts = (n: AxNode): Record<string, unknown> => ({
  id: n.id,
  role: n.role,
  name: n.name,
  description: n.description,
  focusable: n.focusable,
  states: n.states,
  domId: n.domId,
});
const axLabel = (n: AxNode): string => `${n.role}${n.name ? ` "${clip(n.name, 48)}"` : ''}`;

/** Role chain from the root, with the index among same-role siblings at each level. */
function axPaths(tree: AxTree): Map<string, string> {
  const byId = new Map(tree.nodes.map((n) => [n.id, n]));
  const ordinal = new Map<string, number>();
  const counters = new Map<string, number>();
  for (const n of tree.nodes) {
    const key = `${n.parent ?? ''}\u0000${n.role}`;
    const k = counters.get(key) ?? 0;
    counters.set(key, k + 1);
    ordinal.set(n.id, k);
  }
  const paths = new Map<string, string>();
  const pathOf = (n: AxNode, depth: number): string => {
    const known = paths.get(n.id);
    if (known !== undefined) return known;
    const parent = n.parent !== null && depth < 512 ? byId.get(n.parent) : undefined;
    const path = `${parent ? pathOf(parent, depth + 1) : ''}/${n.role}[${ordinal.get(n.id) ?? 0}]`;
    paths.set(n.id, path);
    return path;
  };
  for (const n of tree.nodes) pathOf(n, 0);
  return paths;
}

function matchAx(production: AxTree, preview: AxTree, domPairs: [number, number][] | undefined): [AxNode, AxNode][] {
  const prod = production.nodes.filter((n) => !TEXT_ROLES.has(n.role));
  const prev = preview.nodes.filter((n) => !TEXT_ROLES.has(n.role));
  const matched = new Map<string, AxNode>();
  const taken = new Set<string>();
  const pair = (p: AxNode, q: AxNode) => {
    matched.set(p.id, q);
    taken.add(q.id);
  };

  if (domPairs) {
    const prevDomFor = new Map(domPairs);
    const prevByDom = new Map<number, AxNode>();
    for (const q of prev) if (q.domId !== null && !prevByDom.has(q.domId)) prevByDom.set(q.domId, q);
    for (const p of prod) {
      if (p.domId === null) continue;
      const target = prevDomFor.get(p.domId);
      const q = target === undefined ? undefined : prevByDom.get(target);
      if (q && !taken.has(q.id)) pair(p, q);
    }
  }

  const byKey = (prodKey: (n: AxNode) => string | null, prevKey: (n: AxNode) => string | null) => {
    const queues = new Map<string, AxNode[]>();
    for (const q of prev) {
      if (taken.has(q.id)) continue;
      const key = prevKey(q);
      if (key === null) continue;
      const list = queues.get(key);
      if (list) list.push(q);
      else queues.set(key, [q]);
    }
    for (const p of prod) {
      if (matched.has(p.id)) continue;
      const key = prodKey(p);
      const q = key === null ? undefined : queues.get(key)?.shift();
      if (q) pair(p, q);
    }
  };
  const named = (n: AxNode) => (n.name.trim() !== '' ? `${n.role}\u0000${n.name.trim()}` : null);
  byKey(named, named);
  // Last resort: the same place in the tree. The two trees have separate id spaces.
  const prodPaths = axPaths(production);
  const prevPaths = axPaths(preview);
  byKey(
    (n) => prodPaths.get(n.id) ?? null,
    (n) => prevPaths.get(n.id) ?? null,
  );
  const out: [AxNode, AxNode][] = [];
  for (const p of prod) {
    const q = matched.get(p.id);
    if (q) out.push([p, q]);
  }
  return out;
}

export interface CompareAxTreeInput {
  production: AxTree | null;
  preview: AxTree | null;
  /** `matchNodes(...).pairs` for the same checkpoint; used to pair nodes through their `domId`. */
  domPairs?: [number, number][];
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

/** DOM-002: role, name, label, focusability and state changes of matched accessibility nodes. */
export function compareAxTree(input: CompareAxTreeInput): { observations: Observation[]; gaps: AnalysisGap[] } {
  const { production, preview } = input;
  const gaps: AnalysisGap[] = [];
  if (!production) gaps.push({ kind: 'ax_tree', environment: 'production', reason: 'production accessibility tree is missing' });
  if (!preview) gaps.push({ kind: 'ax_tree', environment: 'preview', reason: 'preview accessibility tree is missing' });
  if (!production || !preview) return { observations: [], gaps };

  const drafts: ObservationDraft[] = [];
  let order = 0;
  for (const [a, b] of matchAx(production, preview, input.domPairs)) {
    const position = { y: order++, x: 0 };
    const base = { category: 'accessibility' as const, selector: `${a.role}[name="${a.name}"]`, position };
    const both = { production: axFacts(a), preview: axFacts(b) };
    const hadName = a.name.trim() !== '';
    const hasName = b.name.trim() !== '';

    if (hadName && !hasName) {
      const form = FORM_ROLES.has(b.role) || FORM_ROLES.has(a.role);
      drafts.push({
        ...base,
        kind: form ? 'missing_label' : 'broken_accessible_name',
        severityHint: 'high',
        deterministicFailure: true,
        summary: form ? `Form control ${axLabel(a)} is labelled in production and has no label in preview` : `Accessible name of ${axLabel(a)} is empty in preview`,
        facts: { ...both, name: { production: a.name, preview: b.name } },
      });
    } else if (a.name.trim() !== b.name.trim() && hadName) {
      drafts.push({
        ...base,
        kind: 'accessible_name_change',
        severityHint: 'low',
        summary: `Accessible name of ${a.role} changed from "${clip(a.name, 40)}" to "${clip(b.name, 40)}"`,
        facts: { ...both, name: { production: a.name, preview: b.name } },
      });
    }
    if (a.role !== b.role) {
      drafts.push({
        ...base,
        kind: 'role_change',
        severityHint: 'medium',
        summary: `Role of ${axLabel(a)} changed from ${a.role} to ${b.role}`,
        facts: { ...both, role: { production: a.role, preview: b.role } },
      });
    }
    if (a.focusable !== b.focusable) {
      drafts.push({
        ...base,
        kind: 'focusability_change',
        severityHint: a.focusable ? 'high' : 'low',
        summary: `${axLabel(a)} is ${a.focusable ? 'focusable' : 'not focusable'} in production and ${b.focusable ? 'focusable' : 'not focusable'} in preview`,
        facts: { ...both, focusable: { production: a.focusable, preview: b.focusable } },
      });
    }
    const removed = a.states.filter((s) => !b.states.includes(s)).sort();
    const added = b.states.filter((s) => !a.states.includes(s)).sort();
    if (removed.length > 0 || added.length > 0) {
      drafts.push({
        ...base,
        kind: 'state_change',
        severityHint: 'low',
        summary: `State of ${axLabel(a)} changed (${[...removed.map((s) => `-${s}`), ...added.map((s) => `+${s}`)].join(', ')})`,
        facts: { ...both, removedStates: removed, addedStates: added },
      });
    }
  }
  return { observations: finalizeObservations(drafts, input.context, input.evidence, input.idPrefix), gaps };
}

type Stop = FocusOrder['stops'][number];
const stopLabel = (s: Stop): string => `${s.role || s.tag}${s.name ? ` "${clip(s.name, 32)}"` : ''}`;

export interface CompareFocusOrderInput {
  production: FocusOrder | null;
  preview: FocusOrder | null;
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

/** DOM-002: keyboard focus order of the stops present in both environments. */
export function compareFocusOrder(input: CompareFocusOrderInput): { observations: Observation[]; gaps: AnalysisGap[] } {
  const { production, preview } = input;
  const gaps: AnalysisGap[] = [];
  if (!production) gaps.push({ kind: 'focus_order', environment: 'production', reason: 'production focus order is missing' });
  if (!preview) gaps.push({ kind: 'focus_order', environment: 'preview', reason: 'preview focus order is missing' });
  if (!production || !preview) return { observations: [], gaps };

  const prodStops = [...production.stops].sort((a, b) => a.index - b.index);
  const prevStops = [...preview.stops].sort((a, b) => a.index - b.index);
  const partner = new Map<number, number>();
  const taken = new Set<number>();
  const passes: ((s: Stop) => string | null)[] = [(s) => (s.name.trim() !== '' ? `${s.role}\u0000${s.name.trim()}\u0000${s.tag}` : null), (s) => (s.path !== '' ? s.path : null)];
  for (const keyOf of passes) {
    const queues = new Map<string, number[]>();
    prevStops.forEach((s, j) => {
      if (taken.has(j)) return;
      const key = keyOf(s);
      if (key === null) return;
      const list = queues.get(key);
      if (list) list.push(j);
      else queues.set(key, [j]);
    });
    prodStops.forEach((s, i) => {
      if (partner.has(i)) return;
      const key = keyOf(s);
      const j = key === null ? undefined : queues.get(key)?.shift();
      if (j !== undefined) {
        partner.set(i, j);
        taken.add(j);
      }
    });
  }

  const truncated = production.truncated || preview.truncated;
  const completeness = truncated ? 0.5 : 1;
  const drafts: ObservationDraft[] = [];

  if (preview.truncated) {
    gaps.push({ kind: 'focus_order', environment: 'preview', reason: 'preview focus order was truncated; removed focus stops cannot be established' });
  } else {
    prodStops.forEach((s, i) => {
      if (partner.has(i)) return;
      drafts.push({
        category: 'accessibility',
        kind: 'focus_stop_removed',
        severityHint: 'medium',
        selector: s.path,
        position: { y: i, x: 1 },
        completeness,
        summary: `Focus stop ${stopLabel(s)} is reachable by keyboard in production and not in preview`,
        facts: { stop: s, productionStops: prodStops.length, previewStops: prevStops.length },
      });
    });
  }
  if (production.truncated) gaps.push({ kind: 'focus_order', environment: 'production', reason: 'production focus order was truncated' });

  // The matched stops in each environment's own order; any difference is a reordering.
  const inProd = prodStops.map((_, i) => i).filter((i) => partner.has(i));
  const inPrev = [...inProd].sort((a, b) => (partner.get(a) ?? 0) - (partner.get(b) ?? 0));
  const at = inProd.findIndex((i, k) => inPrev[k] !== i);
  if (at >= 0) {
    const window = (list: number[]) =>
      list.slice(at, at + 5).map((i) => {
        const s = prodStops[i];
        return s ? stopLabel(s) : '?';
      });
    const first = prodStops[inProd[at] ?? 0];
    const before = window(inProd);
    const after = window(inPrev);
    drafts.push({
      category: 'accessibility',
      kind: 'focus_order_change',
      severityHint: 'medium',
      selector: first?.path ?? null,
      position: { y: inProd[at] ?? 0, x: 0 },
      completeness,
      summary: `Keyboard focus order differs from matched stop ${at + 1}: ${before.join(' → ')} became ${after.join(' → ')}`,
      facts: { firstDivergence: at, before, after, matchedStops: inProd.length, productionStops: prodStops.length, previewStops: prevStops.length },
    });
  }
  return { observations: finalizeObservations(drafts, input.context, input.evidence, input.idPrefix), gaps };
}
