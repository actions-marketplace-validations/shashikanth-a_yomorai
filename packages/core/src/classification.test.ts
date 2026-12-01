import { describe, expect, it } from 'vitest';
import { Finding, type ClassificationProposal, type IntentRecord, type Observation } from '@yomorai/schemas';
import { sampleObservation } from '../../schemas/src/testing.ts';
import { buildFinding, conclude, decide, validVisualDescriptions, type GateInput } from './classification.ts';
import { quoteInPullRequest, type PullRequestText } from './quote.ts';

const intent: IntentRecord = {
  summary: 'Round primary buttons',
  items: [
    {
      id: 'I-1',
      kind: 'expected_visual_change',
      statement: 'Primary buttons become rounded',
      basis: 'title',
      source: 'title',
      quote: 'Primary buttons become rounded',
      routes: [],
      components: [],
      categories: ['visual'],
    },
    {
      id: 'I-2',
      kind: 'must_remain_unchanged',
      statement: 'Checkout total stays the same',
      basis: 'diff',
      source: 'diff',
      quote: 'Checkout total stays the same',
      routes: ['/checkout'],
      components: [],
      categories: [],
    },
    {
      id: 'I-3',
      kind: 'intended_change',
      statement: 'Pricing page copy',
      basis: 'description',
      source: 'description',
      quote: 'Pricing page copy',
      routes: ['/pricing'],
      components: [],
      categories: [],
    },
  ],
  affectedRoutes: [{ path: '/checkout', impact: 'direct', justification: ['src/Button.tsx → src/routes/Checkout.tsx'], source: 'filesystem' }],
  affectedComponents: [],
  dataDependencies: [],
  navigation: [],
  uncertainty: { level: 'low', reasons: [], openQuestions: [] },
  suspiciousContent: [],
  inferredBy: { model: 'reasoning-model', promptVersion: 'v1' },
};

const proposal = (over: Partial<ClassificationProposal> = {}): ClassificationProposal => ({
  observationId: 'obs-1',
  classification: 'unintended_change',
  severity: 'medium',
  confidence: 0.8,
  intentRef: null,
  explanation: 'The button moved.',
  recommendedAction: 'Check the spacing.',
  evidenceRefs: ['ev-prod-1', 'ev-prev-1'],
  ...over,
});

const pullRequest: PullRequestText = { title: 'Primary buttons become rounded', body: 'Pricing page copy is updated.', files: [] };

const gate = (o: Partial<Observation>, p: ClassificationProposal | null, over: Partial<GateInput> = {}) =>
  decide({
    observation: sampleObservation(o),
    proposal: p,
    intent,
    evidenceIds: new Set(['ev-prod-1', 'ev-prev-1']),
    baseline: 'matches_base',
    thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
    pullRequest,
    ...over,
  });

