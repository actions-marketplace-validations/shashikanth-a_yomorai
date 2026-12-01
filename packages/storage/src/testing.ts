/** Sample records for storage tests. Not used by production code. */
import type { EvidenceItem, EvidenceMetadata, Finding, IntentRecord, Review, ReviewReport, Scenario, TestCandidate, UsageEvent } from '@yomorai/schemas';
import { sampleMetadata, sampleObservation, sampleTarget } from '../../schemas/src/testing.ts';

export const T0 = '2026-11-30T10:00:00.000Z';
export const T0_MS = Date.parse(T0);
export const DAY_MS = 86_400_000;

export const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

export const sampleReview = (over: Partial<Review> = {}): Review => ({
  id: 'rev-1',
  target: sampleTarget(),
  state: 'pending_approval',
  trigger: 'pull_request',
  createdAt: T0,
  updatedAt: T0,
  stages: [{ stage: 'compare', status: 'pending', attempts: 0, startedAt: null, endedAt: null, errorCode: null, message: null }],
  approval: null,
  supersededBy: null,
  cancelReason: null,
  failure: null,
  configVersion: 'v1',
  traceId: 'trace-1',
  isFork: false,
  author: 'dev-ada',
  partial: false,
  ...over,
});

export const sampleEvidence = (over: Partial<Omit<EvidenceItem, 'metadata'>> & { metadata?: Partial<EvidenceMetadata> } = {}): EvidenceItem => ({
  id: 'ev-1',
  reviewId: 'rev-1',
  kind: 'screenshot',
  sha256: '1'.repeat(64),
  bytes: 4,
  contentType: 'image/png',
  expiresAt: null,
  ...over,
  metadata: sampleMetadata(over.metadata),
});

export const sampleScenario = (over: Partial<Scenario> = {}): Scenario => ({
  id: 'sc-1',
  name: 'Open filters',
  route: '/products',
  viewport: 'desktop-1440',
  authProfile: null,
  sources: ['changed_route'],
  impact: 'direct',
  priority: 100,
  requires: [],
  steps: [
    { action: 'navigate', path: '/products' },
    { action: 'click', target: { role: 'button', name: 'Open filters' } },
  ],
  removedInProduction: [],
  productionStopBefore: null,
  status: 'planned',
  notes: [],
  ...over,
});

export const sampleFinding = (over: Partial<Finding> = {}): Finding => ({
  id: 'F-001',
  category: 'visual',
  classification: 'unintended_change',
  severity: 'medium',
  confidence: 0.8,
  route: '/checkout',
  viewport: 'desktop-1440',
  component: 'unknown',
  intentRef: 'none',
  productionEvidence: ['ev-prod-1'],
  previewEvidence: ['ev-1'],
  observation: sampleObservation(),
  assessment: null,
  explanation: 'Button moved',
  recommendedAction: 'Check spacing',
  evidenceCompleteness: 1,
  environmentalCause: null,
  gate: { proposed: null, proposedSeverity: null, decided: 'unintended_change', decidedSeverity: 'medium', rules: ['no_proposal'] },
  ...over,
});

export const sampleIntent = (over: Partial<IntentRecord> = {}): IntentRecord => ({
  summary: 'Round the primary button',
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
      categories: [],
    },
  ],
  affectedRoutes: [],
  affectedComponents: [],
  dataDependencies: 'undiscoverable',
  navigation: [],
  uncertainty: { level: 'low', reasons: [], openQuestions: [] },
  suspiciousContent: [],
  inferredBy: { model: null, promptVersion: null },
  ...over,
});

export const sampleReport = (over: Partial<ReviewReport> = {}): ReviewReport => ({
  reviewId: 'rev-1',
  target: sampleTarget(),
  generatedAt: T0,
  deployments: [],
  baseline: 'unknown',
  intent: sampleIntent(),
  scenarios: [sampleScenario()],
  findings: [sampleFinding()],
  evidenceGaps: [],
  performance: [],
  categories: { visual: { status: 'completed' } },
  ignoredRuntimeEvents: [],
  maskedRegions: [],
  testCandidates: 0,
  partial: false,
  partialReasons: [],
  conclusion: 'neutral',
  costUsd: 0.12,
  ...over,
});

export const sampleCandidate = (over: Partial<TestCandidate> = {}): TestCandidate => ({
  id: 'tc-1',
  reviewId: 'rev-1',
  scenarioId: 'sc-1',
  name: 'filters open',
  route: '/products',
  preconditions: { viewport: 'desktop-1440', authProfile: null, seedSets: [] },
  steps: [{ action: 'navigate', path: '/products' }],
  expectedOutcome: 'The filter panel is visible',
  preservedBehaviour: 'Filters can be opened',
  evidenceRefs: ['ev-1'],
  code: "test('filters open', async () => {});",
  selfCheck: { status: 'passed', message: '' },
  state: 'proposed',
  decidedBy: null,
  decidedAt: null,
  ...over,
});

export const sampleUsage = (over: Partial<UsageEvent> = {}): UsageEvent => ({
  id: 'use-1',
  reviewId: 'rev-1',
  meter: 'browser_seconds',
  subject: 'local-chromium',
  quantity: 10,
  unitPriceUsd: 0.001,
  priceTableDate: '2026-11-01',
  costUsd: 0.01,
  at: T0,
  ...over,
});
