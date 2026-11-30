/** Sample values for tests. Not used by production code. */
import type { RepoConfigInput } from './config.ts';
import type { EvidenceMetadata } from './evidence.ts';
import type { Observation } from './finding.ts';
import type { ReviewTarget } from './review.ts';

export const SHA_A = 'a'.repeat(40);
export const SHA_B = 'b'.repeat(40);
export const SHA_C = 'c'.repeat(40);
export const HASH_1 = '1'.repeat(64);

export const sampleConfig = (over: Partial<RepoConfigInput> = {}): RepoConfigInput => ({
  version: 1,
  environments: {
    production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
    preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'github-deployments' }] },
  },
  ...over,
});

export const sampleTarget = (over: Partial<ReviewTarget> = {}): ReviewTarget => ({
  repository: 'acme/shop',
  prNumber: 7,
  baseSha: SHA_A,
  headSha: SHA_B,
  ...over,
});

export const sampleMetadata = (over: Partial<EvidenceMetadata> = {}): EvidenceMetadata => ({
  repository: 'acme/shop',
  prNumber: 7,
  commitSha: SHA_B,
  deploymentId: 'dep-1',
  environment: 'preview',
  route: '/checkout',
  viewport: 'desktop-1440',
  browserProvider: 'local-chromium',
  browserVersion: '140.0.0.0',
  timestamp: '2026-11-30T10:00:00.000Z',
  scenarioId: 'sc-1',
  executionId: 'ex-1',
  checkpoint: 'final',
  pass: 1,
  attempt: 1,
  ...over,
});

export const sampleObservation = (over: Partial<Observation> = {}): Observation => ({
  id: 'obs-1',
  category: 'visual',
  kind: 'layout_shift',
  summary: 'Button moved 24px down',
  route: '/checkout',
  viewport: 'desktop-1440',
  scenarioId: 'sc-1',
  checkpoint: 'final',
  component: null,
  selector: 'button#pay',
  region: { x: 10, y: 20, width: 100, height: 40 },
  facts: {},
  productionEvidence: ['ev-prod-1'],
  previewEvidence: ['ev-prev-1'],
  deterministicFailure: false,
  environmentalCause: null,
  severityHint: 'medium',
  completeness: 1,
  previewOnly: false,
  ...over,
});
