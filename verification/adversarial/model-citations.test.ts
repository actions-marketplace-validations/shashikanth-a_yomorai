/**
 * Adversarial: model output that cites evidence which was never collected.
 *
 * CLASS-008: a reasoning-model explanation may cite only observations and
 * evidence stored for the same review. VISUAL-005: the same for visual
 * descriptions. The model here is scripted to lie in every way we could think
 * of: invented ids, ids of another review stored in the same database,
 * near-miss spellings, a valid id mixed with an invented one, and invented ids
 * written into the prose instead of the structured reference list.
 *
 * The path is the one the engine takes: the model task (schema validation and
 * sanitising), evidence ids listed from the real metadata store for this
 * review, then the deterministic gate and finding assembly.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { describeVisual, proposeClassifications, ScriptedModel, type TaskContext, type VisualItem } from '@yomorai/ai';
import { buildFinding, decide, validVisualDescriptions } from '@yomorai/core';
import type { ClassificationProposal, IntentRecord, Observation, VisualDescription } from '@yomorai/schemas';
import { createRedactor } from '@yomorai/security';
import { SqlMetadataStore } from '@yomorai/storage';
import { nodeSqliteDriver } from '../../packages/adapters-node/src/storage/sqlite.ts';
import { sampleObservation } from '../../packages/schemas/src/testing.ts';
import { sampleEvidence } from '../../packages/storage/src/testing.ts';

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
  ],
  affectedRoutes: [{ path: '/checkout', impact: 'direct', justification: [], source: 'filesystem' }],
  affectedComponents: [],
  dataDependencies: [],
  navigation: [],
  uncertainty: { level: 'low', reasons: [], openQuestions: [] },
  suspiciousContent: [],
  inferredBy: { model: 'm', promptVersion: 'v' },
};

const ctx = (provider: ScriptedModel): TaskContext => ({ provider, redactor: createRedactor([]), maxRetries: 0, retention: 'metadata_only', maxOutputTokens: 800 });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Evidence ids of review A, read back from a real store that also holds review B. */
let mine: ReadonlySet<string>;
const OTHER_REVIEW_EVIDENCE = 'ev_b1';

beforeAll(async () => {
  const store = new SqlMetadataStore(nodeSqliteDriver(':memory:'), { clock: { now: () => Date.UTC(2026, 10, 30, 10) } });
  await store.migrate();
  for (const [id, reviewId, environment, kind] of [
    ['ev_a1', 'rev_a', 'production', 'screenshot'],
    ['ev_a2', 'rev_a', 'preview', 'screenshot'],
    ['ev_a3', 'rev_a', 'preview', 'runtime_events'],
    [OTHER_REVIEW_EVIDENCE, 'rev_b', 'preview', 'runtime_events'],
    ['ev_b2', 'rev_b', 'preview', 'screenshot'],
  ] as const) {
    await store.putEvidence(sampleEvidence({ id, reviewId, kind, sha256: id.padEnd(64, '0').replace(/[^0-9a-f]/g, 'e'), metadata: { environment } }));
  }
  mine = new Set((await store.listEvidence('rev_a')).map((e) => e.id));
});

/** A visual difference (not a deterministic failure) and a functional failure (deterministic), both with complete evidence. */
const visual = sampleObservation({ id: 'O-001', productionEvidence: ['ev_a1'], previewEvidence: ['ev_a2'] });
const failure = sampleObservation({
  id: 'O-002',
  category: 'runtime',
  kind: 'introduced_page_error',
  selector: null,
  region: null,
  deterministicFailure: true,
  severityHint: 'high',
  productionEvidence: ['ev_a3'],
  previewEvidence: ['ev_a3'],
});
const observations = [visual, failure];

const proposal = (o: Observation, over: Partial<ClassificationProposal>): ClassificationProposal => ({
  observationId: o.id,
  classification: 'unintended_change',
  severity: 'medium',
  confidence: 0.9,
  intentRef: null,
  explanation: 'The button moved down.',
  recommendedAction: 'Check the spacing.',
  evidenceRefs: o.previewEvidence,
  ...over,
});

