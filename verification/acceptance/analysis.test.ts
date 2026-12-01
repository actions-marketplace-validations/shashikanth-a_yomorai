/**
 * Acceptance scenarios for the deterministic analyses, taken from the spec
 * deltas of visual-analysis, dom-accessibility-analysis, performance-analysis,
 * runtime-analysis, scenario-planning and finding-classification.
 */
import { describe, expect, it } from 'vitest';
import { Box as BoxSchema, Observation, PerfComparison } from '@yomorai/schemas';
import type { AxeResult, Box, ScenarioStep } from '@yomorai/schemas';
import { compareAxTree, compareAxe, compareDom, matchNodes } from '@yomorai/analysis-dom';
import { comparePerformance } from '@yomorai/analysis-perf';
import { compareRuntime, compareSteps } from '@yomorai/analysis-runtime';
import { compareVisual } from '@yomorai/analysis-visual';
import { axTree, snapshot } from '../../packages/analysis-dom/src/testing.ts';
import type { NodeSpec } from '../../packages/analysis-dom/src/testing.ts';
import { THRESHOLDS, measurement } from '../../packages/analysis-perf/src/testing.ts';
import { event, outcomes, scenario } from '../../packages/analysis-runtime/src/testing.ts';
import { BLUE, RED, png, visualConfig } from '../../packages/analysis-visual/src/testing.ts';

const context = { route: '/checkout', viewport: 'desktop-1440', scenarioId: 'sc-checkout', checkpoint: 'final' };
const evidence = { productionEvidence: ['ev-prod-1'], previewEvidence: ['ev-prev-1'] };
const W = 400;
const H = 300;

/** Every observation any scenario below returns must be a valid `Observation` with a stable id. */
const keep = <T extends { observations: Observation[] }>(result: T): T => {
  for (const o of result.observations) {
    expect(Observation.parse(o)).toEqual(o);
    expect(o.id).toMatch(/^[a-z]+-\d+$/);
  }
  return result;
};

const body: NodeSpec = { tag: 'body', path: 'body', box: { x: 0, y: 0, width: W, height: H } };
const payBox = (y: number): Box => ({ x: 40, y, width: 120, height: 40 });
const pay = (y: number): NodeSpec => ({ tag: 'button', attrs: { id: 'pay' }, role: 'button', name: 'Pay now', text: 'Pay now', interactive: true, box: payBox(y), path: 'body/button[1]' });
const signIn: NodeSpec = { tag: 'button', role: 'button', name: 'Sign in', text: 'Sign in', interactive: true, box: { x: 280, y: 10, width: 80, height: 30 }, path: 'body/header[1]/button[1]' };
const visual = (production: { png: Uint8Array | null; dom: NodeSpec[] }, preview: { png: Uint8Array | null; dom: NodeSpec[] }, config = visualConfig()) =>
  keep(
    compareVisual({
      production: { png: production.png, dom: snapshot([body, ...production.dom]) },
      preview: { png: preview.png, dom: snapshot([body, ...preview.dom]) },
      config,
      context,
      evidence,
      idPrefix: 'vis',
    }),
  );

