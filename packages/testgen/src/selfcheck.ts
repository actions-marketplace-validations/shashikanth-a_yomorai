/**
 * TESTGEN-003: a candidate is type-checked and run once against the preview
 * before it is offered. One that does not compile or does not pass is `invalid`
 * and carries the error.
 */
import type { BrowserProvider, ExecutionRequest } from '@yomorai/core';
import type { Scenario, TestCandidate, ViewportProfile } from '@yomorai/schemas';

export interface TypecheckResult {
  ok: boolean;
  errors: string[];
}
export type Typecheck = (code: string) => TypecheckResult | Promise<TypecheckResult>;

export interface SelfCheckInput {
  candidate: TestCandidate;
  browser: BrowserProvider;
  /** URL of the preview deployment. */
  baseUrl: string;
  viewport: ViewportProfile;
  allowedOrigins: string[];
  safeRequests: ExecutionRequest['safeRequests'];
  analysis: ExecutionRequest['analysis'];
  executionId: string;
  auth?: ExecutionRequest['auth'];
  signal?: AbortSignal;
}

const clip = (s: string, max = 500): string => (s.length > max ? s.slice(0, max - 1) + '…' : s);

/** The candidate's steps as a scenario the browser port can run. */
export function scenarioOf(candidate: TestCandidate): Scenario {
  return {
    id: candidate.scenarioId,
    name: candidate.name,
    route: candidate.route,
    viewport: candidate.preconditions.viewport,
    authProfile: candidate.preconditions.authProfile,
    sources: ['configured'],
    impact: 'configured',
    priority: 0,
    requires: [...candidate.preconditions.seedSets],
    steps: candidate.steps,
    removedInProduction: [],
    productionStopBefore: null,
    status: 'planned',
    notes: [],
  };
}

const failed = (candidate: TestCandidate, message: string): TestCandidate => ({ ...candidate, selfCheck: { status: 'failed', message: clip(message) }, state: 'invalid' });

/**
 * Re-runs the candidate's steps, including the assertions derived from what
 * was observed, against the preview. Returns the candidate with `selfCheck`
 * set; a failing candidate becomes `invalid`.
 */
export async function selfCheck(input: SelfCheckInput): Promise<TestCandidate> {
  const { candidate } = input;
  if (candidate.steps.length === 0) return failed(candidate, 'the candidate has no steps');
  try {
    const result = await input.browser.execute({
      executionId: input.executionId,
      environment: 'preview',
      baseUrl: input.baseUrl,
      scenario: scenarioOf(candidate),
      viewport: input.viewport,
      viewportName: candidate.preconditions.viewport,
      allowedOrigins: input.allowedOrigins,
      safeRequests: input.safeRequests,
      analysis: input.analysis,
      stopBefore: null,
      auth: input.auth ?? null,
      audits: { axe: false, focusOrder: false },
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if (result.authChallenge) return failed(candidate, `the preview asked for a ${result.authChallenge} challenge`);
    const bad = result.steps.steps.find((s) => s.outcome !== 'succeeded');
    if (bad) return failed(candidate, `step ${bad.index + 1} (${bad.action}) ended as ${bad.outcome}${bad.message ? ': ' + bad.message : ''}`);
    if (!result.steps.completed || result.steps.steps.length !== candidate.steps.length) {
      return failed(candidate, `the run did not complete: ${result.steps.steps.length} of ${candidate.steps.length} steps have a recorded outcome`);
    }
    return { ...candidate, selfCheck: { status: 'passed', message: `all ${candidate.steps.length} steps succeeded against the preview` } };
  } catch (error) {
    return failed(candidate, 'the run could not be executed: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * Type-check, then self-check. A candidate whose code does not compile is not
 * run: it is `invalid` with the compiler's first errors.
 */
export async function validateCandidate(input: SelfCheckInput & { typecheck?: Typecheck }): Promise<TestCandidate> {
  let note = '';
  if (input.typecheck) {
    let result: TypecheckResult;
    try {
      result = await input.typecheck(input.candidate.code);
    } catch (error) {
      result = { ok: false, errors: ['the type check could not run: ' + (error instanceof Error ? error.message : String(error))] };
    }
    if (!result.ok) {
      return {
        ...input.candidate,
        selfCheck: { status: 'not_run', message: clip('the generated code does not type-check: ' + (result.errors.slice(0, 3).join(' | ') || 'unknown error')) },
        state: 'invalid',
      };
    }
  } else note = ' (the code was not type-checked on this host)';
  const checked = await selfCheck(input);
  return note && checked.selfCheck.status === 'passed' ? { ...checked, selfCheck: { status: 'passed', message: clip(checked.selfCheck.message + note) } } : checked;
}
