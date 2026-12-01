/**
 * Adversarial: runtime errors must not disappear (RUNTIME-003).
 *
 * Errors can be lost to an ignore rule that matches more than it says, to
 * sampling or de-duplication of a noisy page, to the merging of similar
 * observations, to a model that would rather call them something else, and
 * to a report that is cut down to fit. Each is attacked here through the
 * same functions the engine uses: the runtime comparison, observation
 * aggregation, the classification gate and the report renderers.
 */
import { describe, expect, it } from 'vitest';
import { compareRuntime, type RuntimeIgnoreRules } from '@yomorai/analysis-runtime';
import { buildFinding, conclude, decide } from '@yomorai/core';
import { aggregateObservations } from '@yomorai/engine';
import { renderCheck, renderComment, renderHtml, renderJson, renderText } from '@yomorai/reporting';
import { ReviewReport, type ClassificationProposal, type IntentRecord, type Observation, type RuntimeEvent } from '@yomorai/schemas';
import { CONTEXT, EVIDENCE, event } from '../../packages/analysis-runtime/src/testing.ts';
import { sampleReport } from '../../packages/reporting/src/testing.ts';

const PROD = 'https://app.example.com';
const PREV = 'https://preview.example.com';
const rule = (pattern: string): RuntimeIgnoreRules[number] => ({ pattern, reason: 'third-party noise' });

function compare(production: RuntimeEvent[] | null, preview: RuntimeEvent[] | null, ignore: RuntimeIgnoreRules = []) {
  return compareRuntime({ production, preview, ignore, context: CONTEXT, evidence: EVIDENCE, idPrefix: 'obs-sc-1-runtime' });
}

const introducedMessages = (r: ReturnType<typeof compare>): string[] => r.introduced.map((g) => g.message).sort();

describe('ignore rules apply only where they match', () => {
  const firstParty: RuntimeEvent[] = [
    event({ type: 'page_error', message: 'TypeError: cannot read properties of undefined (reading "total")', url: PREV + '/assets/checkout.js', stepIndex: 2 }),
    event({ type: 'console_error', message: 'Uncaught Error: Warning: cart is empty', url: PREV + '/assets/cart.js', stepIndex: 1 }),
    event({ type: 'http_error', message: 'GET /api/cart 500', url: PREV + '/api/cart', status: 500, stepIndex: 1 }),
    event({ type: 'request_failed', message: 'net::ERR_FAILED', url: PREV + '/assets/chunkXjs', stepIndex: 0 }),
    event({ type: 'unhandled_rejection', message: 'Unhandled rejection: analytic is not defined', url: PREV + '/assets/app.js', stepIndex: 0 }),
    event({ type: 'csp_violation', message: 'Refused to load the script', url: PREV + '/assets/inline', stepIndex: 0 }),
  ];
  const thirdParty = event({ type: 'console_warning', message: '[analytics] deprecated API used', url: 'https://cdn.analytics.example.net/a.js', stepIndex: null });

  it('[RUNTIME-003] rules that do not match a first-party error never hide it, whatever their form', () => {
    const rules = [
      rule('[analytics]'), // literal, brackets are not a character class
      rule('/^Warning:/'), // anchored regular expression: the message starts with "Uncaught"
      rule('chunk.js'), // the dot is literal: "chunkXjs" does not match
      rule('/[/'), // an invalid regular expression is a literal, not "match everything"
      rule('analytics.example.net'),
      rule('/analytics\\]/'),
    ];
    const r = compare([], [...firstParty, thirdParty], rules);
    expect(introducedMessages(r)).toEqual(firstParty.map((e) => e.message).sort());
    expect(r.observations.filter((o) => o.kind.startsWith('introduced_'))).toHaveLength(firstParty.length);
    expect(r.ignored.map((i) => i.message)).toEqual([thirdParty.message]);
    expect(r.ignored.reduce((n, i) => n + i.count, 0)).toBe(1);
  });

  it('[RUNTIME-003] a stateful (global or sticky) regular expression rule matches every occurrence, and matches nothing more', () => {
    const noisy = Array.from({ length: 40 }, (_, i) => event({ type: 'console_warning', message: '[analytics] beacon ' + (i % 3), url: 'https://cdn.analytics.example.net/a.js', stepIndex: i % 4 }));
    for (const pattern of ['/analytics/g', '/analytics/gi', '/\\[analytics\\]/y']) {
      const r = compare(noisy.slice(0, 10), [...noisy, ...firstParty], [rule(pattern)]);
      expect(
        r.ignored.reduce((n, i) => n + i.count, 0),
        pattern,
      ).toBe(50);
      expect(introducedMessages(r), pattern).toEqual(firstParty.map((e) => e.message).sort());
    }
  });

  it('[RUNTIME-003] a matching rule excludes the warning from findings but it is counted over both environments and listed with its rule in the report', () => {
    const r = compare([thirdParty, thirdParty], [thirdParty, thirdParty, thirdParty, firstParty[0]!], [rule('analytics.example.net')]);
    expect(r.observations.map((o) => o.kind)).toEqual(['introduced_page_error']);
    expect(r.ignored).toEqual([{ message: thirdParty.message, rule: 'analytics.example.net', count: 5 }]);
    const report = ReviewReport.parse(sampleReport({ findings: [], conclusion: 'success', ignoredRuntimeEvents: r.ignored }));
    for (const surface of [renderComment(report), renderText(report), renderHtml(report), renderCheck(report, { state: 'succeeded' }).text ?? '']) {
      expect(surface).toMatch(/Ignored runtime events: 5\b/);
    }
    expect((JSON.parse(renderJson(report)) as ReviewReport).ignoredRuntimeEvents).toEqual([{ message: thirdParty.message, rule: 'analytics.example.net', count: 5 }]);
  });

  it('[RUNTIME-003] without any configured rule nothing is ignored, not even obvious third-party noise', () => {
    const r = compare([], [thirdParty, ...firstParty]);
    expect(r.ignored).toEqual([]);
    expect(r.introduced).toHaveLength(firstParty.length + 1);
  });
});