describe('visual analysis', () => {
  it('[VISUAL-001] identical renders give a diff ratio of 0 and no visual difference', () => {
    const shot = png(W, H, [{ box: payBox(100), colour: BLUE }]);
    const r = visual({ png: shot, dom: [pay(100)] }, { png: shot, dom: [pay(100)] });
    expect(r.diffRatio).toBe(0);
    expect(r.observations).toEqual([]);
    expect(r.regions).toEqual([]);
    expect(r.comparable).toBe(true);
  });

  it('[VISUAL-002] a footer clock is masked, excluded from the diff ratio and listed as masked', () => {
    const clock: Box = { x: 20, y: 260, width: 140, height: 20 };
    const footer = (text: string): NodeSpec => ({ tag: 'span', attrs: { class: 'clock' }, text, box: clock, path: 'body/footer[1]/span[1]' });
    const r = visual(
      { png: png(W, H, [{ box: clock, colour: BLUE }]), dom: [footer('Server time 10:41:07')] },
      { png: png(W, H, [{ box: clock, colour: RED }]), dom: [footer('Server time 10:42:31')] },
    );
    expect(r.diffRatio).toBe(0);
    expect(r.observations).toEqual([]);
    expect(r.masked).toEqual([{ selector: 'body/footer[1]/span[1]', reason: 'dynamic content: text looks like a clock time', box: clock }]);
    for (const m of r.masked) expect(BoxSchema.parse(m.box)).toEqual(m.box);
  });

  it('[VISUAL-003] a button that moved 24px down is a layout shift with both boxes and its selector', () => {
    const r = visual({ png: png(W, H, [{ box: payBox(100), colour: BLUE }]), dom: [pay(100)] }, { png: png(W, H, [{ box: payBox(124), colour: BLUE }]), dom: [pay(124)] });
    expect(r.observations.map((o) => o.kind)).toEqual(['layout_shift']);
    expect(r.observations[0]).toMatchObject({
      category: 'visual',
      selector: 'button#pay',
      region: payBox(124),
      deterministicFailure: false,
      environmentalCause: null,
      completeness: 1,
      facts: { productionBox: payBox(100), previewBox: payBox(124), dx: 0, dy: 24, selector: 'button#pay' },
    });
    expect(r.diffRatio).toBeGreaterThan(0);
    expect(r.diffMask!()).toBeInstanceOf(Uint8Array);
  });

  it('[CLASS-004] a failed preview screenshot is an evidence gap and no visual finding', () => {
    const r = visual({ png: png(W, H), dom: [pay(100)] }, { png: null, dom: [pay(100)] });
    expect(r.observations).toEqual([]);
    expect(r.comparable).toBe(false);
    expect(r.gaps).toEqual([{ kind: 'screenshot', environment: 'preview', reason: 'preview screenshot is missing' }]);
  });

  it('[CLASS-009] a different seeded user name under identical structure has cause data_only', () => {
    const name: Box = { x: 240, y: 10, width: 120, height: 20 };
    const user = (text: string): NodeSpec => ({ tag: 'span', attrs: { 'data-testid': 'user-name' }, text, box: name, path: 'body/header[1]/span[1]' });
    const r = visual(
      { png: png(W, H, [{ box: { ...name, width: 50 }, colour: BLUE }]), dom: [user('Alice')] },
      { png: png(W, H, [{ box: { ...name, width: 110 }, colour: BLUE }]), dom: [user('Bartholomew')] },
    );
    expect(r.observations.map((o) => [o.kind, o.environmentalCause])).toEqual([['text_change', 'data_only']]);
    const dom = keep(compareDom({ production: snapshot([body, user('Alice')]), preview: snapshot([body, user('Bartholomew')]), context, evidence, idPrefix: 'dom' }));
    expect(dom.observations.map((o) => [o.kind, o.environmentalCause])).toEqual([['text_change', 'data_only']]);
  });

  it('[CLASS-010] a banner that differs between two production captures has cause self_variance', () => {
    const banner: Box = { x: 0, y: 0, width: W, height: 50 };
    const r = keep(
      compareVisual({
        production: { png: png(W, H, [{ box: banner, colour: BLUE }]), dom: snapshot([body]) },
        productionSecondPass: { png: png(W, H, [{ box: banner, colour: RED }]), dom: snapshot([body]) },
        preview: { png: png(W, H, [{ box: banner, colour: [20, 160, 60] }]), dom: snapshot([body]) },
        config: visualConfig(),
        context,
        evidence,
        idPrefix: 'vis',
      }),
    );
    expect(r.observations.map((o) => [o.kind, o.environmentalCause, o.severityHint])).toEqual([['pixel_change', 'self_variance', 'info']]);
  });
});

