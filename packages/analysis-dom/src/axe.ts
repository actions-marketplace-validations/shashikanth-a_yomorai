import type { AxeResult, Observation, Severity } from '@yomorai/schemas';
import { finalizeObservations } from './observation.ts';
import type { AnalysisContext, AnalysisGap, EvidenceRefs, ObservationDraft } from './observation.ts';

/** One failing node of one rule. */
export interface AxeViolationRef {
  ruleId: string;
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  target: string;
  help: string;
  helpUrl: string;
}

const SEVERITY: Record<string, Severity> = { critical: 'high', serious: 'high', moderate: 'medium', minor: 'low' };

function flatten(result: AxeResult): Map<string, AxeViolationRef> {
  const out = new Map<string, AxeViolationRef>();
  for (const v of result.violations) {
    for (const node of v.nodes) {
      const key = `${v.id}\u0000${node.target}`;
      if (!out.has(key)) out.set(key, { ruleId: v.id, impact: v.impact, target: node.target, help: v.help, helpUrl: v.helpUrl });
    }
  }
  return out;
}

const ordered = (refs: AxeViolationRef[]): AxeViolationRef[] => [...refs].sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : 0));

export interface CompareAxeInput {
  production: AxeResult | null;
  preview: AxeResult | null;
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

export interface CompareAxeResult {
  /** New violations (kind `axe_violation`) followed by resolved ones (kind `axe_violation_resolved`, info). */
  observations: Observation[];
  newViolations: AxeViolationRef[];
  resolvedViolations: AxeViolationRef[];
  persistingViolations: AxeViolationRef[];
  gaps: AnalysisGap[];
}

/**
 * DOM-003: violations new in preview, resolved in preview and present in both,
 * keyed by rule id and target selector. The raw audit results are cited as
 * evidence and are not altered.
 */
export function compareAxe(input: CompareAxeInput): CompareAxeResult {
  const { production, preview } = input;
  const gaps: AnalysisGap[] = [];
  if (!production) gaps.push({ kind: 'axe', environment: 'production', reason: 'production accessibility audit is missing' });
  if (!preview) gaps.push({ kind: 'axe', environment: 'preview', reason: 'preview accessibility audit is missing' });
  if (!production || !preview) return { observations: [], newViolations: [], resolvedViolations: [], persistingViolations: [], gaps };

  const before = flatten(production);
  const after = flatten(preview);
  const newViolations = ordered([...after].filter(([k]) => !before.has(k)).map(([, v]) => v));
  const resolvedViolations = ordered([...before].filter(([k]) => !after.has(k)).map(([, v]) => v));
  const persistingViolations = ordered([...after].filter(([k]) => before.has(k)).map(([, v]) => v));

  const drafts: ObservationDraft[] = [];
  let order = 0;
  for (const v of newViolations) {
    drafts.push({
      category: 'accessibility',
      kind: 'axe_violation',
      severityHint: SEVERITY[v.impact ?? 'moderate'] ?? 'medium',
      deterministicFailure: true,
      selector: v.target,
      position: { y: 0, x: order++ },
      summary: `New accessibility violation ${v.ruleId} (${v.impact ?? 'impact unknown'}) at ${v.target}: ${v.help}`,
      facts: { ...v, engine: preview.engine },
    });
  }
  for (const v of resolvedViolations) {
    drafts.push({
      category: 'accessibility',
      kind: 'axe_violation_resolved',
      severityHint: 'info',
      selector: v.target,
      position: { y: 1, x: order++ },
      summary: `Accessibility violation ${v.ruleId} at ${v.target} is present in production and absent in preview`,
      facts: { ...v, engine: production.engine },
    });
  }
  return {
    observations: finalizeObservations(drafts, input.context, input.evidence, input.idPrefix),
    newViolations,
    resolvedViolations,
    persistingViolations,
    gaps,
  };
}
