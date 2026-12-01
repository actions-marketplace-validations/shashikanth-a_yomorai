/** Small builders for tests. Not used by library code. */
import type { AxNode, AxTree, DomNode, DomSnapshot, FocusOrder } from '@yomorai/schemas';
import type { AnalysisContext, EvidenceRefs } from './observation.ts';

export const CONTEXT: AnalysisContext = { route: '/checkout', viewport: 'desktop-1440', scenarioId: 'sc-1', checkpoint: 'final' };
export const EVIDENCE: EvidenceRefs = { productionEvidence: ['ev-prod-1'], previewEvidence: ['ev-prev-1'] };

export type NodeSpec = Partial<DomNode> & { tag: string };

/** Builds a snapshot from a flat list; ids are the list positions and paths are derived when not given. */
export function snapshot(nodes: NodeSpec[], over: Partial<DomSnapshot> = {}): DomSnapshot {
  const built: DomNode[] = nodes.map((n, i) => ({
    id: n.id ?? i,
    parent: n.parent ?? (i === 0 ? null : 0),
    depth: n.depth ?? (i === 0 ? 0 : 1),
    tag: n.tag,
    attrs: n.attrs ?? {},
    text: n.text ?? '',
    box: n.box === undefined ? { x: 0, y: i * 50, width: 200, height: 40 } : n.box,
    visible: n.visible ?? true,
    interactive: n.interactive ?? false,
    role: n.role ?? null,
    name: n.name ?? null,
    styles: n.styles ?? {},
    path: n.path ?? (i === 0 ? n.tag : `${nodes[0]?.tag ?? 'body'}>${n.tag}:nth-child(${i})`),
  }));
  return {
    url: 'https://app.example.com/checkout',
    title: 'Checkout',
    viewport: { width: 400, height: 300 },
    document: { width: 400, height: 300 },
    nodes: built,
    truncated: false,
    ...over,
  };
}

export const axTree = (nodes: (Partial<AxNode> & { id: string; role: string })[]): AxTree => ({
  nodes: nodes.map((n, i) => ({
    parent: i === 0 ? null : (nodes[0]?.id ?? null),
    name: '',
    description: '',
    value: '',
    focusable: false,
    states: [],
    domId: null,
    ...n,
  })),
});

export const focusOrder = (stops: [role: string, name: string][], truncated = false): FocusOrder => ({
  stops: stops.map(([role, name], index) => ({ index, role, name, tag: role === 'link' ? 'a' : role, path: `body>${role}[${name}]` })),
  truncated,
});