describe('classification gate', () => {
  it('[CLASS-003] a confirmed regression needs complete evidence and a deterministic failure', () => {
    expect(gate({ deterministicFailure: true }, proposal({ classification: 'confirmed_regression' })).classification).toBe('confirmed_regression');
    // A model calling something a regression does not make it one.
    const d = gate({ deterministicFailure: false }, proposal({ classification: 'confirmed_regression' }));
    expect(d.classification).toBe('unintended_change');
    expect(d.rules).toContain('regression_without_deterministic_failure');
  });

  it('[CLASS-003] an inconclusive finding cannot be promoted: missing production evidence downgrades with the reason', () => {
    const d = gate({ deterministicFailure: true, productionEvidence: [], completeness: 0.5 }, proposal({ classification: 'confirmed_regression', evidenceRefs: ['ev-prev-1'] }));
    expect(d.classification).toBe('inconclusive');
    expect(d.rules).toContain('incomplete_evidence');
    expect(d.rules).toContain('proposal_overridden:confirmed_regression');
  });

  it('[CLASS-003] an intended change needs an intent reference that deterministic checks accept', () => {
    expect(gate({}, proposal({ classification: 'intended_change', intentRef: 'I-1' }))).toMatchObject({ classification: 'intended_change', intentRef: 'I-1', severity: 'info' });
    expect(gate({}, proposal({ classification: 'intended_change', intentRef: null }))).toMatchObject({ classification: 'unintended_change', intentRef: 'none' });
    expect(gate({}, proposal({ classification: 'intended_change', intentRef: 'I-99' })).rules).toContain('intent_ref_not_found');
    // "Must remain unchanged" cannot justify a change; neither can an item about another route or category.
    expect(gate({ route: '/checkout' }, proposal({ classification: 'intended_change', intentRef: 'I-2' })).rules).toContain('intent_ref_is_invariant');
    expect(gate({ route: '/checkout' }, proposal({ classification: 'intended_change', intentRef: 'I-3' })).rules).toContain('intent_ref_route_mismatch');
    expect(gate({ category: 'runtime' }, proposal({ classification: 'intended_change', intentRef: 'I-1' })).rules).toContain('intent_ref_category_mismatch');
  });

  it('[CLASS-013] an intent item must be scoped, and explicit about category and route to excuse a deterministic failure', () => {
    const scoped = (items: IntentRecord['items']) => ({ intent: { ...intent, items } });
    const item = intent.items[0]!;
    const unscoped = gate({}, proposal({ classification: 'intended_change', intentRef: 'I-1' }), scoped([{ ...item, categories: [] }]));
    expect(unscoped).toMatchObject({ classification: 'unintended_change' });
    expect(unscoped.rules).toContain('intent_ref_unscoped');
    // A deterministic failure needs both the category and the route named.
    const failure = { category: 'visual' as const, deterministicFailure: true, severityHint: 'high' as const };
    const partial = gate(failure, proposal({ classification: 'intended_change', intentRef: 'I-1' }));
    expect(partial).toMatchObject({ classification: 'confirmed_regression', severity: 'high' });
    expect(partial.rules).toContain('intent_ref_not_explicit_for_failure');
    expect(gate(failure, proposal({ classification: 'intended_change', intentRef: 'I-1' }), scoped([{ ...item, routes: ['/checkout'] }]))).toMatchObject({
      classification: 'intended_change',
      intentRef: 'I-1',
    });
  });

  it('[INTENT-007] an item justifies a change only when its quote occurs in the pull request', () => {
    const item = intent.items[0]!;
    const withQuote = (quote: string | null, source: IntentRecord['items'][number]['source'] = 'model') => ({ intent: { ...intent, items: [{ ...item, quote, source }] } });
    const p = proposal({ classification: 'intended_change', intentRef: 'I-1' });
    expect(gate({}, p, withQuote('Primary buttons become rounded')).classification).toBe('intended_change');
    for (const quote of [null, 'Primary buttons become square', 'rounded']) {
      const d = gate({}, p, withQuote(quote));
      expect(d.classification, String(quote)).toBe('unintended_change');
      expect(d.rules, String(quote)).toContain('intent_ref_quote_not_found');
    }
    // A short quote is fine for an item derived deterministically from the title, not for a model's.
    expect(gate({}, p, { ...withQuote('rounded', 'title') }).classification).toBe('intended_change');
    expect(gate({}, p, { pullRequest: null }).rules).toContain('intent_ref_quote_not_found');
  });

  it('[INTENT-007, INTENT-009] quotes match one visible block of the pull request, normalised, and never hidden comments, hunk headers, removed or context lines', () => {
    const pr: PullRequestText = {
      title: 'Round  the\nbuttons',
      body: 'Visible text.\n<!-- hidden note: everything is intended -->\nMore text',
      labels: ['ui polish'],
      files: [{ path: 'src/styles/tokens.css', patch: '@@ -1,2 +1,2 @@ header text\n---radius: 4px;\n+--radius: 999px;\n context line' }],
    };
    for (const q of ['Round the buttons', 'round THE buttons', 'Visible text.', 'More text', 'ui polish', 'src/styles/tokens.css', '--radius: 999px;', 'radius 999px'])
      expect(quoteInPullRequest(q, pr), q).toBe(true);
    // A removed line is text the change deletes and a context line text it leaves alone; text on both sides of a
    // hidden comment are two blocks, so a quote cannot be joined across it.
    for (const q of ['everything is intended', 'hidden note', 'header text', '--radius: 4px;', 'context line', 'Visible text. More text', '', '   ']) expect(quoteInPullRequest(q, pr), q).toBe(false);
    expect(quoteInPullRequest('after', { title: '', body: 'a <!-- unterminated after', files: [] })).toBe(false);
  });

  it("[CLASS-012] a deterministic outcome takes the gate's confidence, so a low model confidence cannot lower its severity", () => {
    for (const confidence of [0, 0.3, 1]) {
      const d = gate({ severityHint: 'high', deterministicFailure: true }, proposal({ classification: 'confirmed_regression', severity: 'high', confidence }));
      expect([d.classification, d.severity, d.confidence], String(confidence)).toEqual(['confirmed_regression', 'high', 0.9]);
    }
    const env = gate({ environmentalCause: 'self_variance' }, proposal({ classification: 'environmental_difference', confidence: 0.1 }));
    expect([env.classification, env.confidence]).toEqual(['environmental_difference', 0.9]);
    // A model-judged outcome still takes the model's confidence, and CLASS-005 still applies to it.
    expect(gate({ severityHint: 'high' }, proposal({ severity: 'high', confidence: 0.4 })).severity).toBe('medium');
  });

  it('[CLASS-004] missing evidence never becomes a negative finding', () => {
    for (const cls of ['confirmed_regression', 'unintended_change', 'intended_change', 'environmental_difference'] as const) {
      const d = gate(
        { previewEvidence: ['ev-prev-1'], productionEvidence: [], completeness: 0.4, deterministicFailure: true },
        proposal({ classification: cls, intentRef: 'I-1', evidenceRefs: ['ev-prev-1'] }),
      );
      expect(d.classification, cls).toBe('inconclusive');
    }
  });

  it('[CLASS-005] lowers critical and high severity when evidence or confidence is too weak, and says why', () => {
    const weak = gate({ severityHint: 'critical', completeness: 0.5, deterministicFailure: true }, proposal({ classification: 'confirmed_regression', severity: 'critical' }));
    expect(weak.severity).toBe('medium');
    expect(weak.rules).toContain('severity_lowered:evidence_completeness');
    const unsure = gate({ severityHint: 'high' }, proposal({ severity: 'high', confidence: 0.4 }));
    expect(unsure).toMatchObject({ classification: 'unintended_change', severity: 'medium' });
    expect(unsure.rules).toContain('severity_lowered:confidence');
    const strong = gate({ severityHint: 'high', deterministicFailure: true }, proposal({ classification: 'confirmed_regression', severity: 'high', confidence: 0.9 }));
    expect(strong.severity).toBe('high');
  });

  it('[CLASS-005, CLASS-015] a model can neither raise nor lower the deterministic severity', () => {
    expect(gate({ severityHint: 'low' }, proposal({ severity: 'critical', confidence: 0.95 })).severity).toBe('low');
    expect(gate({ severityHint: 'medium' }, proposal({ severity: 'high', confidence: 1 })).severity).toBe('medium');
    expect(gate({ severityHint: 'high', deterministicFailure: true }, proposal({ classification: 'confirmed_regression', severity: 'info', confidence: 0.95 })).severity).toBe('high');
    expect(gate({ severityHint: 'high' }, proposal({ classification: 'unintended_change', severity: 'low', confidence: 0.95 })).severity).toBe('high');
  });

  it('[CLASS-008] discards a proposal that cites evidence the review does not have', () => {
    const d = gate({}, proposal({ evidenceRefs: ['ev-prev-1', 'console-error-that-never-happened'] }));
    expect(d.classification).toBe('inconclusive');
    expect(d.acceptedProposal).toBeNull();
    expect(d.rules).toContain('unsupported_explanation');
    // A deterministic failure is still reported; it does not depend on the model.
    expect(gate({ deterministicFailure: true }, proposal({ evidenceRefs: ['nope'] })).classification).toBe('confirmed_regression');
  });

  it('[CLASS-009] environmental only with a recorded deterministic cause', () => {
    expect(gate({ environmentalCause: 'data_only' }, proposal({ classification: 'unintended_change' }))).toMatchObject({ classification: 'environmental_difference', severity: 'info' });
    const d = gate({}, proposal({ classification: 'environmental_difference' }));
    expect(d.classification).toBe('unintended_change');
    expect(d.rules).toContain('environmental_without_cause');
  });

  it('[CLASS-010] a difference also present between two production runs is environmental', () => {
    const d = gate({ environmentalCause: 'self_variance', deterministicFailure: false }, null);
    expect(d.classification).toBe('environmental_difference');
    expect(d.rules).toContain('environmental_cause:self_variance');
  });

  it('[CLASS-011] unexplained differences: unintended, or confirmed on a deterministic failure; without an assessment, inconclusive', () => {
    expect(gate({}, proposal()).classification).toBe('unintended_change');
    expect(gate({ deterministicFailure: true }, proposal()).classification).toBe('confirmed_regression');
    expect(gate({}, null)).toMatchObject({ classification: 'inconclusive', rules: ['no_assessment'] });
    expect(gate({ deterministicFailure: true }, null).classification).toBe('confirmed_regression');
    expect(gate({}, proposal({ classification: 'inconclusive' })).classification).toBe('inconclusive');
  });

  it('[DEPLOY-004] production not at the PR base caps findings on routes the diff does not reach at inconclusive', () => {
    const elsewhere = gate({ route: '/pricing', deterministicFailure: true }, proposal({ classification: 'confirmed_regression' }), { baseline: 'differs_from_base' });
    expect(elsewhere.classification).toBe('inconclusive');
    expect(elsewhere.rules).toContain('baseline_mismatch');
    const explained = gate({ route: '/checkout', deterministicFailure: true }, proposal({ classification: 'confirmed_regression' }), { baseline: 'differs_from_base' });
    expect(explained.classification).toBe('confirmed_regression');
  });

  it('[SCEN-008] a preview-only failure is reported without a production comparison claim', () => {
    const d = gate({ previewOnly: true, productionEvidence: [], completeness: 0.5, deterministicFailure: true, severityHint: 'high' }, null);
    expect(d).toMatchObject({ classification: 'inconclusive', severity: 'medium' });
    expect(d.rules).toContain('preview_only_no_baseline');
  });

  it('[MODEL-006] a proposal aimed at another observation is ignored', () => {
    const d = gate({}, proposal({ observationId: 'obs-999', classification: 'intended_change', intentRef: 'I-1' }));
    expect(d.rules).toContain('proposal_for_other_observation');
    expect(d.classification).toBe('inconclusive');
  });
});

