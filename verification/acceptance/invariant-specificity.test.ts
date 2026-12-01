import { describe, expect, it } from 'vitest';
import { decide, type PullRequestText } from '@yomorai/core';
import { IntentRecord, type ClassificationProposal, type Observation } from '@yomorai/schemas';
import { sampleObservation } from '../../packages/schemas/src/testing.ts';

/** CLASS-016 scenarios through the gate: which invariants take effect, and when an item is specific enough to pass one. */
const PR: PullRequestText = {
  title: 'Tidy footer spacing',
  body: 'The footer felt cramped next to the page content. This gives it a little more room.\n\nOnly the footer padding changes; nothing else on any page should move.',
  files: [{ path: 'src/styles/base.css', patch: '@@ -1,3 +1,6 @@\n .promo-banner {\n+  position: absolute;\n+  bottom: 0;\n+  left: 80px;\n   display: flex;' }],
};
const footer = sampleObservation({
  id: 'O-001',
  category: 'visual',
  kind: 'layout_shift',
  route: '/checkout',
  selector: 'body/div[1]/footer[1]',
  productionEvidence: ['ev-p'],
  previewEvidence: ['ev-v'],
});
const overlay = sampleObservation({
  id: 'O-002',
  category: 'visual',
  kind: 'overlay',
  route: '/checkout',
  selector: 'body/div[1]/main[1]/form[1]/p[1]',
  severityHint: 'medium',
  productionEvidence: ['ev-p'],
  previewEvidence: ['ev-v'],
});

const ITEM = {
  id: 'I-1',
  kind: 'expected_visual_change',
  statement: 'More room for the footer',
  basis: 'description',
  source: 'model',
  quote: 'This gives it a little more room.',
  routes: ['/', '/products', '/checkout'],
  components: ['site-footer'],
  categories: ['visual'],
};
const BROAD = {
  id: 'I-2',
  kind: 'must_remain_unchanged',
  statement: 'Nothing else moves',
  basis: 'description',
  source: 'model',
  quote: 'Only the footer padding changes; nothing else on any page should move.',
  routes: [] as string[],
  components: [],
  categories: ['visual'],
};
const intent = (items: unknown[]) =>
  IntentRecord.parse({
    summary: '',
    items,
    affectedRoutes: ['/', '/products', '/checkout'].map((path) => ({ path, impact: 'direct', justification: [], source: 'filesystem' })),
    affectedComponents: [],
    dataDependencies: [],
    navigation: [],
    uncertainty: { level: 'low', reasons: [], openQuestions: [] },
    suspiciousContent: [],
    inferredBy: { model: 'm', promptVersion: 'intent-v3' },
  });
const intended = (o: Observation, intentRef: string): ClassificationProposal => ({
  observationId: o.id,
  classification: 'intended_change',
  severity: 'info',
  confidence: 0.9,
  intentRef,
  explanation: 'Stated.',
  recommendedAction: '',
  evidenceRefs: o.previewEvidence,
});
const gate = (o: Observation, ref: string, items: unknown[]) =>
  decide({
    observation: o,
    proposal: intended(o, ref),
    intent: intent(items),
    evidenceIds: new Set(['ev-p', 'ev-v']),
    baseline: 'matches_base',
    thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
    pullRequest: PR,
  });

describe('invariant specificity', () => {
  it('[CLASS-016] broad invariant and a scoped description item: the footer shift is intended', () => {
    expect(gate(footer, 'I-1', [ITEM, BROAD])).toMatchObject({ classification: 'intended_change', intentRef: 'I-1' });
  });

  it('[CLASS-016] broad invariant and a diff-only or unmatched item: rejected as contradicted', () => {
    const diffOnly = { ...ITEM, id: 'I-3', quote: 'position: absolute; bottom: 0; left: 80px;', components: ['promo-banner', 'p'] };
    expect(gate(overlay, 'I-3', [diffOnly, BROAD]).rules).toContain('intent_ref_contradicted_by_invariant');
    expect(gate(overlay, 'I-1', [ITEM, BROAD]).rules).toContain('intent_ref_contradicted_by_invariant');
  });

  it('[CLASS-016] an invariant listing every reached route counts as naming none', () => {
    expect(gate(footer, 'I-1', [ITEM, { ...BROAD, routes: ['/', '/products', '/checkout'] }]).classification).toBe('intended_change');
  });

  it('[CLASS-016] a scoped invariant beats a specific item', () => {
    expect(gate(footer, 'I-1', [ITEM, { ...BROAD, routes: ['/checkout'] }]).rules).toContain('intent_ref_contradicted_by_invariant');
  });

  it('[CLASS-016] an ungrounded model invariant contradicts nothing', () => {
    expect(gate(footer, 'I-1', [ITEM, { ...BROAD, routes: ['/checkout'], quote: 'Nothing on checkout may move.' }]).classification).toBe('intended_change');
  });
});
