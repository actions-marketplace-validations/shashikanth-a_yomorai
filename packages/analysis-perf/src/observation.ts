import type { Box, Category, Environment, EnvironmentalCause, EvidenceKind, Observation, Severity } from '@yomorai/schemas';

/** Where an observation was made. Copied onto every observation. */
export interface AnalysisContext {
  route: string;
  viewport: string;
  scenarioId: string;
  checkpoint: string;
}

/** Evidence item IDs an analysis cites for its inputs. */
export interface EvidenceRefs {
  productionEvidence: string[];
  previewEvidence: string[];
}

/** Evidence an analysis needed but did not get. Never an observation (CLASS-004). */
export interface AnalysisGap {
  kind: EvidenceKind;
  environment: Environment;
  reason: string;
}

/** An observation before it is given an id and its context. Drafts keep the order they are given in. */
export interface ObservationDraft {
  category: Category;
  kind: string;
  summary: string;
  severityHint: Severity;
  selector?: string | null;
  region?: Box | null;
  facts?: Record<string, unknown>;
  deterministicFailure?: boolean;
  environmentalCause?: EnvironmentalCause | null;
  completeness?: number;
  previewOnly?: boolean;
}

/** Turns drafts, already in their final order, into observations with ids `<idPrefix>-<n>`. */
export function toObservations(drafts: ObservationDraft[], context: AnalysisContext, evidence: EvidenceRefs, idPrefix: string): Observation[] {
  return drafts.map((draft, n) => {
    const previewOnly = draft.previewOnly ?? false;
    return {
      id: `${idPrefix}-${n + 1}`,
      category: draft.category,
      kind: draft.kind,
      summary: draft.summary,
      route: context.route,
      viewport: context.viewport,
      scenarioId: context.scenarioId,
      checkpoint: context.checkpoint,
      component: null,
      selector: draft.selector ?? null,
      region: draft.region ?? null,
      facts: draft.facts ?? {},
      productionEvidence: previewOnly ? [] : [...evidence.productionEvidence],
      previewEvidence: [...evidence.previewEvidence],
      deterministicFailure: draft.deterministicFailure ?? false,
      environmentalCause: draft.environmentalCause ?? null,
      severityHint: draft.severityHint,
      completeness: draft.completeness ?? 1,
      previewOnly,
    };
  });
}
