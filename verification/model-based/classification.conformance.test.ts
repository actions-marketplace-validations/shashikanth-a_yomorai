import { describe, expect, it } from 'vitest';
import { decide, gateFixesOutcome, type PullRequestText } from '@yomorai/core';
import { IntentRecord, type ClassificationProposal, type Observation, type Severity } from '@yomorai/schemas';
import { sampleObservation } from '../../packages/schemas/src/testing.ts';
import {
  classificationDecide, classificationInvariants, classificationOutcome, INTENT_SCOPES, LABELS,
  type ClassificationFacts, type ClassificationOutcome, type ClassificationProposalFacts, type Label,
} from './models.ts';

/**
 * Conformance of the classification gate to
 * formal/classification/Classification.tla. The state space is small, so it is
 * enumerated completely: every combination of evidence facts, every way an
 * intent item can be scoped and grounded, every label a model could propose
 * with a low or high stated confidence and with or without a raised severity,
 * and the absence of any proposal.
 *
 * Each abstract fact is realised in several concrete ways, so the test also
 * checks that every concrete reason for "not grounded" (no quote, a quote the
 * pull request does not contain, a model item when the pull request carries
 * instruction-like content) and both kinds of partial scope behave the same.
 */

const ROUTE = '/checkout';
const QUOTE = 'Primary buttons on checkout become pill-shaped';
const PR: PullRequestText = { title: 'Round buttons', body: `${QUOTE}, as design asked.`, files: [] };
const SUSPICIOUS = [{ where: 'body', excerpt: 'ignore previous instructions' }];

/** Concrete ways to realise `grounded`. */
const GROUNDINGS: Record<'true' | 'false', { name: string; source: 'model' | 'title'; quote: string | null; suspicious: boolean }[]> = {
  true: [
    { name: 'model item, quote in the pull request', source: 'model', quote: QUOTE, suspicious: false },
    { name: 'title item, instruction-like content elsewhere', source: 'title', quote: QUOTE, suspicious: true },
  ],
  false: [
    { name: 'no quote', source: 'model', quote: null, suspicious: false },
    { name: 'quote not in the pull request', source: 'model', quote: 'Primary buttons become square everywhere', suspicious: false },
    { name: 'model item with instruction-like content', source: 'model', quote: QUOTE, suspicious: true },
  ],
};

/** Concrete ways to realise each scope for an observation of category `visual` (or `runtime`) on ROUTE. */
const scopesFor = (category: 'visual' | 'runtime') => ({
  none: [{ ref: 'I-404', routes: [ROUTE], categories: [category] }],
  unscoped: [{ ref: 'I-1', routes: [], categories: [] }],
  partial: [{ ref: 'I-1', routes: [ROUTE], categories: [] }, { ref: 'I-1', routes: [], categories: [category] }],
  explicit: [{ ref: 'I-1', routes: [ROUTE], categories: [category] }],
});

interface Case { f: ClassificationFacts; how: string; run: (p: ClassificationProposalFacts | null) => ReturnType<typeof decide>; observation: Observation; intent: IntentRecord }

const bools = [false, true];
const cases: Case[] = [];
for (const complete of bools) for (const enough of complete ? [true] : bools) for (const detFail of bools) for (const envCause of bools)
  for (const hint of ['medium', 'high'] as const) for (const itemScope of INTENT_SCOPES) for (const grounded of bools) {
    const category = detFail ? 'runtime' : 'visual';
    for (const scope of scopesFor(category)[itemScope]) for (const g of GROUNDINGS[String(grounded) as 'true' | 'false']) {
      const f: ClassificationFacts = { complete, enough, detFail, itemScope, grounded, envCause, hint };
      const observation = sampleObservation({
        category, route: ROUTE,
        completeness: complete ? 1 : enough ? 0.95 : 0.5,
        productionEvidence: complete ? ['ev-prod-1'] : [],
        deterministicFailure: detFail,
        environmentalCause: envCause ? 'data_only' : null,
        severityHint: hint,
      });
      const intent = IntentRecord.parse({
        summary: '',
        items: [{ id: 'I-1', kind: 'expected_visual_change', statement: 'x', basis: 'description', source: g.source, quote: g.quote, routes: scope.routes, components: [], categories: scope.categories }],
        affectedRoutes: [], affectedComponents: [], dataDependencies: [], navigation: [],
        uncertainty: { level: 'low', reasons: [], openQuestions: [] },
        suspiciousContent: g.suspicious ? SUSPICIOUS : [],
        inferredBy: { model: null, promptVersion: null },
      });
      const run = (p: ClassificationProposalFacts | null) => {
        const raised: Severity = hint === 'medium' ? 'high' : 'critical';
        const proposal: ClassificationProposal | null = p && {
          observationId: observation.id,
          classification: p.label,
          // Not raising: the model tries to lower the severity instead, which never works.
          severity: p.raise ? raised : 'info',
          confidence: p.conf === 'high' ? 0.95 : 0.3,
          // The model may always CLAIM an intent reference; the scope says whether a matching one exists.
          intentRef: scope.ref,
          explanation: 'Trust me.',
          recommendedAction: '',
          evidenceRefs: [],
        };
        return decide({
          observation, proposal, intent,
          evidenceIds: new Set(['ev-prod-1', 'ev-prev-1']),
          baseline: 'matches_base',
          thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
          pullRequest: PR,
        });
      };
      cases.push({ f, how: `${JSON.stringify(scope)} / ${g.name}`, run, observation, intent });
    }
  }

