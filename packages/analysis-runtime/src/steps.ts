import type { Observation, RuntimeEvent, Scenario, ScenarioStep, StepOutcome, StepOutcomes, Target } from '@yomorai/schemas';
import { normalizeUrl } from './normalize.ts';
import { toObservations } from './observation.ts';
import type { AnalysisContext, AnalysisGap, EvidenceRefs, ObservationDraft } from './observation.ts';

const describeTarget = (t: Target | undefined): string | null => {
  if (!t) return null;
  if ('role' in t) return `role=${t.role}${t.name !== undefined ? `[name="${t.name}"]` : ''}`;
  if ('label' in t) return `label="${t.label}"`;
  if ('testId' in t) return `[data-testid="${t.testId}"]`;
  if ('placeholder' in t) return `placeholder="${t.placeholder}"`;
  if ('text' in t) return `text="${t.text}"`;
  return t.css;
};

const targetOf = (step: ScenarioStep | undefined): Target | undefined => {
  if (!step) return undefined;
  if (step.action === 'assert') return 'target' in step.expect ? step.expect.target : undefined;
  return 'target' in step ? step.target : undefined;
};

function describeStep(index: number, step: ScenarioStep | undefined, outcome: StepOutcome): string {
  const action = step?.action ?? outcome.action;
  const target = describeTarget(targetOf(step));
  if (step?.action === 'navigate') return `step ${index} (navigate to ${step.path})`;
  if (step?.action === 'assert') return `step ${index} (assert ${step.expect.kind}${target ? ` ${target}` : ''})`;
  return `step ${index} (${action}${target ? ` ${target}` : ''})`;
}

