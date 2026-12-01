import { z } from 'zod';
import { Id } from './common.ts';

/** How a scenario step finds its element. Stable locators first (TESTGEN-002). */
export const Target = z.union([
  z.strictObject({ role: z.string().min(1), name: z.string().optional(), exact: z.boolean().optional() }),
  z.strictObject({ label: z.string().min(1) }),
  z.strictObject({ testId: z.string().min(1) }),
  z.strictObject({ placeholder: z.string().min(1) }),
  z.strictObject({ text: z.string().min(1) }),
  z.strictObject({ css: z.string().min(1) }),
]);
export type Target = z.infer<typeof Target>;

export const ScenarioStep = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('navigate'), path: z.string().startsWith('/') }),
  z.strictObject({ action: z.literal('waitFor'), target: Target.optional(), state: z.enum(['visible', 'hidden', 'ready']).default('visible'), timeoutMs: z.number().int().min(100).max(60000).optional() }),
  z.strictObject({ action: z.literal('scroll'), to: z.enum(['top', 'bottom']).optional(), target: Target.optional() }),
  z.strictObject({ action: z.literal('click'), target: Target }),
  z.strictObject({ action: z.literal('hover'), target: Target }),
  z.strictObject({ action: z.literal('type'), target: Target, text: z.string(), clear: z.boolean().default(true) }),
  z.strictObject({ action: z.literal('select'), target: Target, value: z.string() }),
  z.strictObject({ action: z.literal('check'), target: Target, checked: z.boolean().default(true) }),
  z.strictObject({ action: z.literal('press'), key: z.string().min(1).max(40), target: Target.optional() }),
  z.strictObject({ action: z.literal('submit'), target: Target }),
  z.strictObject({
    action: z.literal('assert'),
    expect: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('visible'), target: Target }),
      z.strictObject({ kind: z.literal('hidden'), target: Target }),
      z.strictObject({ kind: z.literal('text'), target: Target, contains: z.string() }),
      z.strictObject({ kind: z.literal('url'), matches: z.string() }),
      z.strictObject({ kind: z.literal('dialog'), open: z.boolean() }),
    ]),
  }),
  /** Capture evidence here. Every scenario gets a final checkpoint implicitly. */
  z.strictObject({ action: z.literal('checkpoint'), name: Id }),
]);
export type ScenarioStep = z.infer<typeof ScenarioStep>;

export const ViewportProfile = z.strictObject({
  width: z.number().int().min(240).max(3840),
  height: z.number().int().min(240).max(3840),
  deviceScaleFactor: z.number().min(1).max(4).default(1),
  isMobile: z.boolean().default(false),
  hasTouch: z.boolean().default(false),
  userAgent: z.string().optional(),
});
export type ViewportProfile = z.infer<typeof ViewportProfile>;

/** BROWSER-002, BROWSER-014: the documented built-in profiles (`mobile-390` at DPR 2; a configured profile of the same name replaces it). */
export const BUILTIN_VIEWPORTS: Record<string, ViewportProfile> = {
  'desktop-1440': { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  'laptop-1280': { width: 1280, height: 800, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  'mobile-390': {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
};

export const ScenarioSource = z.enum([
  'configured',
  'changed_route',
  'changed_component',
  'pr_description',
  'discovered_navigation',
  'discovered_form',
  'discovered_control',
  'model_proposed',
]);
export type ScenarioSource = z.infer<typeof ScenarioSource>;

export const ScenarioStatus = z.enum([
  'planned',
  'compared',
  'preview_only',
  'reduced_for_safety',
  'precondition_unavailable',
  'not_authorized',
  'skipped_limit',
  /** SCEN-010: a known route the pull request does not affect and no configuration marks critical. */
  'not_affected',
  /** SCEN-010: a derived scenario beyond `maxDerivedPerRoute` for its route and viewport. */
  'per_route_limit',
  /** SCEN-011: a derived scenario on a route whose own source the pull request does not change. */
  'route_not_changed',
  'failed',
  'invalid',
]);
export type ScenarioStatus = z.infer<typeof ScenarioStatus>;

export const Scenario = z.strictObject({
  id: Id,
  name: z.string(),
  route: z.string().startsWith('/'),
  viewport: Id,
  authProfile: Id.nullable(),
  sources: z.array(ScenarioSource).min(1),
  impact: z.enum(['direct', 'configured', 'speculative']),
  priority: z.number(),
  requires: z.array(Id),
  steps: z.array(ScenarioStep).min(1),
  /** Steps removed from the production run for safety (SCEN-004), by index. */
  removedInProduction: z.array(z.number().int()).default([]),
  /** Index of the first step production must not execute (SCEN-008); null = all steps run. */
  productionStopBefore: z.number().int().nullable().default(null),
  status: ScenarioStatus.default('planned'),
  notes: z.array(z.string()).default([]),
});
export type Scenario = z.infer<typeof Scenario>;

export const StepOutcome = z.strictObject({
  index: z.number().int(),
  action: z.string(),
  outcome: z.enum(['succeeded', 'element_not_found', 'not_actionable', 'timed_out', 'assertion_failed', 'blocked', 'not_run', 'error']),
  url: z.string(),
  dialogOpen: z.boolean(),
  durationMs: z.number(),
  message: z.string().optional(),
  /** BROWSER-010: the signal that ended the wait for readiness after this step, when one was awaited. */
  readiness: z.enum(['app_signal', 'network_idle', 'timeout', 'quiet_window']).optional(),
});
export type StepOutcome = z.infer<typeof StepOutcome>;
