import { DEFAULT_REPO_URL } from './repo.ts';
/**
 * Build-time access to the evidence export. Every number, SHA and sentence
 * about a review on the page comes through this module, and the build fails
 * here if the export is missing or incomplete (LAND-003).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The build always runs with the package directory as the working directory.
const root = process.cwd();
const repo = join(root, '..', '..');

function load<T>(rel: string, hint: string): T {
  const p = join(root, rel);
  if (!existsSync(p)) throw new Error(`[landing] ${rel} is missing. ${hint}`);
  return JSON.parse(readFileSync(p, 'utf8')) as T;
}
const REGEN = 'Run `pnpm --filter @yomorai/landing evidence` to produce it from a real review.';

export type Classification = 'intended_change' | 'unintended_change' | 'confirmed_regression' | 'inconclusive' | 'environmental_difference';
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface FindingRow {
  id: string;
  category: string;
  kind: string;
  classification: Classification;
  severity: string;
  confidence: number;
  route: string;
  viewport: string;
  scenarioId: string;
  checkpoint: string;
  intentRef: string;
  summary: string;
  explanation: string;
  recommendedAction: string;
  region: Box | null;
  selector: string | null;
  environmentalCause: string | null;
  rules: string[];
  proposed: string | null;
  evidence: { production: number; preview: number };
}
export interface Tally {
  total: number;
  intended: number;
  unintended: number;
  regression: number;
  inconclusive: number;
  environmental: number;
}
export interface IntentItem {
  id: string;
  kind: string;
  statement: string;
  basis: string;
  routes: string[];
  categories: string[];
}
export interface Review {
  reviewId: string;
  variant: string;
  status: string;
  conclusion: string;
  generatedAt: string;
  wallMs: number;
  pr: {
    repository: string;
    number: number;
    title: string;
    body: string;
    author: string;
    labels: string[];
    baseSha: string;
    headSha: string;
    files: { path: string; status: string; additions: number; deletions: number }[];
  };
  baseline: string;
  partial: boolean;
  categories: Record<string, { status: string; reason?: string }>;
  costUsd: number;
  intent: {
    summary: string;
    items: IntentItem[];
    affectedRoutes: { path: string; impact: string; justification: string[]; source: string }[];
    uncertainty: { level: string; reasons: string[]; openQuestions: string[] };
    inferredBy: unknown;
  };
  scenarios: { id: string; name: string; route: string; viewport: string; impact: string; status: string; steps: number; sources: string[] }[];
  maskedRegions: { route: string; viewport: string; selector: string; reason: string }[];
  performance: unknown[];
  performanceProvider: string;
  findings: FindingRow[];
  tally: Tally;
  sceneTally: Tally;
  viewports: string[];
  evidenceCount: number;
  browser: string;
  diff: { visualRatio: number; domMoved: number; domOnlyProduction: number; domOnlyPreview: number; axNew: number };
  model: { reasoning: string; note: string };
}
export interface DomBox {
  id: number;
  d: number;
  t: string;
  r: string | null;
  n: string | null;
  b: [number, number, number, number];
  l: number;
  i: number;
}
export interface AxBox {
  id: string;
  role: string;
  name: string;
  d: number;
  b: [number, number, number, number] | null;
  f: number;
}
export interface Bar {
  path: string;
  type: string;
  start: number;
  duration: number;
  bytes: number;
  status: number | null;
}
export interface Difference extends FindingRow {
  plate: string;
  productionBox: Box | null;
  previewBox: Box | null;
  pixelRegions: Box[];
  crop?: { production: string; preview: string; width: number; height: number };
}
export interface Side {
  sha: string;
  dom: DomBox[];
  domTotal: number;
  maxDepth: number;
  ax: { total: number; nodes: AxBox[] };
  waterfall: Bar[];
}
export interface Specimen {
  route: string;
  viewport: { name: string; width: number; height: number };
  scenarioId: string;
  textures: { production: string; preview: string; mask: string; delta: string; width: number; height: number };
  production: Side;
  preview: Side;
  match: {
    pairs: [number, number][];
    onlyProduction: number[];
    onlyPreview: number[];
    moved: { p: number; q: number; dx: number; dy: number; dw: number; dh: number; f: string | null; c: Classification | null }[];
  };
  ax: { changed: string[]; removed: number };
  visual: { maskRatio: number; pixelThreshold: number; deltaRatioAtThreshold: number };
  masked: { selector: string; reason: string; box: Box }[];
  differences: Difference[];
  tally: Tally;
}
export interface Example extends FindingRow {
  variant: string;
  pr: { number: number; title: string };
  reviewId: string;
  crop?: { preview: string; width: number; height: number };
}
export interface Provenance {
  description: string;
  generatedAt: string;
  generator: string;
  notes: string[];
  review: {
    id: string;
    variant: string;
    repository: string;
    pr: { number: number; title: string; author: string };
    baseSha: string;
    headSha: string;
    conclusion: string;
    findings: number;
    evidenceItems: number;
    reportGeneratedAt: string;
    costUsd: number;
  };
  evidence: { file: string; role: string; evidenceId: string; kind: string; sha256: string; bytes: number; environment: string; viewport: string; capturedAt: string; browser: string }[];
  derived: { file: string; sha256: string; from: string[]; note?: string }[];
  otherReviews: { variant: string; reviewId: string; pr: { number: number; title: string }; findings: number; conclusion: string }[];
}

export const review = load<Review>('src/data/review.json', REGEN);
export const specimen = load<Specimen>('src/data/specimen.json', REGEN);
export const examples = load<Example[]>('src/data/examples.json', REGEN);
export const provenance = load<Provenance>('src/data/provenance.json', REGEN);
export interface ScanTag {
  id: string;
  ids: string[];
  classification: Classification;
  glyph: string;
  head: string;
  text: string;
  box: Box;
  from: Box | null;
}
export const scan = load<{ lit: string; glow: string; scanned: string; glowScale: number; tags: ScanTag[] }>(
  'src/data/scan.json',
  'Run `tsx scripts/derive.ts` (part of `pnpm --filter @yomorai/landing evidence`).',
);

// ---- Consistency: the export must describe one review, completely.
if (provenance.review.id !== review.reviewId) throw new Error('[landing] provenance.json and review.json describe different reviews. ' + REGEN);
if (!/^[0-9a-f]{40}$/.test(review.pr.baseSha) || !/^[0-9a-f]{40}$/.test(review.pr.headSha)) throw new Error('[landing] the export carries no commit SHAs.');
if (review.findings.length === 0 || specimen.production.dom.length === 0 || specimen.preview.dom.length === 0) throw new Error('[landing] the export is empty. ' + REGEN);
for (const f of [scan.lit, scan.glow, scan.scanned]) if (!existsSync(join(root, 'public', f))) throw new Error(`[landing] public/${f} is missing. Run \`tsx scripts/derive.ts\`.`);
for (const f of ['production', 'preview', 'mask', 'delta'] as const) {
  if (!existsSync(join(root, 'public', specimen.textures[f]))) throw new Error(`[landing] public/${specimen.textures[f]} is missing. ${REGEN}`);
}
for (const e of provenance.evidence) if (!/^[0-9a-f]{64}$/.test(e.sha256)) throw new Error('[landing] evidence without a content hash: ' + e.file);

export const sha7 = (sha: string) => sha.slice(0, 7);
export const shas = { production: sha7(review.pr.baseSha), preview: sha7(review.pr.headSha) };

const WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];
export const words = (n: number) => WORDS[n] ?? String(n);
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const pct = (ratio: number, digits = 2) => (ratio * 100).toFixed(digits) + '%';
export const usd = (n: number) => '$' + n.toFixed(n < 1 ? 3 : 2);
export const bytes = (n: number) => n.toLocaleString('en-GB') + ' B';
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const CLASS: Record<Classification, { label: string; short: string; glyph: string; tone: string; line: string }> = {
  intended_change: {
    label: 'Intended change',
    short: 'intended',
    glyph: 'circle',
    tone: 'intended',
    line: 'A difference that an item of the stated intent accounts for, on a route and in a category that item covers.',
  },
  unintended_change: {
    label: 'Unintended change',
    short: 'unintended',
    glyph: 'triangle',
    tone: 'signal',
    line: 'A real difference between the two environments that nothing in the pull request accounts for.',
  },
  confirmed_regression: {
    label: 'Confirmed regression',
    short: 'regression',
    glyph: 'square',
    tone: 'signal',
    line: 'A deterministic failure with complete evidence from both environments: a dead control, a lost name, a new error.',
  },
  inconclusive: { label: 'Inconclusive', short: 'inconclusive', glyph: 'ring', tone: 'caution', line: 'The evidence does not support a conclusion. Missing evidence never becomes a pass.' },
  environmental_difference: {
    label: 'Environmental difference',
    short: 'environmental',
    glyph: 'approx',
    tone: 'ambient',
    line: 'A difference with a recorded cause outside the pull request: dynamic content, data, timing.',
  },
};

// ---- Hero run log, printed from the run itself.
const unintended = review.tally.unintended;
const vpList = review.viewports.join(' · ');
const perf = review.categories.performance;
export const runLog: { k: string; v: string }[] = [
  { k: 'RUN', v: `${review.reviewId} · PR #${review.pr.number} "${review.pr.title}"` },
  { k: 'prod', v: `${specimen.route}   captured  ${vpList}` },
  { k: 'prev', v: `${specimen.route}   captured  ${vpList}` },
  { k: 'diff', v: `visual ${pct(review.diff.visualRatio)} · dom ${review.diff.domMoved} moved · a11y ${review.diff.axNew} new · perf ${perf?.status === 'completed' ? 'measured' : 'not measured'}` },
  { k: 'verdict', v: `${review.tally.intended} intended · ${unintended} unintended · ${review.tally.regression} regression · ${review.tally.environmental} environmental` },
];

// ---- Intent: which sentence of the description each description-based item rests on (highest word overlap).
const tokens = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
export interface BodyPart {
  text: string;
  ref: string | null;
  heading: boolean;
  code: boolean;
}
export function annotatedBody(): { parts: BodyPart[][]; refs: string[] } {
  const lines = review.pr.body
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const sentences: { line: number; text: string }[] = [];
  lines.forEach((l, i) => {
    if (!l.startsWith('#')) for (const s of l.replace(/^- /, '').split(/(?<=[.;])\s+/)) sentences.push({ line: i, text: s });
  });
  const chosen = new Map<string, string>();
  for (const item of review.intent.items.filter((x) => x.basis === 'description')) {
    const want = tokens(item.statement);
    let best = { score: 0, text: '' };
    for (const s of sentences) {
      if ([...chosen.values()].includes(s.text)) continue;
      const have = tokens(s.text);
      const score = [...want].filter((w) => have.has(w)).length / Math.max(1, want.size);
      if (score > best.score) best = { score, text: s.text };
    }
    if (best.score >= 0.3) chosen.set(item.id, best.text);
  }
  const parts = lines.map((l) => {
    const heading = l.startsWith('#');
    const text = l.replace(/^#+\s*/, '').replace(/^- /, '');
    const out: BodyPart[] = [];
    let rest = text;
    const hits = [...chosen.entries()].filter(([, t]) => text.includes(t)).sort((a, b) => text.indexOf(a[1]) - text.indexOf(b[1]));
    for (const [id, t] of hits) {
      const at = rest.indexOf(t);
      if (at < 0) continue;
      if (at > 0) out.push({ text: rest.slice(0, at), ref: null, heading, code: false });
      out.push({ text: t, ref: id, heading, code: false });
      rest = rest.slice(at + t.length);
    }
    if (rest) out.push({ text: rest, ref: null, heading, code: false });
    return out;
  });
  return { parts, refs: [...chosen.keys()] };
}