describe('DOM and accessibility analysis', () => {
  it('[DOM-001] a "Sign in" button absent in preview is a missing_control with the production element', () => {
    const r = keep(compareDom({ production: snapshot([body, signIn, pay(100)]), preview: snapshot([body, pay(100)]), context, evidence, idPrefix: 'dom' }));
    expect(r.observations.map((o) => o.kind)).toEqual(['missing_control']);
    expect(r.observations[0]).toMatchObject({
      id: 'dom-1',
      category: 'dom',
      productionEvidence: ['ev-prod-1'],
      region: signIn.box,
      facts: { production: { tag: 'button', role: 'button', name: 'Sign in', path: 'body/header[1]/button[1]' } },
    });
  });

  it('[DOM-002] an icon button whose name goes from "Close dialog" to empty is a broken_accessible_name with both nodes', () => {
    const close = (name: string): NodeSpec => ({ tag: 'button', role: 'button', name, interactive: true, attrs: name ? { 'aria-label': name } : {}, path: 'body/dialog[1]/button[1]' });
    const production = snapshot([body, close('Close dialog')]);
    const preview = snapshot([body, close('')]);
    const r = keep(
      compareAxTree({
        production: axTree([
          { id: 'p1', role: 'RootWebArea', name: 'Checkout' },
          { id: 'p2', role: 'button', name: 'Close dialog', focusable: true, domId: 1 },
        ]),
        preview: axTree([
          { id: 'q1', role: 'RootWebArea', name: 'Checkout' },
          { id: 'q2', role: 'button', name: '', focusable: true, domId: 1 },
        ]),
        domPairs: matchNodes(production, preview).pairs,
        context,
        evidence,
        idPrefix: 'ax',
      }),
    );
    expect(r.observations.map((o) => o.kind)).toEqual(['broken_accessible_name']);
    expect(r.observations[0]).toMatchObject({
      category: 'accessibility',
      deterministicFailure: true,
      facts: { production: { id: 'p2', role: 'button', name: 'Close dialog' }, preview: { id: 'q2', role: 'button', name: '' } },
    });
  });

  it('[DOM-003] a color-contrast violation only in preview is a new violation with rule, impact and target', () => {
    const result = (violations: AxeResult['violations']): AxeResult => ({ engine: 'axe-core 4.14.1', violations, incomplete: 0, passes: 42 });
    const label = {
      id: 'label',
      impact: 'serious' as const,
      help: 'Form elements must have labels',
      helpUrl: 'https://example.com/label',
      nodes: [{ target: '#coupon', html: '<input id="coupon">', failureSummary: '' }],
    };
    const contrast = {
      id: 'color-contrast',
      impact: 'serious' as const,
      help: 'Elements must meet minimum color contrast ratio thresholds',
      helpUrl: 'https://example.com/color-contrast',
      nodes: [{ target: '.price', html: '<span class="price">', failureSummary: '' }],
    };
    const r = keep(compareAxe({ production: result([label]), preview: result([label, contrast]), context, evidence, idPrefix: 'axe' }));
    expect(r.newViolations).toEqual([{ ruleId: 'color-contrast', impact: 'serious', target: '.price', help: contrast.help, helpUrl: contrast.helpUrl }]);
    expect(r.resolvedViolations).toEqual([]);
    expect(r.persistingViolations.map((v) => v.ruleId)).toEqual(['label']);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({
      kind: 'axe_violation',
      deterministicFailure: true,
      severityHint: 'high',
      selector: '.price',
      previewEvidence: ['ev-prev-1'],
      facts: { ruleId: 'color-contrast', impact: 'serious', target: '.price', helpUrl: contrast.helpUrl },
    });
  });
});

describe('performance analysis', () => {
  const perf = (production: Parameters<typeof comparePerformance>[0]['production'], preview: Parameters<typeof comparePerformance>[0]['preview']) => {
    const r = keep(comparePerformance({ production, preview, route: '/pricing', thresholds: THRESHOLDS, context: { ...context, route: '/pricing' }, evidence, idPrefix: 'perf' }));
    expect(PerfComparison.parse(r.comparison)).toEqual(r.comparison);
    return r;
  };
  const metric = (r: ReturnType<typeof perf>, name: string) => r.comparison.metrics.find((m) => m.metric === name)!;

  it('[PERF-003] a median LCP 80ms slower with a 300ms run spread is within_noise and no regression', () => {
    const r = perf(measurement({ lcp: [1700, 1750, 1800, 1900, 2000] }, {}, 5), measurement({ lcp: [1780, 1830, 1880, 2080, 2180] }));
    expect(metric(r, 'lcp')).toMatchObject({ verdict: 'within_noise', delta: 80, production: { median: 1800 }, preview: { median: 1880, spread: 250 } });
    expect(r.observations).toEqual([]);
  });

  it('[PERF-004] a failed preview measurement makes every metric incomparable with no finding', () => {
    const r = perf(measurement(), null);
    expect(r.comparison.metrics.map((m) => m.verdict)).toEqual(Array(10).fill('incomparable'));
    expect(r.observations).toEqual([]);
    expect(r.gaps).toEqual([{ kind: 'lighthouse', environment: 'preview', reason: 'preview performance measurement is missing' }]);
  });

  it('[PERF-002] INP from navigation-only runs is not_measured', () => {
    const r = perf(measurement(), measurement());
    expect(metric(r, 'inp')).toMatchObject({ verdict: 'not_measured', delta: null, production: { median: null }, preview: { median: null } });
    expect(r.observations).toEqual([]);
  });
});

