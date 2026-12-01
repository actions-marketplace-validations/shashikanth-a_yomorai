import { describe, expect, it } from 'vitest';
import { Observation } from '@yomorai/schemas';
import type { ScenarioStep } from '@yomorai/schemas';
import { compareSteps } from './steps.ts';
import { CONTEXT, EVIDENCE, event, outcomes, scenario } from './testing.ts';

const PROD = 'https://app.example.com';
const PREV = 'https://pr-7.preview.example.com';
const common = { context: CONTEXT, evidence: EVIDENCE, idPrefix: 'fn' };
const filters: ScenarioStep = { action: 'click', target: { role: 'button', name: 'Open filters' } };
const nav: ScenarioStep = { action: 'navigate', path: '/products' };

describe('compareSteps', () => {
  it('[SCEN-006] reports nothing when both environments behave the same', () => {
    const steps = [{ action: 'navigate' }, { action: 'click', dialogOpen: true }];
    const r = compareSteps({ production: outcomes(PROD, steps), preview: outcomes(PREV, steps), scenario: scenario([nav, filters]), ...common });
    expect(r).toEqual({ observations: [], gaps: [] });
  });

  it('[SCEN-006] reports a dialog that opens in production and not in preview as broken_modal with both outcomes', () => {
    const r = compareSteps({
      production: outcomes(PROD, [{ action: 'navigate' }, { action: 'click', dialogOpen: true }]),
      preview: outcomes(PREV, [{ action: 'navigate' }, { action: 'click', dialogOpen: false }]),
      scenario: scenario([nav, filters]),
      ...common,
    });
    expect(r.observations.map((o) => o.kind)).toEqual(['broken_modal']);
    const o = r.observations[0]!;
    expect(o).toMatchObject({ id: 'fn-1', category: 'functional', deterministicFailure: true, selector: 'role=button[name="Open filters"]', completeness: 1, previewOnly: false });
    expect(o.facts).toMatchObject({ stepIndex: 1, production: { dialogOpen: true, outcome: 'succeeded' }, preview: { dialogOpen: false, outcome: 'succeeded' } });
    expect(Observation.parse(o)).toEqual(o);
  });

  it('[SCEN-006] maps a step failing only in preview to the kind of functional difference', () => {
    const cases: [ScenarioStep, string, string][] = [
      [nav, 'timed_out', 'broken_navigation'],
      [{ action: 'assert', expect: { kind: 'url', matches: '/products' } }, 'assertion_failed', 'broken_navigation'],
      [filters, 'element_not_found', 'nonfunctional_control'],
      [{ action: 'hover', target: { text: 'Menu' } }, 'not_actionable', 'nonfunctional_control'],
      [filters, 'timed_out', 'failed_interaction'],
      [{ action: 'assert', expect: { kind: 'dialog', open: true } }, 'assertion_failed', 'broken_modal'],
      [{ action: 'assert', expect: { kind: 'visible', target: { testId: 'total' } } }, 'assertion_failed', 'missing_content'],
      [{ action: 'assert', expect: { kind: 'text', target: { css: '.total' }, contains: 'Total' } }, 'assertion_failed', 'missing_content'],
      [{ action: 'type', target: { label: 'Email' }, text: 'a@example.com', clear: true }, 'element_not_found', 'failed_interaction'],
    ];
    for (const [step, outcome, kind] of cases) {
      const r = compareSteps({
        production: outcomes(PROD, [{ action: step.action }]),
        preview: outcomes(PREV, [{ action: step.action, outcome: outcome as 'timed_out' }]),
        scenario: scenario([step]),
        ...common,
      });
      expect(
        r.observations.map((o) => [o.kind, o.deterministicFailure]),
        `${step.action} ${outcome}`,
      ).toEqual([[kind, true]]);
    }
  });

  it('[SCEN-006] reports a different path after the same step as unexpected_redirect, ignoring the origin', () => {
    const r = compareSteps({
      production: outcomes(PROD, [{ action: 'click', url: `${PROD}/account?tab=1` }]),
      preview: outcomes(PREV, [{ action: 'click', url: `${PREV}/login?next=%2Faccount` }]),
      scenario: scenario([{ action: 'click', target: { role: 'link', name: 'Account' } }]),
      ...common,
    });
    expect(r.observations.map((o) => o.kind)).toEqual(['unexpected_redirect']);
    expect(r.observations[0]!.facts).toMatchObject({ productionPath: '/account', previewPath: '/login' });
  });

  it('[SCEN-006] does not report a step that fails the same way in both environments', () => {
    const steps = [{ action: 'click', outcome: 'element_not_found' as const }];
    expect(compareSteps({ production: outcomes(PROD, steps), preview: outcomes(PREV, steps), scenario: scenario([filters]), ...common }).observations).toEqual([]);
  });

  const contact: ScenarioStep[] = [
    { action: 'navigate', path: '/contact' },
    { action: 'type', target: { label: 'Message' }, text: 'Hello', clear: true },
    { action: 'submit', target: { role: 'button', name: 'Send message' } },
    { action: 'assert', expect: { kind: 'text', target: { role: 'status' }, contains: 'Thanks' } },
  ];
  const contactScenario = scenario(contact, { productionStopBefore: 2 });
  const prodRun = outcomes(PROD, [{ action: 'navigate' }, { action: 'type' }], 2);

  it('[SCEN-008] compares only the steps both environments executed', () => {
    const r = compareSteps({
      production: prodRun,
      preview: outcomes(PREV, [{ action: 'navigate' }, { action: 'type' }, { action: 'submit' }, { action: 'assert' }]),
      scenario: contactScenario,
      ...common,
    });
    expect(r).toEqual({ observations: [], gaps: [] });
  });

  it('[SCEN-008] reports a failing preview-only submission as form_submission_failure with no production comparison', () => {
    const r = compareSteps({
      production: prodRun,
      preview: outcomes(PREV, [{ action: 'navigate' }, { action: 'type' }, { action: 'submit', outcome: 'error', message: 'HTTP 500' }, { action: 'assert', outcome: 'not_run' }]),
      scenario: contactScenario,
      ...common,
    });
    expect(r.observations.map((o) => o.kind)).toEqual(['form_submission_failure']);
    const o = r.observations[0]!;
    expect(o).toMatchObject({ previewOnly: true, productionEvidence: [], previewEvidence: ['rt-prev-1'], deterministicFailure: true });
    expect(o.completeness).toBeLessThan(1);
    expect(o.summary).toContain('no production comparison');
    expect(Observation.parse(o)).toEqual(o);
  });

  it('[SCEN-008] reports a preview-only submission whose request returned HTTP 500 even though the step succeeded', () => {
    const preview = outcomes(PREV, [{ action: 'navigate' }, { action: 'type' }, { action: 'submit' }, { action: 'assert', outcome: 'assertion_failed' }]);
    const previewRuntime = [event({ type: 'http_error', message: 'POST /api/contact 500', status: 500, method: 'POST', url: `${PREV}/api/contact`, stepIndex: 2 })];
    const r = compareSteps({ production: prodRun, preview, previewRuntime, scenario: contactScenario, ...common });
    expect(r.observations.map((o) => [o.kind, o.previewOnly])).toEqual([
      ['form_submission_failure', true],
      ['preview_only_failure', true],
    ]);
    expect(r.observations[0]!.facts.request).toMatchObject({ status: 500, method: 'POST', path: '/api/contact' });
  });

  it('[CLASS-004] returns a gap and no observation when one environment has no step outcomes', () => {
    const r = compareSteps({ production: null, preview: outcomes(PREV, [{ action: 'click', outcome: 'timed_out' }]), scenario: scenario([filters]), ...common });
    expect(r.observations).toEqual([]);
    expect(r.gaps).toEqual([{ kind: 'step_outcomes', environment: 'production', reason: expect.any(String) }]);
  });

  it('[CLASS-004] records a gap, not a difference, for a step production was meant to run and did not', () => {
    const r = compareSteps({
      production: outcomes(PROD, [{ action: 'navigate' }, { action: 'click', outcome: 'not_run' }]),
      preview: outcomes(PREV, [{ action: 'navigate' }, { action: 'click', outcome: 'timed_out' }]),
      scenario: scenario([nav, filters]),
      ...common,
    });
    expect(r.observations).toEqual([]);
    expect(r.gaps).toHaveLength(1);
  });
});
