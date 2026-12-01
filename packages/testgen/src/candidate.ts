/**
 * Builds a test candidate from one scenario that was observed to work in the
 * preview deployment (TESTGEN-001, TESTGEN-002). Nothing is asserted that the
 * recorded step outcomes do not show.
 */
import type { IdGenerator } from '@yomorai/core';
import type { Scenario, ScenarioStep, StepOutcomes, Target, TestCandidate, ViewportProfile } from '@yomorai/schemas';
import { generatePlaywrightCode } from './codegen.ts';

const NOT_ELIGIBLE: ReadonlySet<string> = new Set(['failed', 'invalid', 'not_authorized', 'precondition_unavailable', 'skipped_limit', 'not_affected', 'per_route_limit', 'route_not_changed']);

export interface CandidateInput {
  scenario: Scenario;
  /** The step outcomes recorded for the preview run. */
  previewSteps: StepOutcomes;
  /** Preview evidence ids by `<checkpoint>:<kind>` (`RunRef.index`). */
  evidenceIndex: Record<string, string>;
  reviewId: string;
  ids: IdGenerator;
  /** Extra viewport profiles for the generated `test.use`. */
  viewports?: Record<string, ViewportProfile>;
  baseUrlEnv?: string;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const short = (s: string, max = 80): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
};

function describeTarget(t: Target): string {
  if ('role' in t) return `the ${short(t.role, 30)}${t.name === undefined ? '' : ` named "${short(t.name)}"`}`;
  if ('label' in t) return `the field labelled "${short(t.label)}"`;
  if ('testId' in t) return `the element with test id "${short(t.testId)}"`;
  if ('placeholder' in t) return `the field with placeholder "${short(t.placeholder)}"`;
  if ('text' in t) return `the text "${short(t.text)}"`;
  return `the element matching "${short(t.css)}"`;
}

function describeAssertion(step: Extract<ScenarioStep, { action: 'assert' }>): string {
  const e = step.expect;
  if (e.kind === 'visible') return `${describeTarget(e.target)} is visible`;
  if (e.kind === 'hidden') return `${describeTarget(e.target)} is hidden`;
  if (e.kind === 'text') return `${describeTarget(e.target)} contains "${short(e.contains)}"`;
  if (e.kind === 'url') return `the URL matches ${short(e.matches)}`;
  return `a dialog is ${e.open ? 'open' : 'closed'}`;
}

/** The path of the last observed URL, or null when it cannot be read. */
function finalPath(steps: StepOutcomes['steps']): string | null {
  const url = steps.at(-1)?.url;
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.pathname : null;
  } catch {
    return null;
  }
}

/** The preview evidence that backs the candidate: step outcomes, then the final screenshot and DOM snapshot. */
function evidenceFor(index: Record<string, string>): string[] {
  const outcomesKey = Object.keys(index).find((k) => k.endsWith(':step_outcomes'));
  if (!outcomesKey) return [];
  const checkpoint = outcomesKey.slice(0, -':step_outcomes'.length);
  const refs = [index[outcomesKey], index[checkpoint + ':screenshot'], index[checkpoint + ':dom_snapshot']];
  return [...new Set(refs.filter((r): r is string => typeof r === 'string' && r.length > 0))];
}

/**
 * Returns a candidate only when the preview run completed and every step
 * succeeded and the run's step outcomes are stored as evidence; otherwise null.
 */
export function candidateFrom(input: CandidateInput): TestCandidate | null {
  const { scenario, previewSteps } = input;
  if (NOT_ELIGIBLE.has(scenario.status)) return null;
  if (!previewSteps.completed || previewSteps.stoppedBefore !== null) return null;
  if (previewSteps.steps.length === 0 || previewSteps.steps.length !== scenario.steps.length) return null;
  if (!previewSteps.steps.every((s, i) => s.outcome === 'succeeded' && s.index === i && s.action === scenario.steps[i]?.action)) return null;
  const evidenceRefs = evidenceFor(input.evidenceIndex);
  if (evidenceRefs.length === 0) return null;

  // Observed end state, turned into assertions the scenario did not already make.
  const steps: ScenarioStep[] = [...scenario.steps];
  const observed: string[] = [];
  const path = finalPath(previewSteps.steps);
  if (path !== null) {
    observed.push(`the page is at ${path}`);
    steps.push({ action: 'assert', expect: { kind: 'url', matches: '^' + escapeRegExp(path) + '(?:\\?|$)' } });
  }
  const dialogSeen = previewSteps.steps.some((s) => s.dialogOpen);
  if (dialogSeen) {
    const open = previewSteps.steps.at(-1)!.dialogOpen;
    observed.push(open ? 'a dialog is open' : 'the dialog that opened is closed again');
    steps.push({ action: 'assert', expect: { kind: 'dialog', open } });
  }
  const asserted = scenario.steps.filter((s): s is Extract<ScenarioStep, { action: 'assert' }> => s.action === 'assert').map(describeAssertion);
  const interactions = scenario.steps.filter((s) => s.action !== 'assert' && s.action !== 'checkpoint').length;

  const outcomeParts = [...observed, ...asserted];
  const expectedOutcome =
    `After ${interactions} interaction step${interactions === 1 ? '' : 's'} in the preview, ` +
    (outcomeParts.length ? outcomeParts.join('; ') : 'every step completed without error') + '.';
  const name = short(scenario.name, 160) || `Scenario ${scenario.id}`;
  const preservedBehaviour =
    `"${name}" on ${short(scenario.route, 120)} at viewport ${scenario.viewport} completes all ${scenario.steps.length} step${scenario.steps.length === 1 ? '' : 's'}` +
    (observed.length ? ` and ends with ${observed.join(' and ')}` : '') + ', as observed in the preview deployment.';

  const draft = {
    id: input.ids.next('tc'),
    reviewId: input.reviewId,
    scenarioId: scenario.id,
    name,
    route: scenario.route,
    preconditions: { viewport: scenario.viewport, authProfile: scenario.authProfile, seedSets: [...scenario.requires] },
    steps,
    expectedOutcome,
    preservedBehaviour,
    evidenceRefs,
  };
  return {
    ...draft,
    code: generatePlaywrightCode(draft, { ...(input.baseUrlEnv ? { baseUrlEnv: input.baseUrlEnv } : {}), ...(input.viewports ? { viewports: input.viewports } : {}) }),
    selfCheck: { status: 'not_run', message: '' },
    state: 'proposed',
    decidedBy: null,
    decidedAt: null,
  };
}
