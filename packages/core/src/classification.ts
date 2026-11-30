import {
  SEVERITY_ORDER, severityAtLeast, type Classification, type ClassificationProposal, type Finding, type IntentRecord, type Observation,
  type RepoConfig, type ReviewReport, type Severity, type VisualDescription,
} from '@yomorai/schemas';

/**
 * The classification gate (CLASS-002..011). Modelled in
 * formal/classification/Classification.tla; `decide` below is the model's
 * `Decide` operator plus the evidence checks the model takes as given.
 *
 * A model's proposal is untrusted input. It can influence the outcome in
 * exactly two ways: by citing an intent item that deterministic checks accept
 * (-> intended_change), and by declining to judge (-> inconclusive). It can
 * never produce a confirmed regression, an environmental difference or a
 * high severity that the recorded evidence does not support, and it can
 * never lower a severity.
 */

export interface GateInput {
  observation: Observation;
  /** null when no model ran, its output was invalid, or its proposal was discarded. */
  proposal: ClassificationProposal | null;
  intent: IntentRecord | null;
  /** Ids of every evidence item stored for this review. */
  evidenceIds: ReadonlySet<string>;
  /**
   * Ids of every observation of this review. An explanation may mention these
   * (and its own observation); any other observation id it mentions is
   * invented. Omitted: only the proposal's own observation resolves.
   */
  observationIds?: ReadonlySet<string>;
  /** Whether production corresponds to the PR base (DEPLOY-004). */
  baseline: ReviewReport['baseline'];
  thresholds: Pick<RepoConfig['report'], 'minCompletenessForHigh' | 'minConfidenceForHigh'>;
}

export interface GateDecision {
  classification: Classification;
  severity: Severity;
  confidence: number;
  intentRef: string | 'none';
  /** The proposal as used; null if there was none or it was discarded. */
  acceptedProposal: ClassificationProposal | null;
  rules: string[];
}

const UNCHANGED_KINDS = new Set(['must_remain_unchanged', 'invariant']);

/** Both environments produced comparable evidence for this observation (the model's `complete`). */
export function evidenceComplete(o: Observation): boolean {
  return !o.previewOnly && o.completeness >= 1 && o.productionEvidence.length > 0 && o.previewEvidence.length > 0;
}

/** CLASS-008: a proposal may cite only evidence that is stored for this review. */
export function unresolvedReferences(refs: string[], evidenceIds: ReadonlySet<string>): string[] {
  return refs.filter((r) => !evidenceIds.has(r));
}

/** Evidence ids (`ev_…`) and observation ids (`O-001`, `OP-001`) as they appear in prose. */
const EVIDENCE_ID_IN_TEXT = /\bev_[0-9a-z]+\b/g;
const OBSERVATION_ID_IN_TEXT = /\bOP?-\d{3,}\b/g;

/**
 * CLASS-008: ids an explanation mentions in its text must resolve too, not
 * only the structured `evidenceRefs`. Otherwise a proposal with no refs could
 * still cite "console error ev_9" or "the same as O-007" that never existed.
 */
export function unresolvedCitations(
  text: string,
  scope: { evidenceIds: ReadonlySet<string>; observationIds: ReadonlySet<string> },
): string[] {
  const evidence = (text.match(EVIDENCE_ID_IN_TEXT) ?? []).filter((id) => !scope.evidenceIds.has(id));
  const observations = (text.match(OBSERVATION_ID_IN_TEXT) ?? []).filter((id) => !scope.observationIds.has(id));
  return [...new Set([...evidence, ...observations])];
}

function acceptedIntentRef(proposal: ClassificationProposal, o: Observation, intent: IntentRecord | null): { ok: true; id: string } | { ok: false; rule: string } {
  if (!proposal.intentRef) return { ok: false, rule: 'intended_without_intent_ref' };
  const item = intent?.items.find((i) => i.id === proposal.intentRef);
  if (!item) return { ok: false, rule: 'intent_ref_not_found' };
  // An item saying something must stay the same cannot justify a change.
  if (UNCHANGED_KINDS.has(item.kind)) return { ok: false, rule: 'intent_ref_is_invariant' };
  if (item.routes.length > 0 && !item.routes.includes(o.route)) return { ok: false, rule: 'intent_ref_route_mismatch' };
  if (item.categories.length > 0 && !item.categories.includes(o.category)) return { ok: false, rule: 'intent_ref_category_mismatch' };
  // Nor can any item justify a change the same intent explicitly says must not happen: an
  // invariant naming this category (and this route, or every route) outranks a broader item.
  const contradicted = intent?.items.some(
    (i) => UNCHANGED_KINDS.has(i.kind) && i.categories.includes(o.category) && (i.routes.length === 0 || i.routes.includes(o.route)),
  );
  if (contradicted) return { ok: false, rule: 'intent_ref_contradicted_by_invariant' };
  return { ok: true, id: item.id };
}

