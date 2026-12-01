/** Sample reports and a Markdown inertness check for tests. Not used by production code. */
import type { Finding, ReviewReport, Scenario } from '@yomorai/schemas';

export const HEAD_SHA = 'b'.repeat(40);
export const BASE_SHA = 'a'.repeat(40);

export function sampleFinding(over: Partial<Finding> = {}): Finding {
  const id = over.id ?? 'F-001';
  return {
    id,
    category: 'functional',
    classification: 'confirmed_regression',
    severity: 'high',
    confidence: 0.9,
    route: '/checkout',
    viewport: 'desktop-1440',
    component: 'PayButton',
    intentRef: 'none',
    productionEvidence: ['ev-prod-1'],
    previewEvidence: ['ev-prev-1'],
    observation: {
      id: 'obs-' + id,
      category: over.category ?? 'functional',
      kind: 'missing_control',
      summary: 'The Pay button is missing in preview',
      route: over.route ?? '/checkout',
      viewport: 'desktop-1440',
      scenarioId: 'sc-1',
      checkpoint: 'final',
      component: null,
      selector: 'button#pay',
      region: null,
      facts: {},
      productionEvidence: ['ev-prod-1'],
      previewEvidence: ['ev-prev-1'],
      deterministicFailure: true,
      environmentalCause: null,
      severityHint: 'high',
      completeness: 1,
      previewOnly: false,
    },
    assessment: { explanation: 'The checkout form no longer renders its submit control.', model: 'reasoning-model-1', promptVersion: 'classify-v1', visualDescription: null },
    explanation: 'The Pay button is missing in preview',
    recommendedAction: 'Restore the submit control.',
    evidenceCompleteness: 1,
    environmentalCause: null,
    gate: { proposed: 'confirmed_regression', proposedSeverity: 'high', decided: 'confirmed_regression', decidedSeverity: 'high', rules: [] },
    ...over,
  };
}

export function sampleScenario(over: Partial<Scenario> = {}): Scenario {
  return {
    id: 'sc-1',
    name: 'Checkout loads',
    route: '/checkout',
    viewport: 'desktop-1440',
    authProfile: null,
    sources: ['configured'],
    impact: 'configured',
    priority: 200,
    requires: [],
    steps: [{ action: 'navigate', path: '/checkout' }],
    removedInProduction: [],
    productionStopBefore: null,
    status: 'compared',
    notes: [],
    ...over,
  };
}

export function sampleReport(over: Partial<ReviewReport> = {}): ReviewReport {
  return {
    reviewId: 'rev_1',
    target: { repository: 'acme/shop', prNumber: 7, baseSha: BASE_SHA, headSha: HEAD_SHA },
    generatedAt: '2026-11-30T10:00:00.000Z',
    deployments: [],
    baseline: 'matches_base',
    intent: {
      summary: 'Restyles the checkout button.',
      items: [
        {
          id: 'I-1',
          kind: 'expected_visual_change',
          statement: 'The Pay button becomes green',
          basis: 'description',
          source: 'description',
          quote: 'The Pay button becomes green',
          routes: ['/checkout'],
          components: [],
          categories: ['visual'],
        },
      ],
      affectedRoutes: [],
      affectedComponents: [],
      dataDependencies: [],
      navigation: [],
      uncertainty: { level: 'low', reasons: [], openQuestions: [] },
      suspiciousContent: [],
      inferredBy: { model: null, promptVersion: null },
    },
    scenarios: [sampleScenario()],
    findings: [sampleFinding()],
    evidenceGaps: [],
    performance: [],
    categories: { functional: { status: 'completed' } },
    ignoredRuntimeEvents: [],
    maskedRegions: [],
    testCandidates: 0,
    partial: false,
    partialReasons: [],
    conclusion: 'failure',
    costUsd: 0.0123,
    ...over,
  };
}