// ---- Release verification, only what the generated files say.
export interface Tlc {
  model: string;
  config: string;
  expected: string;
  result: string;
  checks: string[];
  states: number;
}
export interface Verification {
  generatedAt: string;
  commit: string;
  releasable: boolean;
  totals: { requirements: number; critical: number; criticalVerified: number; verified: number; partially_verified: number; unverified: number; failing: number };
  byMethod: Record<string, { required: number; satisfied: number }>;
  mutations: null | { killed?: number; total?: number; score?: number } | unknown;
}
const optional = <T>(p: string): T | null => (existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : null);
export const verification = optional<Verification>(join(repo, 'verification', 'reports', 'verification.json'));
export const tlc = optional<Tlc[]>(join(repo, 'verification', 'reports', 'tlc.json'));
export function invariant(name: string): { name: string; comment: string; text: string } | null {
  const p = join(repo, 'formal', 'execution', 'Execution.tla');
  if (!existsSync(p)) return null;
  const lines = readFileSync(p, 'utf8').split('\n');
  const at = lines.findIndex((l) => l.startsWith(name + ' =='));
  if (at < 0) return null;
  const body = [lines[at]!];
  for (let i = at + 1; i < lines.length && lines[i]!.trim() !== '' && /^\s/.test(lines[i]!); i++) body.push(lines[i]!);
  const comment = at > 0 && lines[at - 1]!.startsWith('\\*') ? lines[at - 1]!.replace(/^\\\*\s*/, '') : '';
  return { name, comment, text: body.join('\n') };
}