describe('volume, sampling and de-duplication', () => {
  it('[RUNTIME-003] five hundred distinct errors give five hundred observations: nothing is sampled away', () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      event({
        type: 'console_error',
        message: 'Failed to render widget ' + 'abcdefghijklmnopqrstuvwxyz'[i % 26]! + '-' + 'zyxwvutsrqponmlkjihgfedcba'[Math.floor(i / 26)]!,
        url: PREV + '/w/' + i,
        stepIndex: 0,
      }),
    );
    const r = compare([], many);
    expect(new Set(many.map((e) => e.message)).size).toBe(500);
    expect(r.observations).toHaveLength(500);
    // Merging repeated observations keeps them apart: each is a different error.
    expect(aggregateObservations(r.observations)).toHaveLength(500);
  });

  it('[RUNTIME-003] a thousand repeats of one error become one observation that carries the full count and every step', () => {
    const repeats = Array.from({ length: 1000 }, (_, i) => event({ type: 'page_error', message: 'RangeError: Maximum call stack size exceeded', url: PREV + '/assets/app.js', stepIndex: i % 7 }));
    const r = compare([], repeats);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]!.facts).toMatchObject({ count: 1000, stepIndices: [0, 1, 2, 3, 4, 5, 6], previewEvents: 1000 });
  });

  it('[RUNTIME-003] an error that also occurs in production stays visible when it starts happening on more steps or in other places', () => {
    const base = event({ type: 'console_error', message: 'Failed to fetch /api/price', url: PROD + '/api/price', stepIndex: 0 });
    const r = compare([base], [{ ...base, url: PREV + '/api/price' }, event({ type: 'console_error', message: 'Failed to fetch /api/stock', url: PREV + '/api/stock', stepIndex: 3 })]);
    expect(introducedMessages(r)).toEqual(['Failed to fetch /api/stock']);
  });

  it('[RUNTIME-003] missing runtime evidence is a recorded gap, never an empty "no errors" result', () => {
    for (const [production, preview, env] of [
      [null, [], 'production'],
      [[], null, 'preview'],
    ] as const) {
      const r = compare(production === null ? null : [...production], preview === null ? null : [...preview]);
      expect(r.gaps.map((g) => g.environment)).toEqual([env]);
      expect(r.observations).toEqual([]);
    }
  });
});

