/** CLI-005: the CLI and the orchestrator run the same engine; with identical evidence they produce identical findings. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Deployment, PullRequestInfo, RepoConfig } from '@yomorai/schemas';
import { runLocalReview, type LocalReviewResult } from '../../apps/cli/src/local.ts';
import { normalizeFindings } from '../../apps/cli/src/parity.ts';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { recordingProvider, replayingProvider, reviewThroughOrchestrator } from '../contracts/parity-harness.ts';
import { SHA_BASE, SHA_HEAD } from '../e2e/review.ts';
import { serveVariant, type SampleServer } from '../e2e/sample.ts';

let baseline: SampleServer;
let regression: SampleServer;
const recorder = recordingProvider(localChromiumProvider());
let cli: LocalReviewResult;
let config: RepoConfig;
let deployments: { production: Deployment; preview: Deployment };

beforeAll(async () => {
  [baseline, regression] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('functional-regression', SHA_HEAD)]);
  cli = await runLocalReview({
    io: { env: {}, fetch },
    productionUrl: baseline.url,
    previewUrl: regression.url,
    loaded: null,
    scope: { routes: ['/products'], viewports: ['desktop-1440'] },
    noModels: true,
    performance: null,
    browser: recorder,
    withEngine: async (engine, reviewId) => {
      config = (await engine.store.getConfig(engine.coordinator.snapshot().repository))!.config;
      const all = await engine.store.listDeployments(reviewId);
      deployments = { production: all.find((d) => d.environment === 'production')!, preview: all.find((d) => d.environment === 'preview')! };
    },
  });
}, 300_000);

afterAll(async () => {
  await recorder.close();
  await Promise.all([baseline?.close(), regression?.close()]);
});

describe('one engine, two hosts', () => {
  it('[CLI-005] the parity fixture reviewed via the CLI and via the orchestrator gives equal findings after removing generated ids and times', async () => {
    expect(cli.status, cli.reason ?? '').toBe('succeeded');
    const target = cli.review!.target;
    // The pull request as the CLI described it: no GitHub data, so title and author are unknown.
    const pr: PullRequestInfo = {
      repository: target.repository,
      number: target.prNumber,
      title: '',
      body: '',
      labels: [],
      author: 'unknown',
      baseRef: 'unknown',
      baseSha: target.baseSha,
      headSha: target.headSha,
      isFork: false,
      isDraft: false,
      files: [],
    };
    const replay = replayingProvider(recorder.name, recorder.recorded);
    const orchestrated = await reviewThroughOrchestrator({ config, pr, deployments, browser: replay, only: { routes: ['/products'], viewports: ['desktop-1440'] }, storage: 'node' });
    expect(orchestrated.outcome.status, orchestrated.outcome.reason).toBe('succeeded');

    // The orchestrator asked for exactly the executions the CLI ran.
    const recordedCount = [...recorder.recorded.values()].reduce((n, list) => n + list.length, 0);
    expect(replay.requests).toHaveLength(recordedCount);

    const viaCli = normalizeFindings(cli.findings);
    const viaOrchestrator = normalizeFindings(orchestrated.outcome.report!.findings);
    expect(viaCli.length).toBeGreaterThan(0);
    expect(cli.findings.some((f) => f.observation.kind === 'broken_modal' && f.classification === 'confirmed_regression')).toBe(true);
    expect(viaOrchestrator).toEqual(viaCli);
    // Not trivially equal: identifiers really differed between the two runs.
    expect(orchestrated.outcome.report!.reviewId).not.toBe(cli.reviewId);
  }, 300_000);
});