/**
 * A model may raise the deterministic severity by one step and may never lower
 * it. Otherwise text injected into a pull request or a page could talk a
 * regression down below the failing threshold.
 */
const capSeverity = (hint: Severity, proposed: Severity | null): Severity => {
  if (!proposed) return hint;
  const h = SEVERITY_ORDER.indexOf(hint);
  const p = SEVERITY_ORDER.indexOf(proposed);
  return SEVERITY_ORDER[Math.max(h, Math.min(h + 1, p))]!;
};

export function decide(input: GateInput): GateDecision {
  const { observation: o, intent } = input;
  const rules: string[] = [];
  let proposal = input.proposal;

  if (proposal && proposal.observationId !== o.id) {
    rules.push('proposal_for_other_observation');
    proposal = null;
  }
  if (proposal) {
    const observationIds = new Set([o.id, ...(input.observationIds ?? [])]);
    const missing = [
      ...unresolvedReferences(proposal.evidenceRefs, input.evidenceIds),
      ...unresolvedCitations(proposal.explanation + '\n' + proposal.recommendedAction, { evidenceIds: input.evidenceIds, observationIds }),
    ];
    if (missing.length) {
      // CLASS-008: the explanation claims something that was not collected. Decide without it.
      rules.push('unsupported_explanation');
      proposal = null;
    }
  } else if (!input.proposal) {
    rules.push('no_assessment');
  }

  const complete = evidenceComplete(o);
  // DEPLOY-004: production is not the PR's base, and the diff does not reach this route.
  const baselineUnexplained =
    input.baseline === 'differs_from_base' && !(intent?.affectedRoutes ?? []).some((r) => r.impact === 'direct' && r.path === o.route);

  let classification: Classification;
  let intentRef: string | 'none' = 'none';

  if (!complete) {
    // CLASS-003 / CLASS-004: without comparable evidence from both environments nothing can be asserted.
    classification = 'inconclusive';
    rules.push(o.previewOnly ? 'preview_only_no_baseline' : 'incomplete_evidence');
  } else if (o.environmentalCause) {
    // CLASS-009: only a recorded deterministic cause makes a difference environmental.
    classification = 'environmental_difference';
    rules.push('environmental_cause:' + o.environmentalCause);
  } else if (baselineUnexplained) {
    classification = 'inconclusive';
    rules.push('baseline_mismatch');
  } else {
    const ref = proposal?.classification === 'intended_change' ? acceptedIntentRef(proposal, o, intent) : null;
    if (ref?.ok) {
      classification = 'intended_change';
      intentRef = ref.id;
      rules.push('intent_ref_accepted');
    } else {
      if (ref && !ref.ok) rules.push(ref.rule);
      if (proposal?.classification === 'environmental_difference') rules.push('environmental_without_cause');
      if (o.deterministicFailure) {
        // CLASS-011: a deterministic failure with complete evidence and no accepted intent.
        classification = 'confirmed_regression';
        rules.push('deterministic_failure');
      } else if (!proposal || proposal.classification === 'inconclusive') {
        classification = 'inconclusive';
        if (proposal) rules.push('assessment_inconclusive');
      } else {
        classification = 'unintended_change';
        if (proposal.classification === 'confirmed_regression') rules.push('regression_without_deterministic_failure');
      }
    }
  }

  const agreed = proposal !== null && proposal.classification === classification;
  let confidence: number;
  if (agreed) confidence = proposal!.confidence;
  else if (classification === 'confirmed_regression' || classification === 'environmental_difference') confidence = 0.9;
  else if (proposal && classification === 'unintended_change') confidence = Math.min(proposal.confidence, 0.8);
  else confidence = 0.5;
  if (!complete) confidence = Math.min(confidence, 0.5);
  if (proposal && !agreed) rules.push('proposal_overridden:' + proposal.classification);

  let severity = capSeverity(o.severityHint, proposal?.severity ?? null);
  if (classification === 'intended_change' || classification === 'environmental_difference') {
    severity = 'info';
  } else if (severityAtLeast(severity, 'high') && (o.completeness < input.thresholds.minCompletenessForHigh || confidence < input.thresholds.minConfidenceForHigh)) {
    // CLASS-005: critical and high findings need stronger evidence.
    severity = 'medium';
    rules.push(o.completeness < input.thresholds.minCompletenessForHigh ? 'severity_lowered:evidence_completeness' : 'severity_lowered:confidence');
  }

  return { classification, severity, confidence, intentRef, acceptedProposal: proposal, rules };
}