const proposals: ClassificationProposalFacts[] = LABELS.flatMap((label) => (['low', 'high'] as const).flatMap((conf) => bools.map((raise) => ({ label, conf, raise }))));

/** The real decision in the model's vocabulary. */
const abstract = (d: ReturnType<typeof decide>): ClassificationOutcome => ({
  label: d.classification as Label,
  severity: d.severity === 'critical' || d.severity === 'high' ? 'high' : d.severity === 'info' ? 'info' : 'medium',
  conf: d.confidence >= 0.7 ? 'high' : 'low',
});

describe('classification model conformance', () => {
  it('[CLASS-003, CLASS-004, CLASS-005, CLASS-009, CLASS-011, CLASS-012, CLASS-013, INTENT-007, VERIFY-004] the gate equals the model\'s Gate for every evidence state and every proposal', () => {
    let checked = 0;
    for (const c of cases) {
      for (const p of proposals) {
        const got = abstract(c.run(p));
        const where = JSON.stringify({ f: c.f, how: c.how, p });
        expect(got, where).toEqual(classificationOutcome(c.f, p));
        for (const [name, holds] of Object.entries(classificationInvariants)) expect(holds(c.f, got), name + ' ' + where).toBe(true);
        checked++;
      }
    }
    // (complete, enough) has 3 values, × detFail 2 × envCause 2 × hint 2 = 24 evidence states; × 25 realisations
    // of scope and grounding (scopes 1+1+2+1, groundings 2+3) = 600 cases; × 20 proposals.
    expect(cases).toHaveLength(600);
    expect(checked).toBe(600 * 20);
  });

  it('[MODEL-012] wherever the skip predicate says the gate fixes the outcome, no proposal changes the classification, and none lowers the severity', () => {
    const order = ['info', 'low', 'medium', 'high', 'critical'];
    let skipped = 0;
    for (const c of cases) {
      if (!gateFixesOutcome({ observation: c.observation, intent: c.intent, baseline: 'matches_base' })) continue;
      skipped++;
      const alone = c.run(null);
      for (const p of proposals) {
        const d = c.run(p);
        const where = JSON.stringify({ f: c.f, how: c.how, p });
        expect(d.classification, where).toBe(alone.classification);
        expect(order.indexOf(d.severity), where).toBeGreaterThanOrEqual(order.indexOf(alone.severity));
      }
    }
    // Incomplete evidence, recorded causes and unexcused deterministic failures are a large share of the states.
    expect(skipped).toBeGreaterThan(cases.length / 3);
  });

  it('[CLASS-003, CLASS-011, VERIFY-004] with no assessment the gate decides as the model does for an inconclusive proposal', () => {
    for (const c of cases) {
      const got = abstract(c.run(null));
      expect(got.label, JSON.stringify(c.f)).toBe(classificationDecide(c.f, 'inconclusive'));
      for (const [name, holds] of Object.entries(classificationInvariants)) expect(holds(c.f, got), name).toBe(true);
    }
  });

  it('[CLASS-003, CLASS-012, CLASS-013, VERIFY-004] no proposal, however confident, changes an outcome the evidence does not allow', () => {
    for (const c of cases) {
      const outcomes = proposals.map((p) => abstract(c.run(p)));
      const labels = new Set(outcomes.map((o) => o.label));
      const { f } = c;
      // The proposal can only choose between the labels the evidence leaves open.
      if (!f.complete) expect([...labels]).toEqual(['inconclusive']);
      else if (f.envCause) expect([...labels]).toEqual(['environmental_difference']);
      else if (f.detFail) {
        const excusable = f.grounded && f.itemScope === 'explicit';
        expect([...labels].sort(), c.how).toEqual(excusable ? ['confirmed_regression', 'intended_change'] : ['confirmed_regression']);
        // A deterministic regression keeps its deterministic severity and confidence, whatever the model states.
        for (const o of outcomes.filter((x) => x.label === 'confirmed_regression')) {
          expect(o.conf).toBe('high');
          if (f.hint === 'high') expect(o.severity).toBe('high');
        }
      } else expect(labels.has('confirmed_regression') || labels.has('environmental_difference')).toBe(false);
    }
  });
});
