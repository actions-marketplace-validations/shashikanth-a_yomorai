import type { Box, DomSnapshot, Observation, RepoConfig } from '@yomorai/schemas';
import { finalizeObservations, matchNodes } from '@yomorai/analysis-dom';
import type { AnalysisContext, AnalysisGap, EvidenceRefs, ObservationDraft } from '@yomorai/analysis-dom';
import { diffRasters, rasteriseMask, toCss } from './diff.ts';
import type { PixelDiff } from './diff.ts';
import { area, coveredRatio, overlapArea, sameBox } from './geometry.ts';
import { collectMasks } from './masks.ts';
import type { MaskedRegion } from './masks.ts';
import { decodePng, encodePng } from './png.ts';
import type { Raster } from './png.ts';
import { structuralSignals } from './structural.ts';
import type { StructuralDraft } from './structural.ts';

/** `AnalysisConfig['visual']`: thresholds, masks and detector switch. */
export type VisualConfig = RepoConfig['analysis']['visual'];

export interface VisualCapture {
  /** Screenshot PNG bytes; null when capture failed. */
  png: Uint8Array | null;
  dom: DomSnapshot | null;
}

export interface CompareVisualInput {
  production: VisualCapture | null;
  /** Second production capture of the same checkpoint, to measure same-environment variance (CLASS-010). */
  productionSecondPass?: VisualCapture | null;
  preview: VisualCapture | null;
  config: VisualConfig;
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

export interface CompareVisualResult {
  observations: Observation[];
  /** Differing pixels over unmasked pixels; 0 when `comparable` is false. */
  diffRatio: number;
  diffMaskPng: Uint8Array | null;
  /** Bounding boxes of changed areas, CSS pixels. Empty when the ratio is within `ignoreRatio`. */
  regions: Box[];
  masked: MaskedRegion[];
  gaps: AnalysisGap[];
  /** False when the two screenshots could not be compared pixel by pixel. */
  comparable: boolean;
  note?: string;
}

/** Unexplained regions beyond this many are summarised in one observation instead of one each. */
const MAX_PIXEL_OBSERVATIONS = 30;

function decode(capture: VisualCapture | null | undefined, environment: 'production' | 'preview', label: string, gaps: AnalysisGap[]): Raster | null {
  if (!capture || !capture.png) {
    gaps.push({ kind: 'screenshot', environment, reason: `${label} screenshot is missing` });
    return null;
  }
  try {
    return decodePng(capture.png);
  } catch (error) {
    gaps.push({ kind: 'screenshot', environment, reason: `${label} screenshot could not be decoded: ${error instanceof Error ? error.message : String(error)}` });
    return null;
  }
}

const scaleOf = (raster: Raster | null, dom: DomSnapshot | null): number | null =>
  raster && dom && dom.viewport.width > 0 ? raster.width / dom.viewport.width : null;

/**
 * VISUAL-001..003: pixel comparison with masking, plus structural signals from
 * the two DOM snapshots. Missing input yields gaps, never observations.
 */
export function compareVisual(input: CompareVisualInput): CompareVisualResult {
  const { config } = input;
  const gaps: AnalysisGap[] = [];
  const notes: string[] = [];
  const prodDom = input.production?.dom ?? null;
  const prevDom = input.preview?.dom ?? null;
  const secondDom = input.productionSecondPass?.dom ?? null;

  const prod = decode(input.production, 'production', 'production', gaps);
  const prev = decode(input.preview, 'preview', 'preview', gaps);
  const second = input.productionSecondPass ? decode(input.productionSecondPass, 'production', 'second-pass production', gaps) : null;
  if (!prodDom) gaps.push({ kind: 'dom_snapshot', environment: 'production', reason: 'production DOM snapshot is missing; masks and structural signals are incomplete' });
  if (!prevDom) gaps.push({ kind: 'dom_snapshot', environment: 'preview', reason: 'preview DOM snapshot is missing; masks and structural signals are incomplete' });

  // --- masks (VISUAL-002)
  const prodMasks = prodDom ? collectMasks(prodDom, config) : null;
  const prevMasks = prevDom ? collectMasks(prevDom, config) : null;
  const secondMasks = secondDom ? collectMasks(secondDom, config) : null;
  const masked: MaskedRegion[] = [];
  for (const m of [...(prodMasks?.masked ?? []), ...(prevMasks?.masked ?? []), ...(secondMasks?.masked ?? [])]) {
    if (!masked.some((k) => k.selector === m.selector && k.reason === m.reason && sameBox(k.box, m.box))) masked.push(m);
  }
  masked.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x || (a.selector < b.selector ? -1 : a.selector > b.selector ? 1 : 0));
  const unsupported = [...new Set([...(prodMasks?.unsupportedSelectors ?? []), ...(prevMasks?.unsupportedSelectors ?? [])])];
  if (unsupported.length > 0) notes.push(`mask selectors outside the supported subset were not applied: ${unsupported.join(', ')}`);