/** VISUAL-005: keep only descriptions whose every evidence reference resolves and whose observation exists. */
export function validVisualDescriptions(
  descriptions: VisualDescription[],
  observationIds: ReadonlySet<string>,
  evidenceIds: ReadonlySet<string>,
): { valid: VisualDescription[]; rejected: { description: VisualDescription; reason: string }[] } {
  const valid: VisualDescription[] = [];
  const rejected: { description: VisualDescription; reason: string }[] = [];
  for (const d of descriptions) {
    if (!observationIds.has(d.observationId)) rejected.push({ description: d, reason: 'unknown_observation' });
    else if (
      unresolvedReferences(d.evidenceRefs, evidenceIds).length ||
      unresolvedCitations(d.description + '\n' + d.location + '\n' + (d.component ?? ''), { evidenceIds, observationIds }).length
    ) rejected.push({ description: d, reason: 'unresolved_evidence_reference' });
    else valid.push(d);
  }
  return { valid, rejected };
}

const DEFAULT_ACTIONS: Record<Classification, string> = {
  intended_change: 'No action needed; this matches the stated intent.',
  confirmed_regression: 'Fix before merging, or state in the pull request that this change is intended.',
  unintended_change: 'Check whether this change was meant; if so, describe it in the pull request.',
  environmental_difference: 'No action needed; this difference does not come from the pull request.',
  inconclusive: 'Review manually; the evidence does not support a conclusion.',
};

export interface AssessmentSource {
  model: string;
  promptVersion: string;
}

/** Assemble a finding, keeping the deterministic observation and the AI assessment apart (CLASS-001, CLASS-006). */
export function buildFinding(input: {
  id: string;
  observation: Observation;
  decision: GateDecision;
  originalProposal: ClassificationProposal | null;
  visualDescription: VisualDescription | null;
  source: AssessmentSource | null;
}): Finding {
  const { observation: o, decision: d } = input;
  const p = d.acceptedProposal;
  const assessment =
    input.source && (p || input.visualDescription)
      ? {
          explanation: p?.explanation ?? '',
          model: input.source.model,
          promptVersion: input.source.promptVersion,
          visualDescription: input.visualDescription?.description ?? null,
        }
      : null;
  return {
    id: input.id,
    category: o.category,
    classification: d.classification,
    severity: d.severity,
    confidence: d.confidence,
    route: o.route,
    viewport: o.viewport,
    component: o.component ?? input.visualDescription?.component ?? 'unknown',
    intentRef: d.intentRef,
    productionEvidence: o.productionEvidence,
    previewEvidence: o.previewEvidence,
    observation: o,
    assessment,
    explanation: o.summary,
    recommendedAction: p && p.classification === d.classification && p.recommendedAction ? p.recommendedAction : DEFAULT_ACTIONS[d.classification],
    evidenceCompleteness: o.completeness,
    environmentalCause: d.classification === 'environmental_difference' ? o.environmentalCause : null,
    gate: {
      proposed: input.originalProposal?.classification ?? null,
      proposedSeverity: input.originalProposal?.severity ?? null,
      decided: d.classification,
      decidedSeverity: d.severity,
      rules: d.rules,
    },
  };
}

/**
 * GH-001: the check conclusion. `failure` needs a regression or unintended
 * change at or above the threshold; partial evidence or unresolved findings at
 * that level make the result `neutral`, never `success`.
 */
export function conclude(findings: Finding[], opts: { failOn: Severity; partial: boolean }): ReviewReport['conclusion'] {
  const serious = findings.filter((f) => severityAtLeast(f.severity, opts.failOn));
  if (serious.some((f) => f.classification === 'confirmed_regression' || f.classification === 'unintended_change')) return 'failure';
  if (opts.partial || findings.some((f) => f.classification === 'inconclusive')) return 'neutral';
  return 'success';
}