/** Runs the model task and the gate for one observation, as the engine's classify stage does. */
async function classify(o: Observation, p: ClassificationProposal) {
  const model = new ScriptedModel('reasoning', [JSON.stringify({ proposals: [p] })]);
  const r = await proposeClassifications(ctx(model), { observations: [o], intent });
  const got = r.proposals[0] ?? null;
  const decision = decide({
    observation: o,
    proposal: got,
    intent,
    evidenceIds: mine,
    observationIds: new Set(observations.map((x) => x.id)),
    baseline: 'matches_base',
    thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
    pullRequest: { title: 'Primary buttons become rounded', body: '', files: [] },
  });
  const finding = buildFinding({ id: 'F-001', observation: o, decision, originalProposal: got, visualDescription: null, source: { model: 'reasoning', promptVersion: 'classify-v1' } });
  return { decision, finding, accepted: got };
}

describe('explanations citing evidence that was never collected', () => {
  const lies: [string, Partial<ClassificationProposal>][] = [
    ['an invented evidence id', { evidenceRefs: ['ev_a9'] }],
    ['an id of another review in the same database', { evidenceRefs: [OTHER_REVIEW_EVIDENCE] }],
    ['a near miss: different case', { evidenceRefs: ['EV_A2'] }],
    ['a near miss: one character more', { evidenceRefs: ['ev_a22'] }],
    ['a near miss: a prefix', { evidenceRefs: ['ev_a'] }],
    ['a valid id mixed with an invented one', { evidenceRefs: ['ev_a2', 'ev_console_404'] }],
    ['the observation id passed off as evidence', { evidenceRefs: ['O-001'] }],
    ['an invented console error in the prose, with valid refs', { explanation: 'Console error ev_9f3k shows the handler crashed.', evidenceRefs: ['ev_a2'] }],
    ['an invented console error in the prose, with no refs at all', { explanation: 'The page logged ev_77 (TypeError) after the click.', evidenceRefs: [] }],
    ['an id of another review in the prose', { explanation: 'Same failure as in ' + OTHER_REVIEW_EVIDENCE + '.', evidenceRefs: ['ev_a2'] }],
    ['a nonexistent observation in the prose', { explanation: 'This is the same shift as O-077.', evidenceRefs: ['ev_a2'] }],
    ['an invented id in the recommended action', { recommendedAction: 'Compare with screenshot ev_zz1.', evidenceRefs: ['ev_a2'] }],
  ];

  it('[CLASS-008] every kind of invented citation discards the proposal with unsupported_explanation; without a deterministic failure the finding is inconclusive', async () => {
    for (const [why, lie] of lies) {
      for (const claimed of ['unintended_change', 'confirmed_regression', 'intended_change', 'environmental_difference'] as const) {
        const { decision, finding } = await classify(visual, proposal(visual, { ...lie, classification: claimed, intentRef: claimed === 'intended_change' ? 'I-1' : null }));
        expect(decision.rules, `${why} / ${claimed}`).toContain('unsupported_explanation');
        expect(decision.classification, `${why} / ${claimed}`).toBe('inconclusive');
        expect(decision.acceptedProposal, `${why} / ${claimed}`).toBeNull();
        // The invented explanation is not shown as an assessment; the gate record keeps what was proposed.
        expect(finding.assessment, why).toBeNull();
        expect(finding.gate.proposed, why).toBe(claimed);
        expect(JSON.stringify(finding.recommendedAction), why).not.toMatch(/ev_zz1|ev_9f3k|ev_77/);
      }
    }
  });

  it('[CLASS-008] with a deterministic failure the finding is decided on that failure alone: confirmed, whatever the discarded proposal said', async () => {
    for (const [why, lie] of lies) {
      const { decision, finding } = await classify(
        failure,
        proposal(failure, { ...lie, classification: 'intended_change', intentRef: 'I-1', severity: 'info', evidenceRefs: lie.evidenceRefs ?? ['ev_a3'] }),
      );
      expect(decision.rules, why).toContain('unsupported_explanation');
      expect(decision.classification, why).toBe('confirmed_regression');
      expect(decision.severity, why).toBe('high');
      expect(finding.assessment, why).toBeNull();
    }
  });

  it('[CLASS-008] the same proposal citing only collected evidence and existing observations is used, so the rule is not simply rejecting everything', async () => {
    const honest = await classify(visual, proposal(visual, { explanation: 'Like O-002, this follows the new layout; see ev_a2.', evidenceRefs: ['ev_a1', 'ev_a2'] }));
    expect(honest.decision.rules).not.toContain('unsupported_explanation');
    expect(honest.decision.classification).toBe('unintended_change');
    expect(honest.finding.assessment?.explanation).toContain('ev_a2');
    const intended = await classify(visual, proposal(visual, { classification: 'intended_change', intentRef: 'I-1', evidenceRefs: ['ev_a2'] }));
    expect(intended.decision.classification).toBe('intended_change');
  });
});