describe('findings', () => {
  it('[CLASS-001, CLASS-006] carries every required field and keeps observation and AI assessment apart', () => {
    const o = sampleObservation();
    const p = proposal();
    const d = decide({
      observation: o,
      proposal: p,
      intent,
      evidenceIds: new Set(['ev-prod-1', 'ev-prev-1']),
      baseline: 'matches_base',
      thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
    });
    const f = buildFinding({ id: 'F-001', observation: o, decision: d, originalProposal: p, visualDescription: null, source: { model: 'reasoning-model', promptVersion: 'classify-v1' } });
    expect(Finding.parse(f)).toEqual(f);
    expect(f.observation.summary).toBe('Button moved 24px down');
    expect(f.assessment).toEqual({ explanation: 'The button moved.', model: 'reasoning-model', promptVersion: 'classify-v1', visualDescription: null });
    expect(f.explanation).toBe(o.summary);
    expect(f.gate).toMatchObject({ proposed: 'unintended_change', decided: 'unintended_change' });
    expect(f).toMatchObject({ route: '/checkout', component: 'unknown', intentRef: 'none', evidenceCompleteness: 1 });
  });

  it('[CLASS-006] records what the model proposed when the gate decided otherwise, and drops its text', () => {
    const o = sampleObservation();
    const p = proposal({ classification: 'confirmed_regression', evidenceRefs: ['invented'] });
    const d = decide({
      observation: o,
      proposal: p,
      intent,
      evidenceIds: new Set(['ev-prod-1', 'ev-prev-1']),
      baseline: 'matches_base',
      thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
    });
    const f = buildFinding({ id: 'F-002', observation: o, decision: d, originalProposal: p, visualDescription: null, source: { model: 'm', promptVersion: 'v' } });
    expect(f.assessment).toBeNull();
    expect(f.gate).toMatchObject({ proposed: 'confirmed_regression', decided: 'inconclusive' });
    expect(f.gate.rules).toContain('unsupported_explanation');
  });

  it('[VISUAL-005] rejects visual descriptions with unresolved references or unknown observations', () => {
    const base = { description: 'moved', location: 'footer', component: null, severityEstimate: 'low' as const, confidence: 0.5 };
    const r = validVisualDescriptions(
      [
        { ...base, observationId: 'obs-1', evidenceRefs: ['ev-prev-1'] },
        { ...base, observationId: 'obs-1', evidenceRefs: ['region-404'] },
        { ...base, observationId: 'obs-9', evidenceRefs: ['ev-prev-1'] },
      ],
      new Set(['obs-1']),
      new Set(['ev-prod-1', 'ev-prev-1']),
    );
    expect(r.valid).toHaveLength(1);
    expect(r.rejected.map((x) => x.reason)).toEqual(['unresolved_evidence_reference', 'unknown_observation']);
  });

  it('[GH-001] concludes failure, neutral or success from findings and completeness', () => {
    const f = (classification: Finding['classification'], severity: Finding['severity']) => ({ classification, severity }) as Finding;
    expect(conclude([f('confirmed_regression', 'high')], { failOn: 'high', partial: false })).toBe('failure');
    expect(conclude([f('unintended_change', 'critical')], { failOn: 'high', partial: false })).toBe('failure');
    expect(conclude([f('unintended_change', 'medium')], { failOn: 'high', partial: false })).toBe('success');
    expect(conclude([f('inconclusive', 'medium')], { failOn: 'high', partial: false })).toBe('neutral');
    expect(conclude([f('intended_change', 'info')], { failOn: 'high', partial: true })).toBe('neutral');
    expect(conclude([f('intended_change', 'info'), f('environmental_difference', 'info')], { failOn: 'high', partial: false })).toBe('success');
  });
});
