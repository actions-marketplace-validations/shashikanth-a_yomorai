import { describe, expect, it } from 'vitest';
import { decide } from '@yomorai/core';
import type { ClassificationProposal, IntentRecord } from '@yomorai/schemas';
import { sampleObservation } from '../../packages/schemas/src/testing.ts';
import { classificationDecide, classificationInvariants, LABELS, type ClassificationFacts, type Label } from './models.ts';

/**
 * Conformance of the classification gate to
 * formal/classification/Classification.tla. The state space is small, so it is
 * enumerated completely: every combination of evidence facts, every label a
 * model could propose, and the absence of any proposal.
 */

const intent: IntentRecord = {
  summary: '',
  items: [{ id: 'I-1', kind: 'intended_change', statement: 'x', basis: 'title', routes: [], components: [], categories: [] }],
  affectedRoutes: [],
  affectedComponents: [],
  dataDependencies: [],
  navigation: [],
  uncertainty: { level: 'low', reasons: [], openQuestions: [] },
  suspiciousContent: [],
  inferredBy: { model: null, promptVersion: null },
};

const bools = [false, true];
const facts: ClassificationFacts[] = bools.flatMap((complete) =>
  bools.flatMap((detFail) => bools.flatMap((intentRef) => bools.map((envCause) => ({ complete, detFail, intentRef, envCause })))),
);

function gate(f: ClassificationFacts, proposed: Label | null) {
  const observation = sampleObservation({
    completeness: f.complete ? 1 : 0.5,
    productionEvidence: f.complete ? ['ev-prod-1'] : [],
    deterministicFailure: f.detFail,
    environmentalCause: f.envCause ? 'data_only' : null,
  });
  const proposal: ClassificationProposal | null = proposed && {
    observationId: observation.id,
    classification: proposed,
    severity: 'critical',
    confidence: 1,
    // The model may always CLAIM an intent reference; `intentRef` says whether a real one exists.
    intentRef: f.intentRef ? 'I-1' : 'I-404',
    explanation: 'Trust me.',
    recommendedAction: '',
    evidenceRefs: [],
  };
  return decide({
    observation,
    proposal,
    intent,
    evidenceIds: new Set(['ev-prod-1', 'ev-prev-1']),
    baseline: 'matches_base',
    thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
  });
}

describe('classification model conformance', () => {
  it('[CLASS-003, CLASS-004, CLASS-009, CLASS-011, VERIFY-004] the gate equals the model\'s Decide for every evidence state and every proposal', () => {
    let checked = 0;
    for (const f of facts) {
      for (const proposed of LABELS) {
        const got = gate(f, proposed).classification;
        expect(got, JSON.stringify({ f, proposed })).toBe(classificationDecide(f, proposed));
        for (const [name, holds] of Object.entries(classificationInvariants)) expect(holds(f, got), name + ' ' + JSON.stringify({ f, proposed })).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(16 * 5);
  });

  it('[CLASS-003, CLASS-011, VERIFY-004] with no assessment the gate behaves as the model does for an inconclusive proposal', () => {
    for (const f of facts) {
      const got = gate(f, null).classification;
      expect(got, JSON.stringify(f)).toBe(classificationDecide(f, 'inconclusive'));
      for (const [name, holds] of Object.entries(classificationInvariants)) expect(holds(f, got), name).toBe(true);
    }
  });

  it('[CLASS-003, VERIFY-004] no proposal, however confident, changes an outcome the evidence does not allow', () => {
    for (const f of facts) {
      const outcomes = new Set(LABELS.map((p) => gate(f, p).classification));
      // The proposal can only choose between the labels the evidence leaves open.
      if (!f.complete) expect([...outcomes]).toEqual(['inconclusive']);
      else if (f.envCause) expect([...outcomes]).toEqual(['environmental_difference']);
      else if (f.detFail) expect([...outcomes].sort()).toEqual(f.intentRef ? ['confirmed_regression', 'intended_change'] : ['confirmed_regression']);
      else expect(outcomes.has('confirmed_regression') || outcomes.has('environmental_difference')).toBe(false);
    }
  });
});
