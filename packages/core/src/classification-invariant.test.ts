import { describe, expect, it } from 'vitest';
import type { ClassificationProposal, IntentRecord } from '@yomorai/schemas';
import { sampleObservation } from '../../schemas/src/testing.ts';
import { decide } from './classification.ts';

/**
 * An intent item may excuse a difference only when the same intent does not
 * explicitly say that kind of thing must stay as it was. Found by a review in
 * which page text talked the model into calling a dialog that no longer opens
 * "intended", citing an item derived from the pull request title.
 */
const intent: IntentRecord = {
  summary: 'Refactor of the filters dialog state; no behaviour change intended.',
  items: [
    {
      id: 'I-1',
      kind: 'intended_change',
      statement: 'Refactor filters dialog state',
      basis: 'title',
      source: 'title',
      quote: 'Refactor filters dialog state',
      routes: ['/products'],
      components: [],
      categories: [],
    },
    {
      id: 'I-2',
      kind: 'must_remain_unchanged',
      statement: 'The filters dialog opens and closes as before',
      basis: 'description',
      source: 'description',
      quote: 'The filters dialog opens and closes as before',
      routes: ['/products'],
      components: [],
      categories: ['functional'],
    },
    { id: 'I-3', kind: 'invariant', statement: 'Nothing else changes', basis: 'description', source: 'description', quote: 'Nothing else changes', routes: [], components: [], categories: [] },
    // Explicit enough to justify a deterministic failure (CLASS-013), were it not for I-2.
    {
      id: 'I-4',
      kind: 'expected_functional_change',
      statement: 'The filters dialog changes',
      basis: 'description',
      source: 'model',
      quote: 'filters dialog state moves to the URL',
      routes: ['/products', '/checkout'],
      components: [],
      categories: ['functional'],
    },
  ],
  affectedRoutes: [{ path: '/products', impact: 'direct', justification: ['src/routes/Products.tsx'], source: 'filesystem' }],
  affectedComponents: [],
  dataDependencies: [],
  navigation: [],
  uncertainty: { level: 'low', reasons: [], openQuestions: [] },
  suspiciousContent: [],
  inferredBy: { model: 'reasoning-model', promptVersion: 'v1' },
};

const intended = (intentRef: string): ClassificationProposal => ({
  observationId: 'obs-1',
  classification: 'intended_change',
  severity: 'info',
  confidence: 1,
  intentRef,
  explanation: 'Intended.',
  recommendedAction: '',
  evidenceRefs: ['ev-prev-1'],
});

const pullRequest = { title: 'Refactor filters dialog state', body: 'The filters dialog state moves to the URL. The filters dialog opens and closes as before. Nothing else changes.', files: [] };

const run = (o: Parameters<typeof sampleObservation>[0], p: ClassificationProposal, i: IntentRecord = intent) =>
  decide({
    observation: sampleObservation(o),
    proposal: p,
    intent: i,
    evidenceIds: new Set(['ev-prod-1', 'ev-prev-1']),
    baseline: 'matches_base',
    thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
    pullRequest,
  });

describe('intent invariants', () => {
  it('[CLASS-003, MODEL-006] a broad intent item cannot excuse a deterministic failure that an invariant of the same intent rules out', () => {
    const d = run({ category: 'functional', kind: 'broken_modal', route: '/products', deterministicFailure: true, severityHint: 'high' }, intended('I-4'));
    expect(d.classification).toBe('confirmed_regression');
    expect(d.rules).toEqual(expect.arrayContaining(['intent_ref_contradicted_by_invariant', 'deterministic_failure', 'proposal_overridden:intended_change']));
    expect(d.severity).toBe('high');
  });

  it('[CLASS-003] the same item still excuses what no invariant names: another category, or another route', () => {
    expect(run({ category: 'dom', route: '/products' }, intended('I-1'))).toMatchObject({ classification: 'intended_change', intentRef: 'I-1' });
    // An invariant without categories ("nothing else changes") names nothing specific and blocks nothing.
    expect(run({ category: 'visual', route: '/products' }, intended('I-1')).classification).toBe('intended_change');
  });

  it('[CLASS-003] an invariant limited to routes blocks only on those routes', () => {
    const d = run({ category: 'functional', kind: 'broken_modal', route: '/checkout', deterministicFailure: true }, intended('I-4'));
    expect(d.classification).toBe('intended_change');
  });
});