// ---- Optional, never invented: a review of this site itself, and public URLs.
export const selfReview = optional<{
  pr: { number: number; title: string; url?: string };
  commit: string;
  date: string;
  findings: (FindingRow & { anchor?: string; url?: string })[];
  lighthouse?: Record<string, number>;
}>(join(root, 'src', 'data', 'self-review.json'));
export const pageResults = optional<{ commit?: string; date: string; lcpMs: number; cls: number; tbtMs: number; performance: number; source: string }>(join(root, 'src', 'data', 'lighthouse.json'));
/** The public repository; PUBLIC_REPO_URL overrides it (a fork's own site). */
export const repoUrl: string = (import.meta.env.PUBLIC_REPO_URL as string | undefined) || DEFAULT_REPO_URL;
export const examplePrUrl = (import.meta.env.PUBLIC_EXAMPLE_PR_URL as string | undefined) || null;

export const STILLS = ['cap-start', 'cap-pixels', 'cap-dom', 'cap-a11y', 'cap-perf', 'cap-disagree', 'cap-pinned', 'boundary'] as const;
export function still(name: (typeof STILLS)[number]): { src: string; width: number; height: number; avif: string | null } | null {
  const manifest = optional<Record<string, { src: string; width: number; height: number; avif: string | null }>>(join(root, 'src', 'data', 'stills.json'));
  return manifest?.[name] ?? null;
}