describe('runtime analysis', () => {
  const typeError = event({
    type: 'page_error',
    message: "TypeError: Cannot read properties of undefined (reading 'tabs')",
    stack: 'TypeError\n    at onClick (https://pr-7.preview.example.com/assets/app.77aa01bc9d.js:1:2345)',
    stepIndex: 1,
  });

  it('[RUNTIME-002] an uncaught exception only in preview is reported as introduced with both event lists as evidence', () => {
    const r = keep(compareRuntime({ production: [], preview: [typeError], ignore: [], context, evidence, idPrefix: 'rt' }));
    expect(r.introduced).toHaveLength(1);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({
      kind: 'introduced_page_error',
      category: 'runtime',
      deterministicFailure: true,
      productionEvidence: ['ev-prod-1'],
      previewEvidence: ['ev-prev-1'],
      facts: { type: 'page_error', message: typeError.message, stepIndices: [1] },
    });
  });

  it('[RUNTIME-003] a configured ignore rule excludes a warning from findings and lists it with its count', () => {
    const analytics = event({ type: 'console_warning', message: 'analytics.js: consent not granted, tracking disabled', url: 'https://cdn.analytics.example/analytics.js' });
    const r = keep(
      compareRuntime({
        production: [],
        preview: [analytics, analytics, typeError],
        ignore: [{ pattern: 'analytics.js', reason: 'third-party analytics warning' }],
        context,
        evidence,
        idPrefix: 'rt',
      }),
    );
    expect(r.ignored).toEqual([{ message: analytics.message, rule: 'analytics.js', count: 2 }]);
    expect(r.observations.map((o) => o.kind)).toEqual(['introduced_page_error']);
  });
});

describe('scenario step comparison', () => {
  const open: ScenarioStep = { action: 'click', target: { role: 'button', name: 'Open filters' } };
  const stepContext = { ...context, route: '/products' };

  it('[SCEN-006] a click that opens a dialog in production and none in preview is a broken_modal with both outcomes', () => {
    const r = keep(
      compareSteps({
        production: outcomes('https://app.example.com', [{ action: 'navigate' }, { action: 'click', dialogOpen: true }]),
        preview: outcomes('https://pr-7.preview.example.com', [{ action: 'navigate' }, { action: 'click', dialogOpen: false }]),
        scenario: scenario([{ action: 'navigate', path: '/products' }, open]),
        context: stepContext,
        evidence,
        idPrefix: 'fn',
      }),
    );
    expect(r.observations.map((o) => o.kind)).toEqual(['broken_modal']);
    expect(r.observations[0]).toMatchObject({
      category: 'functional',
      deterministicFailure: true,
      previewOnly: false,
      facts: { stepIndex: 1, production: { outcome: 'succeeded', dialogOpen: true }, preview: { outcome: 'succeeded', dialogOpen: false } },
    });
  });

  it('[SCEN-008] a preview-only submission that fails is a form_submission_failure labelled as having no production comparison', () => {
    const steps: ScenarioStep[] = [
      { action: 'navigate', path: '/contact' },
      { action: 'type', target: { label: 'Message' }, text: 'Hello', clear: true },
      { action: 'submit', target: { role: 'button', name: 'Send message' } },
    ];
    const previewRuntime = [event({ type: 'http_error', message: 'POST /api/contact 500', status: 500, method: 'POST', url: 'https://pr-7.preview.example.com/api/contact', stepIndex: 2 })];
    const r = keep(
      compareSteps({
        production: outcomes('https://app.example.com', [{ action: 'navigate' }, { action: 'type' }], 2),
        preview: outcomes('https://pr-7.preview.example.com', [{ action: 'navigate' }, { action: 'type' }, { action: 'submit' }]),
        previewRuntime,
        scenario: scenario(steps, { productionStopBefore: 2 }),
        context: { ...context, route: '/contact' },
        evidence,
        idPrefix: 'fn',
      }),
    );
    expect(r.observations.map((o) => o.kind)).toEqual(['form_submission_failure']);
    const o = r.observations[0]!;
    expect(o).toMatchObject({ previewOnly: true, productionEvidence: [], previewEvidence: ['ev-prev-1'], deterministicFailure: true });
    expect(o.completeness).toBeLessThan(1);
    expect(o.summary).toContain('no production comparison');
    expect(o.facts.request).toMatchObject({ status: 500 });
  });
});