  const prodScale = scaleOf(prod, prodDom) ?? scaleOf(prev, prevDom) ?? 1;
  const prevScale = scaleOf(prev, prevDom) ?? prodScale;
  if (prodScale !== prevScale) notes.push(`device scale differs: production ${prodScale}, preview ${prevScale}`);
  const scaled = (list: MaskedRegion[] | undefined, scale: number) => (list ?? []).map((m) => ({ box: m.box, scale }));
  const maskBoxes = [...scaled(prodMasks?.masked, prodScale), ...scaled(prevMasks?.masked, prevScale), ...scaled(secondMasks?.masked, prodScale)];
  const run = (a: Raster, b: Raster, scale: number): PixelDiff =>
    diffRasters(a, b, maskBoxes.length > 0 ? rasteriseMask(Math.max(a.width, b.width), Math.max(a.height, b.height), maskBoxes) : null, { threshold: config.pixelThreshold, scale });

  // --- pixels (VISUAL-001)
  const comparable = prod !== null && prev !== null;
  const drafts: ObservationDraft[] = [];
  let diff: PixelDiff | null = null;
  let regions: { box: Box; diffPixels: number }[] = [];
  let sizeBands: Box[] = [];
  if (prod && prev) {
    diff = run(prod, prev, prevScale);
    if (diff.diffRatio > config.ignoreRatio) regions = diff.regions.map((r) => ({ box: toCss(r.box, prevScale), diffPixels: r.diffPixels }));
    if (diff.padded) {
      const before = { width: prod.width / prodScale, height: prod.height / prodScale };
      const after = { width: prev.width / prevScale, height: prev.height / prevScale };
      const canvas = { width: diff.width / prevScale, height: diff.height / prevScale };
      const commonW = Math.min(before.width, after.width);
      const commonH = Math.min(before.height, after.height);
      sizeBands = [
        { x: 0, y: commonH, width: canvas.width, height: canvas.height - commonH },
        { x: commonW, y: 0, width: canvas.width - commonW, height: commonH },
      ].filter((b) => area(b) > 0);
      drafts.push({
        category: 'visual', kind: 'document_size_change', severityHint: 'low', position: { y: commonH, x: 0 },
        region: sizeBands[0] ?? null,
        summary: `Page size changed from ${before.width}×${before.height} to ${after.width}×${after.height} CSS pixels`,
        facts: {
          production: before, preview: after, dw: after.width - before.width, dh: after.height - before.height,
          paddedTo: canvas, productionDocument: prodDom?.document ?? null, previewDocument: prevDom?.document ?? null,
        },
        completeness: prodDom && prevDom ? 1 : 0.5,
      });
    }
  }

  // --- same-environment variance (CLASS-010)
  let selfRegions: Box[] = [];
  if (prod && second) selfRegions = run(prod, second, prodScale).regions.map((r) => toCss(r.box, prodScale));
  else if (!input.productionSecondPass) notes.push('no second production capture: same-environment variance was not measured');
  const selfVariant = (box: Box): boolean => area(box) > 0 && selfRegions.reduce((sum, s) => sum + overlapArea(box, s), 0) / area(box) > 0.5;

  // --- structure (VISUAL-003)
  let structural: StructuralDraft[] = [];
  if (prodDom && prevDom) {
    structural = structuralSignals(prodDom, prevDom, {
      shiftPx: config.shiftPx, maskedProduction: prodMasks?.maskedNodeIds, maskedPreview: prevMasks?.maskedNodeIds, match: matchNodes(prodDom, prevDom),
    });
    if (secondDom) {
      const noise = new Set(structuralSignals(prodDom, secondDom, {
        shiftPx: config.shiftPx, maskedProduction: prodMasks?.maskedNodeIds, maskedPreview: secondMasks?.maskedNodeIds,
      }).map((d) => `${d.kind}\u0000${d.selector ?? ''}`));
      for (const d of structural) {
        if (!noise.has(`${d.kind}\u0000${d.selector ?? ''}`)) continue;
        d.environmentalCause = 'self_variance';
        d.severityHint = 'info';
        d.facts = { ...d.facts, selfVariance: true };
      }
    }
  }

