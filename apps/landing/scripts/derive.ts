/**
 * Display derivatives of the exported evidence (LAND-003). Reads only what
 * build-evidence.ts exported (screenshots, the diff mask, DOM snapshots and
 * findings) and writes:
 *
 *   public/evidence/derived/scan-lit.png   the diff mask, each pixel coloured by the
 *                                          classification of the finding whose region holds it
 *                                          (smallest region wins), dilated by 1px for display
 *   public/evidence/derived/scan-glow.png  the same, blurred at half size (the glow)
 *   src/data/scan.json                     the finding tags the hero and the capture scene print
 *
 * and records each derived file, with its SHA-256 and sources, in provenance.json.
 *
 *   tsx scripts/derive.ts
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const dataDir = join(here, 'src', 'data');
const pub = join(here, 'public');
const outDir = join(pub, 'evidence', 'derived');
mkdirSync(outDir, { recursive: true });

type Cls = 'intended_change' | 'unintended_change' | 'confirmed_regression' | 'inconclusive' | 'environmental_difference';
interface Box { x: number; y: number; width: number; height: number }
interface Diff { id: string; kind: string; classification: Cls; summary: string; intentRef: string; selector: string | null; region: Box | null; productionBox: Box | null; previewBox: Box | null }
interface DomBox { id: number; t: string; r: string | null; n: string | null; b: number[]; i: number }
const specimen = JSON.parse(readFileSync(join(dataDir, 'specimen.json'), 'utf8')) as {
  textures: { production: string; preview: string; mask: string; width: number; height: number };
  preview: { dom: DomBox[] }; differences: Diff[];
};
const provenance = JSON.parse(readFileSync(join(dataDir, 'provenance.json'), 'utf8')) as {
  evidence: { file: string; evidenceId: string }[]; derived: { file: string; sha256: string; from: string[]; note?: string }[]; notes: string[];
};
const evId = (file: string) => provenance.evidence.find((e) => e.file === file)!.evidenceId;

// Display colours (linear 0..255, sRGB). Kept in step with the CSS tokens.
const COLOUR: Record<Cls, [number, number, number]> = {
  unintended_change: [255, 74, 28], confirmed_regression: [255, 74, 28],
  intended_change: [52, 227, 154], environmental_difference: [143, 163, 184], inconclusive: [242, 179, 61],
};

const mask = PNG.sync.read(readFileSync(join(pub, specimen.textures.mask)));
const W = mask.width, H = mask.height;

// Every finding owns its preview region and, when it moved, its production box too.
const owners = specimen.differences.flatMap((d) => [d.region, d.productionBox].filter(Boolean).map((b) => ({ d, b: b as Box, area: (b as Box).width * (b as Box).height })))
  .sort((a, b) => a.area - b.area);
const ownerAt = (x: number, y: number) => owners.find((o) => x >= o.b.x - 2 && x <= o.b.x + o.b.width + 2 && y >= o.b.y - 2 && y <= o.b.y + o.b.height + 2)?.d.classification ?? 'unintended_change';

const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && mask.data[(y * W + x) * 4 + 3]! > 0;
const lit = new PNG({ width: W, height: H });
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let hit = false;
  for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) hit = on(x + dx, y + dy);
  if (!hit) continue;
  const [r, g, b] = COLOUR[ownerAt(x, y)];
  const o = (y * W + x) * 4;
  lit.data[o] = r; lit.data[o + 1] = g; lit.data[o + 2] = b; lit.data[o + 3] = on(x, y) ? 255 : 150;
}

// Glow: half size, three box blurs (≈ gaussian), premultiplied so the colours do not darken at the edges.
const gw = W / 2, gh = H / 2;
let acc = new Float32Array(gw * gh * 4);
for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
  const o = (y * gw + x) * 4;
  for (let k = 0; k < 4; k++) {
    const sx = x * 2 + (k & 1), sy = y * 2 + (k >> 1);
    const i = (sy * W + sx) * 4; const a = lit.data[i + 3]! / 255;
    acc[o] += lit.data[i]! * a / 4; acc[o + 1] += lit.data[i + 1]! * a / 4; acc[o + 2] += lit.data[i + 2]! * a / 4; acc[o + 3] += a / 4;
  }
}
const blur = (src: Float32Array, r: number, horizontal: boolean) => {
  const dst = new Float32Array(src.length); const n = 2 * r + 1;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const s = [0, 0, 0, 0];
    for (let k = -r; k <= r; k++) {
      const xx = horizontal ? Math.min(gw - 1, Math.max(0, x + k)) : x, yy = horizontal ? y : Math.min(gh - 1, Math.max(0, y + k));
      const i = (yy * gw + xx) * 4; s[0] += src[i]!; s[1] += src[i + 1]!; s[2] += src[i + 2]!; s[3] += src[i + 3]!;
    }
    const o = (y * gw + x) * 4; dst[o] = s[0]! / n; dst[o + 1] = s[1]! / n; dst[o + 2] = s[2]! / n; dst[o + 3] = s[3]! / n;
  }
  return dst;
};
for (let i = 0; i < 3; i++) { acc = blur(acc, 6, true); acc = blur(acc, 6, false); }
const glow = new PNG({ width: gw, height: gh });
for (let i = 0; i < gw * gh; i++) {
  const a = acc[i * 4 + 3]!; const o = i * 4;
  const boost = Math.min(1, a * 2.6);
  if (a <= 0.0005) continue;
  glow.data[o] = Math.min(255, acc[o]! / a); glow.data[o + 1] = Math.min(255, acc[o + 1]! / a); glow.data[o + 2] = Math.min(255, acc[o + 2]! / a);
  glow.data[o + 3] = Math.round(255 * boost);
}

const write = (name: string, png: PNG) => { const b = PNG.sync.write(png); writeFileSync(join(outDir, name), b); return createHash('sha256').update(b).digest('hex'); };
const litSha = write('scan-lit.png', lit);
const glowSha = write('scan-glow.png', glow);

// The hero's scanned side, composed once here instead of in the browser: the preview darkened and
// desaturated, then the glow and the lit differences added with a screen blend.
const prev = PNG.sync.read(readFileSync(join(pub, specimen.textures.preview)));
const comp = new PNG({ width: W, height: H });
const screen = (a: number, b: number) => 255 - ((255 - a) * (255 - b)) / 255;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 4;
  const r = prev.data[o]!, g = prev.data[o + 1]!, b = prev.data[o + 2]!;
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  let c = [r, g, b].map((v) => (l + (v - l) * 0.5) * 0.34);
  const gi = ((y >> 1) * gw + (x >> 1)) * 4; const ga = (glow.data[gi + 3]! / 255) * 0.9;
  c = c.map((v, k) => screen(v, glow.data[gi + k]! * ga));
  const la = lit.data[o + 3]! / 255;
  c = c.map((v, k) => screen(v, lit.data[o + k]! * la));
  comp.data[o] = c[0]!; comp.data[o + 1] = c[1]!; comp.data[o + 2] = c[2]!; comp.data[o + 3] = 255;
}
const compSha = write('scan-preview.png', comp);

// ---- Tags: one per element that changed, printed from the findings.
const GLYPH: Record<Cls, string> = { unintended_change: '▲', confirmed_regression: '■', intended_change: '●', environmental_difference: '≈', inconclusive: '◌' };
const KIND: Record<string, string> = { layout_shift: 'layout shift', overlay: 'overlay', spacing_change: 'spacing', size_change: 'size', text_change: 'text', colour_change: 'colour' };
const quoted = (s: string) => /"([^"]+)"/.exec(s)?.[1] ?? null;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const intersects = (a: Box, b: number[]) => a.x < b[0]! + b[2]! && a.x + a.width > b[0]! && a.y < b[1]! + b[3]! && a.y + a.height > b[1]!;
function text(d: Diff): string {
  const name = quoted(d.summary);
  switch (d.kind) {
    case 'overlay': {
      const covered = specimen.preview.dom.filter((n) => n.i && n.n && d.region && intersects(d.region, n.b) && n.n !== name).map((n) => `“${n.n}”`);
      return `“${clip(name ?? d.selector ?? '', 18)}” covers ${covered.join(', ') || 'a control'}`;
    }
    case 'spacing_change': { const m = /(padding|margin)-\w+ ([\d.]+px) → ([\d.]+px)/.exec(d.summary); const el = /<(\w+)>/.exec(d.summary)?.[1]; return m ? `${el ? `<${el}>` : `“${name}”`} ${m[1]} ${m[2]} → ${m[3]}` : clip(d.summary, 48); }
    case 'text_change': { const m = /from "([^"]+)" to "([^"]+)"/.exec(d.summary); return m ? `clock ${m[1]} → ${m[2]}` : clip(d.summary, 48); }
    default: { const s = d.summary.replace(/^region /, '').replace(/"([^"]+)"/, '“$1”'); return clip(s.startsWith('<div>') && d.selector?.includes('footer') ? '<footer> ' + s : s, 48); }
  }
}
// One tag per changed element: the most telling finding of each.
const PRIORITY = ['overlay', 'layout_shift', 'spacing_change', 'text_change', 'size_change'];
const groups = new Map<string, Diff[]>();
for (const d of specimen.differences) { if (!d.region) continue; const k = d.selector ?? d.id; groups.set(k, [...(groups.get(k) ?? []), d]); }
const tags = [...groups.values()].map((list) => {
  const d = [...list].sort((a, b) => (a.classification === 'intended_change' && a.kind === 'spacing_change' ? -1 : 0) - (b.classification === 'intended_change' && b.kind === 'spacing_change' ? -1 : 0) || PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind))[0]!;
  const r = d.region!;
  const box = { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, H - r.y) };
  return {
    id: d.id, ids: list.map((x) => x.id), classification: d.classification, glyph: GLYPH[d.classification],
    head: `${d.id} · ${KIND[d.kind] ?? d.kind.replace(/_/g, ' ')}${d.classification === 'intended_change' ? ` · intended${d.intentRef !== 'none' ? ' (' + d.intentRef + ')' : ''}` : d.classification === 'environmental_difference' ? ' · environmental' : ''}`,
    text: text(d), box, from: d.productionBox ?? null,
  };
});
writeFileSync(join(dataDir, 'scan.json'), JSON.stringify({ lit: 'evidence/derived/scan-lit.png', glow: 'evidence/derived/scan-glow.png', scanned: 'evidence/derived/scan-preview.png', glowScale: 2, tags }, null, 1));

// ---- Provenance.
const from = [evId(specimen.textures.mask)];
const derived = provenance.derived.filter((d) => !d.file.startsWith('evidence/derived/'));
derived.push(
  { file: 'evidence/derived/scan-lit.png', sha256: litSha, from, note: 'diff mask, coloured by the classification of the finding whose region holds each pixel, dilated by 1px for display' },
  { file: 'evidence/derived/scan-glow.png', sha256: glowSha, from, note: 'scan-lit.png at half size, blurred: the glow drawn around differences' },
  { file: 'evidence/derived/scan-preview.png', sha256: compSha, from: [evId(specimen.textures.preview), ...from], note: 'the preview screenshot darkened and desaturated, with scan-glow.png and scan-lit.png screen-blended over it: the scanned side of the hero' },
);
provenance.derived = derived;
const note = 'Files under evidence/derived/ are display derivatives of the exported evidence made by apps/landing/scripts/derive.ts (colour, dilation, blur); each lists its sources.';
if (!provenance.notes.includes(note)) provenance.notes.push(note);
for (const p of [join(dataDir, 'provenance.json'), join(pub, 'evidence', 'provenance.json')]) writeFileSync(p, JSON.stringify(provenance, null, 1));
console.warn('derived', 'scan-lit.png', 'scan-glow.png', tags.length, 'tags:', tags.map((t) => `${t.id} ${t.text}`).join(' | '));
