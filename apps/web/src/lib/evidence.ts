import type { EvidenceKind, EvidenceView, Finding } from '@yomorai/schemas';

/** The capture an observation was made at: its scenario and checkpoint, first pass. */
export interface Checkpoint {
  scenarioId: string;
  checkpoint: string;
}

export function pick(items: EvidenceView[] | undefined, kind: EvidenceKind, environment: 'production' | 'preview', at: Checkpoint | null, pass = 1): EvidenceView | null {
  if (!items) return null;
  const of = items.filter((e) => e.kind === kind && e.metadata.environment === environment && (e.metadata.pass ?? 1) === pass);
  if (at) {
    const exact = of.find((e) => e.metadata.scenarioId === at.scenarioId && e.metadata.checkpoint === at.checkpoint);
    if (exact) return exact;
    const sameScenario = of.filter((e) => e.metadata.scenarioId === at.scenarioId);
    if (sameScenario.length) return sameScenario[sameScenario.length - 1]!;
  }
  return null;
}

/** Evidence items a finding rests on, looked up in the review's evidence list. */
export function findingEvidence(f: Finding, index: Map<string, EvidenceView>): EvidenceView[] {
  return [...f.productionEvidence, ...f.previewEvidence].map((id) => index.get(id)).filter((e): e is EvidenceView => !!e);
}

/** False when any evidence the finding cites is not verified, or not present at all (STORE-002). */
export function supportedBy(f: Finding, index: Map<string, EvidenceView> | null): boolean | null {
  if (!index) return null;
  const ids = [...f.productionEvidence, ...f.previewEvidence];
  return ids.every((id) => index.get(id)?.status === 'verified');
}

/** CSS-to-image scale from a viewport profile name such as `mobile-390`; 1 when it cannot be told. */
export function viewportWidth(viewport: string): number | null {
  const m = /(\d{3,4})$/.exec(viewport);
  return m ? Number(m[1]) : null;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const isBox = (v: unknown): v is Box =>
  !!v && typeof v === 'object' && ['x', 'y', 'width', 'height'].every((k) => typeof (v as Record<string, unknown>)[k] === 'number');

export interface Region {
  box: Box;
  label: string;
  env: 'preview' | 'production' | 'both';
  kind: 'finding' | 'pixels' | 'control' | 'mask';
}

/** Every box an observation names, in the order a reader would step through them. */
export function regionsOf(f: Finding): Region[] {
  const o = f.observation;
  const facts = o.facts as Record<string, unknown>;
  const out: Region[] = [];
  const seen = new Set<string>();
  const add = (box: unknown, label: string, env: Region['env'], kind: Region['kind']) => {
    if (!isBox(box) || box.width <= 0 || box.height <= 0) return;
    const key = [box.x, box.y, box.width, box.height, env].map((n) => (typeof n === 'number' ? Math.round(n) : n)).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ box, label, env, kind });
  };
  add(facts.previewBox ?? o.region, 'Preview: ' + (o.selector ? shortPath(o.selector) : o.kind), 'preview', 'finding');
  add(facts.productionBox, 'Production: ' + (o.selector ? shortPath(o.selector) : o.kind), 'production', 'finding');
  add(facts.overlayBox, 'Overlaying element', 'preview', 'finding');
  if (Array.isArray(facts.controls)) {
    for (const c of facts.controls as { box?: unknown; selector?: string }[]) add(c.box, 'Covered control ' + (c.selector ? shortPath(c.selector) : ''), 'preview', 'control');
  }
  if (!out.length) add(o.region, o.kind, 'both', 'finding');
  if (Array.isArray(facts.pixelRegions)) {
    (facts.pixelRegions as unknown[]).forEach((b, i) => add(b, 'Pixel region ' + (i + 1), 'both', 'pixels'));
  }
  return out;
}

export const shortPath = (path: string): string => {
  const parts = path.split('/');
  return parts.length > 3 ? '…/' + parts.slice(-3).join('/') : path;
};

/** Messages compared across environments without ports, ids and numbers that differ by run. */
export const normaliseMessage = (m: string): string =>
  m
    .replace(/https?:\/\/[^/\s]+/g, '<origin>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\d+/g, '<n>')
    .trim();