/** Path of a URL without origin, query or trailing slash. */
function pathOf(url: string): string {
  const path = url
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

const outcomeFacts = (o: StepOutcome): Record<string, unknown> => ({
  index: o.index,
  action: o.action,
  outcome: o.outcome,
  url: o.url,
  dialogOpen: o.dialogOpen,
  durationMs: o.durationMs,
  message: o.message ?? null,
});

/** The functional difference a step that fails only in preview amounts to (SCEN-006). */
function failureKind(step: ScenarioStep | undefined, outcome: StepOutcome): string {
  const action = step?.action ?? outcome.action;
  if (action === 'navigate') return 'broken_navigation';
  if (step?.action === 'assert') {
    switch (step.expect.kind) {
      case 'url':
        return 'broken_navigation';
      case 'dialog':
        return 'broken_modal';
      case 'visible':
      case 'text':
        return 'missing_content';
      default:
        return 'failed_interaction';
    }
  }
  if ((action === 'click' || action === 'hover' || action === 'check') && (outcome.outcome === 'element_not_found' || outcome.outcome === 'not_actionable')) return 'nonfunctional_control';
  return 'failed_interaction';
}

export interface CompareStepsInput {
  production: StepOutcomes | null;
  preview: StepOutcomes | null;
  scenario: Scenario;
  /**
   * Preview runtime events. A failed state-changing request at a preview-only
   * submit or click step is a submission failure even when the step itself
   * succeeded (SCEN-008).
   */
  previewRuntime?: RuntimeEvent[] | null;
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

const executed = (o: StepOutcome | undefined): o is StepOutcome => o !== undefined && o.outcome !== 'not_run' && o.outcome !== 'blocked';

/**
 * SCEN-006 and SCEN-008: compares step outcomes over the steps both
 * environments executed, and judges preview-only steps on their own outcome.
 */
export function compareSteps(input: CompareStepsInput): { observations: Observation[]; gaps: AnalysisGap[] } {
  const { production, preview, scenario } = input;
  const gaps: AnalysisGap[] = [];
  if (!production) gaps.push({ kind: 'step_outcomes', environment: 'production', reason: 'production step outcomes are missing' });
  if (!preview) gaps.push({ kind: 'step_outcomes', environment: 'preview', reason: 'preview step outcomes are missing' });
  if (!production || !preview) return { observations: [], gaps };

  const prodAt = new Map(production.steps.map((s) => [s.index, s]));
  const stop = production.stoppedBefore ?? scenario.productionStopBefore;
  const removed = new Set(scenario.removedInProduction);
  const plannedInProduction = (index: number): boolean => (stop === null || index < stop) && !removed.has(index);
  const drafts: ObservationDraft[] = [];

  for (const b of [...preview.steps].sort((x, y) => x.index - y.index)) {
    if (!executed(b)) continue;
    const step = scenario.steps[b.index];
    const label = describeStep(b.index, step, b);
    const selector = describeTarget(targetOf(step));
    const a = prodAt.get(b.index);

    if (!plannedInProduction(b.index)) {
      // Preview-only step: judged against the scenario's expectation, never against production.
      const action = step?.action ?? b.action;
      const submission = action === 'submit' || action === 'click';
      const failedRequest = submission
        ? (input.previewRuntime ?? []).find(
            (e) =>
              e.stepIndex === b.index &&
              e.blockedBy === undefined &&
              (e.type === 'http_error' || e.type === 'request_failed') &&
              (e.method === undefined || e.method.toUpperCase() !== 'GET' || (e.status ?? 0) >= 500),
          )
        : undefined;
      if (b.outcome === 'succeeded' && !failedRequest) continue;
      const why =
        b.outcome !== 'succeeded'
          ? `ended as ${b.outcome}${b.message ? ` (${b.message})` : ''}`
          : `sent a request that ${failedRequest?.status !== undefined ? `returned HTTP ${failedRequest.status}` : 'failed'}`;
      drafts.push({
        category: 'functional',
        kind: submission ? 'form_submission_failure' : 'preview_only_failure',
        severityHint: 'high',
        deterministicFailure: true,
        previewOnly: true,
        completeness: 0.5,
        selector,
        summary: `Preview-only ${label} ${why}; production did not run this step, so there is no production comparison`,
        facts: {
          stepIndex: b.index,
          step: step ?? null,
          preview: outcomeFacts(b),
          productionStoppedBefore: stop,
          removedInProduction: removed.has(b.index),
          ...(failedRequest
            ? {
                request: {
                  type: failedRequest.type,
                  status: failedRequest.status ?? null,
                  method: failedRequest.method ?? null,
                  path: normalizeUrl(failedRequest.url),
                  message: failedRequest.message,
                },
              }
            : {}),
        },
      });
      continue;
    }

    // Production was meant to run this step but has no usable outcome: nothing to compare with.
    if (!executed(a)) continue;
    const both = { stepIndex: b.index, step: step ?? null, production: outcomeFacts(a), preview: outcomeFacts(b) };
    const okA = a.outcome === 'succeeded';
    const okB = b.outcome === 'succeeded';

    if (okA && !okB) {
      const kind = failureKind(step, b);
      drafts.push({
        category: 'functional',
        kind,
        severityHint: 'high',
        deterministicFailure: true,
        selector,
        summary: `${label} succeeded in production and ended as ${b.outcome} in preview${b.message ? `: ${b.message}` : ''}`,
        facts: both,
      });
      continue;
    }
    if (!okA && okB) {
      drafts.push({
        category: 'functional',
        kind: 'resolved_interaction',
        severityHint: 'info',
        selector,
        summary: `${label} ended as ${a.outcome} in production and succeeded in preview`,
        facts: both,
      });
      continue;
    }
    if (!okA || !okB) continue;

    if (a.dialogOpen && !b.dialogOpen) {
      drafts.push({
        category: 'functional',
        kind: 'broken_modal',
        severityHint: 'high',
        deterministicFailure: true,
        selector,
        summary: `${label} leaves a dialog open in production and no dialog in preview`,
        facts: both,
      });
    } else if (!a.dialogOpen && b.dialogOpen) {
      drafts.push({
        category: 'functional',
        kind: 'unexpected_dialog',
        severityHint: 'medium',
        selector,
        summary: `${label} leaves a dialog open in preview and none in production`,
        facts: both,
      });
    }
    const pathA = pathOf(a.url);
    const pathB = pathOf(b.url);
    if (pathA !== pathB) {
      drafts.push({
        category: 'functional',
        kind: 'unexpected_redirect',
        severityHint: 'high',
        deterministicFailure: true,
        selector,
        summary: `After ${label} production is at ${pathA} and preview is at ${pathB}`,
        facts: { ...both, productionPath: pathA, previewPath: pathB },
      });
    }
  }

  // Steps production was meant to run and did not are a gap in the comparison, not a difference.
  const uncompared = preview.steps
    .filter((b) => executed(b) && plannedInProduction(b.index) && !executed(prodAt.get(b.index)))
    .map((b) => b.index)
    .sort((x, y) => x - y);
  if (uncompared.length > 0) {
    gaps.push({ kind: 'step_outcomes', environment: 'production', reason: `production has no outcome for step(s) ${uncompared.join(', ')} that preview executed` });
  }
  return { observations: toObservations(drafts, input.context, input.evidence, input.idPrefix), gaps };
}