  // --- tie pixel regions to the structural observations that account for them.
  const explained = new Set<number>();
  const attached = new Map<StructuralDraft, Box[]>();
  regions.forEach((region, i) => {
    if (selfVariant(region.box)) return;
    if (sizeBands.some((band) => coveredRatio(region.box, band) >= 0.5)) { explained.add(i); return; }
    let best: { draft: StructuralDraft; size: number } | null = null;
    for (const draft of structural) {
      for (const box of draft.boxes) {
        if (coveredRatio(region.box, box) >= 0.5 && (!best || area(box) < best.size)) best = { draft, size: area(box) };
      }
    }
    if (!best) return;
    explained.add(i);
    attached.set(best.draft, [...(attached.get(best.draft) ?? []), region.box]);
  });
  for (const draft of structural) {
    const touching = regions.filter((r) => draft.boxes.some((b) => overlapArea(r.box, b) > 0)).map((r) => r.box);
    if (draft.needsPixelSupport && touching.length === 0) continue;
    const pixelRegions = attached.get(draft) ?? touching;
    const { boxes: _boxes, needsPixelSupport: _support, ...rest } = draft;
    drafts.push({
      ...rest,
      facts: { ...rest.facts, pixelRegions: pixelRegions.slice(0, 5), pixelRegionCount: pixelRegions.length },
      completeness: comparable ? 1 : 0.5,
    });
  }

  const pixelDraft = (box: Box, facts: Record<string, unknown>, noise: boolean): ObservationDraft => ({
    category: 'visual', kind: 'pixel_change', region: box,
    severityHint: noise ? 'info' : diff && area(box) * prevScale * prevScale >= 0.02 * diff.width * diff.height ? 'medium' : 'low',
    environmentalCause: noise ? 'self_variance' : null,
    summary: noise
      ? `Pixels differ at ${Math.round(box.x)},${Math.round(box.y)} (${Math.round(box.width)}×${Math.round(box.height)}); the same area also differs between two production captures`
      : `Pixels differ at ${Math.round(box.x)},${Math.round(box.y)} (${Math.round(box.width)}×${Math.round(box.height)}) with no structural difference accounting for it`,
    facts: { ...facts, diffRatio: diff?.diffRatio ?? null, selfVariance: noise },
    completeness: prodDom && prevDom ? 1 : 0.5,
  });
  const unexplained: { box: Box; diffPixels: number }[] = [];
  regions.forEach((region, i) => {
    if (selfVariant(region.box)) drafts.push(pixelDraft(region.box, { diffPixels: region.diffPixels }, true));
    else if (!explained.has(i)) unexplained.push(region);
  });
  const largest = [...unexplained].sort((a, b) => b.diffPixels - a.diffPixels).slice(0, MAX_PIXEL_OBSERVATIONS);
  for (const region of unexplained) {
    if (largest.includes(region)) drafts.push(pixelDraft(region.box, { diffPixels: region.diffPixels }, false));
  }
  const rest = unexplained.filter((r) => !largest.includes(r));
  if (rest.length > 0) {
    const x = Math.min(...rest.map((r) => r.box.x));
    const y = Math.min(...rest.map((r) => r.box.y));
    const bounds = { x, y, width: Math.max(...rest.map((r) => r.box.x + r.box.width)) - x, height: Math.max(...rest.map((r) => r.box.y + r.box.height)) - y };
    const draft = pixelDraft(bounds, { aggregated: true, regionCount: rest.length, diffPixels: rest.reduce((n, r) => n + r.diffPixels, 0) }, false);
    drafts.push({ ...draft, summary: `${rest.length} further small areas differ with no structural difference accounting for them` });
  }

  return {
    observations: finalizeObservations(drafts, input.context, input.evidence, input.idPrefix),
    diffRatio: diff?.diffRatio ?? 0,
    diffMaskPng: diff && diff.diffPixels > 0 ? encodePng({ width: diff.width, height: diff.height, data: diff.output }) : null,
    regions: regions.map((r) => r.box),
    masked,
    gaps,
    comparable,
    ...(notes.length > 0 ? { note: notes.join('; ') } : {}),
  };
}