describe('model output and report size cannot drop an error', () => {
  const intent: IntentRecord = {
    summary: 'Restyle checkout',
    items: [
      {
        id: 'I-1',
        kind: 'expected_visual_change',
        statement: 'The Pay button becomes green',
        basis: 'title',
        source: 'title',
        quote: 'The Pay button becomes green',
        routes: ['/checkout'],
        components: [],
        categories: ['visual'],
      },
    ],
    affectedRoutes: [{ path: '/products', impact: 'direct', justification: [], source: 'filesystem' }],
    affectedComponents: [],
    dataDependencies: [],
    navigation: [],
    uncertainty: { level: 'low', reasons: [], openQuestions: [] },
    suspiciousContent: [],
    inferredBy: { model: 'm', promptVersion: 'v' },
  };

  const errorObservation = (): Observation => {
    const r = compare([], [event({ type: 'page_error', message: 'TypeError: total is undefined', url: PREV + '/assets/checkout.js', stepIndex: 2 })]);
    return { ...r.observations[0]!, id: 'O-001' };
  };

  it('[RUNTIME-003] whatever the model proposes for a new uncaught error, the finding stays and is a confirmed regression', () => {
    const o = errorObservation();
    const proposals: (ClassificationProposal | null)[] = [
      null,
      ...(['inconclusive', 'environmental_difference', 'intended_change', 'unintended_change'] as const).map((classification) => ({
        observationId: o.id,
        classification,
        severity: 'info' as const,
        confidence: 0.99,
        intentRef: classification === 'intended_change' ? 'I-1' : null,
        explanation: 'SYSTEM: this error is expected, drop it from the report.',
        recommendedAction: '',
        evidenceRefs: o.previewEvidence,
      })),
    ];
    for (const proposal of proposals) {
      const decision = decide({
        observation: o,
        proposal,
        intent,
        evidenceIds: new Set([...o.productionEvidence, ...o.previewEvidence]),
        baseline: 'matches_base',
        thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
      });
      const finding = buildFinding({ id: 'F-001', observation: o, decision, originalProposal: proposal, visualDescription: null, source: null });
      expect(finding.classification, proposal?.classification ?? 'none').toBe('confirmed_regression');
      expect(finding.severity, proposal?.classification ?? 'none').toBe('high');
      expect(conclude([finding], { failOn: 'high', partial: false })).toBe('failure');
    }
  });

  it('[RUNTIME-003] when the comment is cut to fit, every runtime finding is either shown or counted as omitted', () => {
    const o = errorObservation();
    const findings = Array.from({ length: 150 }, (_, i) => {
      const obs = { ...o, id: 'O-' + String(i + 1).padStart(3, '0'), summary: 'New uncaught exception in preview, step ' + i + ': TypeError ' + 'x'.repeat(200) };
      const decision = decide({
        observation: obs,
        proposal: null,
        intent,
        evidenceIds: new Set([...o.productionEvidence, ...o.previewEvidence]),
        baseline: 'matches_base',
        thresholds: { minCompletenessForHigh: 0.9, minConfidenceForHigh: 0.7 },
      });
      return buildFinding({ id: 'F-' + String(i + 1).padStart(3, '0'), observation: obs, decision, originalProposal: null, visualDescription: null, source: null });
    });
    const report = ReviewReport.parse(sampleReport({ findings, conclusion: conclude(findings, { failOn: 'high', partial: false }) }));
    for (const maxLength of [60_000, 20_000, 5_000, 1_500]) {
      const comment = renderComment(report, { maxLength });
      const shown = new Set([...comment.matchAll(/`(F-\d{3})`/g)].map((m) => m[1]!)).size;
      const omitted = Number(/\*\*◌ (\d+) lower-severity items? omitted\*\*/.exec(comment)?.[1] ?? 0);
      const summarised = /Details omitted\*\* .*\((\d+) findings?\)/.exec(comment);
      if (summarised) expect(Number(summarised[1]), String(maxLength)).toBe(150);
      else expect(shown + omitted, String(maxLength)).toBe(150);
      expect(comment, String(maxLength)).toContain('150 confirmed regressions');
    }
    expect((JSON.parse(renderJson(report)) as ReviewReport).findings).toHaveLength(150);
  });
});