/** A report with `payload` in every field that originates from the pull request, the pages or a model. */
export function hostileReport(payload: string): ReviewReport {
  const p = payload;
  const finding = (id: string, over: Partial<Finding>): Finding => {
    const base = sampleFinding({ id });
    return {
      ...base,
      route: '/' + p,
      component: p,
      observation: { ...base.observation, summary: p, selector: p, route: '/' + p },
      assessment: { explanation: p, model: p, promptVersion: p, visualDescription: p },
      explanation: p,
      recommendedAction: p,
      ...over,
    };
  };
  return sampleReport({
    partial: true,
    partialReasons: [p],
    conclusion: 'failure',
    intent: {
      summary: p,
      items: [{ id: 'I-1', kind: 'intended_change', statement: p, basis: 'title', source: 'title', quote: p, routes: [p], components: [p], categories: [] }],
      affectedRoutes: [],
      affectedComponents: [],
      dataDependencies: 'undiscoverable',
      navigation: [],
      uncertainty: { level: 'high', reasons: [p], openQuestions: [p] },
      suspiciousContent: [{ where: p, excerpt: p }],
      inferredBy: { model: p, promptVersion: p },
    },
    scenarios: [
      sampleScenario(),
      sampleScenario({ id: 'sc-2', name: p, route: '/' + p, status: 'skipped_limit', notes: [p] }),
      sampleScenario({ id: 'sc-3', name: p, route: '/' + p, status: 'preview_only', notes: [p] }),
    ],
    findings: [
      finding('F-001', {}),
      finding('F-002', { classification: 'unintended_change', severity: 'medium' }),
      finding('F-003', { classification: 'intended_change', severity: 'low' }),
      finding('F-004', { classification: 'environmental_difference', severity: 'info' }),
    ],
    evidenceGaps: [{ kind: 'screenshot', environment: 'preview', scenarioId: 'sc-2', checkpoint: 'final', reason: p }],
    performance: [
      {
        route: '/' + p,
        formFactor: 'desktop',
        provider: p,
        metrics: [
          {
            metric: p,
            production: { median: 1200, spread: 10, values: [1200] },
            preview: { median: null, spread: null, values: [null] },
            delta: null,
            threshold: null,
            verdict: 'not_measured',
            reason: p,
          },
        ],
      },
    ],
    categories: { visual: { status: 'partial', reason: p } },
    ignoredRuntimeEvents: [{ message: p, rule: p, count: 2 }],
    maskedRegions: [{ route: '/' + p, viewport: 'desktop-1440', selector: p, reason: p }],
  });
}

/** Removes code spans and fenced blocks, honouring backslash escapes and fence length. */
export function withoutCode(markdown: string): string {
  let out = '';
  let i = 0;
  while (i < markdown.length) {
    const ch = markdown[i]!;
    if (ch === '\\' && i + 1 < markdown.length) {
      out += ch + markdown[i + 1]!;
      i += 2;
      continue;
    }
    if (ch !== '`') {
      out += ch;
      i++;
      continue;
    }
    let n = 0;
    while (markdown[i + n] === '`') n++;
    let j = i + n;
    let close = -1;
    while (j < markdown.length) {
      if (markdown[j] !== '`') {
        j++;
        continue;
      }
      let m = 0;
      while (markdown[j + m] === '`') m++;
      if (m === n) {
        close = j;
        break;
      }
      j += m;
    }
    if (close === -1) {
      out += '⟨open-tick⟩';
      i += n;
    } else {
      out += '⟨code⟩';
      i = close + n;
    }
  }
  return out;
}

const ALLOWED_TAGS = new Set(['<details>', '</details>', '<summary>', '</summary>']);

/**
 * Everything in the Markdown that GitHub would treat as active: tags other
 * than the fixed `<details>` wrapper, mentions, images, links to anywhere but
 * `allowedLinkPrefix`, and bare URLs. An empty list means the text is inert.
 */
export function activeMarkup(markdown: string, allowedLinkPrefix: string | null = null): string[] {
  const problems: string[] = [];
  let text = withoutCode(markdown);
  if (text.includes('⟨open-tick⟩')) problems.push('unterminated code span');
  // Links written by the renderer, to the configured dashboard only.
  text = text.replace(/(?<![\\!])\[([^\]\n]*)\]\(([^)\s]*)\)/g, (whole, _label: string, url: string) => {
    if (allowedLinkPrefix && url.startsWith(allowedLinkPrefix)) return '⟨link⟩';
    problems.push('link: ' + whole.slice(0, 80));
    return '';
  });
  for (const m of text.matchAll(/<\/?[A-Za-z!?][^>\n]*>?/g)) if (!ALLOWED_TAGS.has(m[0])) problems.push('tag: ' + m[0].slice(0, 60));
  for (const m of text.matchAll(/@[A-Za-z0-9_-]/g)) problems.push('mention: ' + text.slice(m.index, m.index + 20));
  if (/(?<!\\)!\[/.test(text)) problems.push('image');
  if (/(?<!\\)\]\(/.test(text)) problems.push('link syntax');
  if (/(?<!\\)\]\[|(?<!\\)\]:/.test(text)) problems.push('reference link');
  if (/(https?|ftp):\/\//i.test(text)) problems.push('bare url');
  if (/\bwww\./i.test(text)) problems.push('www autolink');
  if (/&#/.test(text)) problems.push('numeric character reference');
  return problems;
}
