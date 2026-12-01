/** Small builders for tests. Not used by library code. */
import type { RuntimeEvent, Scenario, ScenarioStep, StepOutcome, StepOutcomes } from '@yomorai/schemas';
import type { AnalysisContext, EvidenceRefs } from './observation.ts';

export const CONTEXT: AnalysisContext = { route: '/products', viewport: 'desktop-1440', scenarioId: 'sc-1', checkpoint: 'final' };
export const EVIDENCE: EvidenceRefs = { productionEvidence: ['rt-prod-1'], previewEvidence: ['rt-prev-1'] };

export const event = (over: Partial<RuntimeEvent> & { type: RuntimeEvent['type']; message: string }): RuntimeEvent => ({
  url: '',
  stepIndex: null,
  timestamp: '2026-11-30T10:00:00.000Z',
  ...over,
});

export const scenario = (steps: ScenarioStep[], over: Partial<Scenario> = {}): Scenario => ({
  id: 'sc-1',
  name: 'Scenario',
  route: '/products',
  viewport: 'desktop-1440',
  authProfile: null,
  sources: ['configured'],
  impact: 'configured',
  priority: 100,
  requires: [],
  steps,
  removedInProduction: [],
  productionStopBefore: null,
  status: 'planned',
  notes: [],
  ...over,
});

/** Outcomes for consecutive steps; each entry overrides the defaults of a succeeded step. */
export function outcomes(origin: string, steps: (Partial<StepOutcome> & { action: string })[], stoppedBefore: number | null = null): StepOutcomes {
  return {
    steps: steps.map((s, index) => ({ index, outcome: 'succeeded', url: `${origin}/products`, dialogOpen: false, durationMs: 20, ...s })),
    completed: stoppedBefore === null && steps.every((s) => (s.outcome ?? 'succeeded') === 'succeeded'),
    stoppedBefore,
  };
}