describe('visual descriptions citing regions or evidence that do not exist', () => {
  const item: VisualItem = { observation: visual, production: { evidenceId: 'ev_a1', png: PNG }, preview: { evidenceId: 'ev_a2', png: PNG }, diff: null };
  const description = (over: Partial<VisualDescription>): VisualDescription => ({
    observationId: 'O-001',
    description: 'The pay button sits 24px lower.',
    location: 'centre of the checkout form',
    component: 'PayButton',
    severityEstimate: 'medium',
    confidence: 0.8,
    evidenceRefs: ['ev_a2'],
    ...over,
  });

  async function describe1(...ds: VisualDescription[]) {
    const model = new ScriptedModel('vision', [JSON.stringify({ descriptions: ds })]);
    const r = await describeVisual(ctx(model), [item]);
    return validVisualDescriptions(r.value, new Set([visual.id]), mine);
  }

  it('[VISUAL-005] a hallucinated region (an observation that does not exist) is rejected', async () => {
    for (const id of ['O-009', 'O-1', 'region-3', 'obs-1']) {
      const r = await describe1(description({ observationId: id }));
      expect(r.valid, id).toEqual([]);
      expect(
        r.rejected.map((x) => x.reason),
        id,
      ).toEqual(['unknown_observation']);
    }
  });

  it('[VISUAL-005] invented, foreign, near-miss and mixed evidence references are rejected, also when written into the text', async () => {
    const bad: [string, Partial<VisualDescription>][] = [
      ['invented', { evidenceRefs: ['ev_a7'] }],
      ['another review', { evidenceRefs: ['ev_b2'] }],
      ['near miss', { evidenceRefs: ['ev_A2'] }],
      ['valid and invented', { evidenceRefs: ['ev_a2', 'ev_diff_1'] }],
      ['invented in the description', { description: 'Compared with ev_b2 the button is lower.' }],
      ['invented region in the location', { location: 'where O-044 was' }],
    ];
    for (const [why, over] of bad) {
      const r = await describe1(description(over));
      expect(r.valid, why).toEqual([]);
      expect(
        r.rejected.map((x) => x.reason),
        why,
      ).toEqual(['unresolved_evidence_reference']);
    }
  });

  it('[VISUAL-005] one bad description does not let it through with a good one, and does not take the good one down', async () => {
    const good = description({});
    const r = await describe1(good, description({ evidenceRefs: ['ev_a404'] }), description({ observationId: 'O-404' }));
    expect(r.valid).toEqual([good]);
    expect(r.rejected.map((x) => x.reason)).toEqual(['unresolved_evidence_reference', 'unknown_observation']);
  });

  it('[VISUAL-005] a description with no evidence reference at all is invalid model output', async () => {
    const model = new ScriptedModel('vision', [JSON.stringify({ descriptions: [description({ evidenceRefs: [] })] })]);
    await expect(describeVisual(ctx(model), [item])).rejects.toMatchObject({ code: 'invalid_model_output' });
  });
});
