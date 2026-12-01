import { describe, expect, it } from 'vitest';
import { ScriptedModel } from '@yomorai/ai';
import { ManualClock, SequentialIds, type GitHubPort, type ModelRequest } from '@yomorai/core';
import { publisher } from '@yomorai/reporting';
import { RepoConfig, type PullRequestInfo } from '@yomorai/schemas';
import { createLocalEngine } from '../../packages/adapters-node/src/local.ts';
import { tokenBrowser } from '../contracts/image-redaction-harness.ts';
import { classifier } from './scripted-review.ts';

/**
 * VISUAL-008, LIFE-015, GH-005: the verdict does not depend on visual descriptions, so it is published as
 * soon as classification is done; the descriptions are added to the comment once, afterwards, and never
 * change the check run.
 */

const DESCRIPTION = 'A blue banner labelled New appears to the right of the account token.';
const describeAll = (r: ModelRequest) => {
  const text = r.messages
    .flatMap((m) => m.content)
    .map((c) => (c.type === 'text' ? c.text : ''))
    .join('\n');
  const ids = [...text.matchAll(/Observation (O-\d+)/g)].map((m) => m[1]!);
  const refs = JSON.parse(/Evidence ids you may cite: (\[[^\]]*\])/.exec(text)?.[1] ?? '[]') as string[];
  return JSON.stringify({
    descriptions: ids.map((id) => ({
      observationId: id,
      description: DESCRIPTION,
      location: 'top right',
      component: 'banner',
      severityEstimate: 'low',
      confidence: 0.7,
      evidenceRefs: refs.slice(0, 1),
    })),
  });
};

/** A vision model that answers only once released. */
function gatedVision(reply: (r: ModelRequest) => string | Promise<string>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { model: new ScriptedModel('scripted-vision', [async (r) => (await gate, reply(r))]), release: () => release() };
}

const pr: PullRequestInfo = {
  repository: 'acme/shop',
  number: 2,
  title: 'Account banner',
  body: 'Adds a banner.',
  labels: [],
  author: 'dev-ada',
  baseRef: 'main',
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  isFork: false,
  isDraft: false,
  files: [],
};
const deployments = {
  production: { environment: 'production' as const, url: 'https://app.example.com', provider: 'static', deploymentId: 'p', sha: 'a'.repeat(40), source: 'test', readyAt: null },
  preview: { environment: 'preview' as const, url: 'https://preview.example.com', provider: 'static', deploymentId: 'v', sha: 'b'.repeat(40), source: 'test', readyAt: null },
};
const config = () =>
  RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
      preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'static', url: 'https://preview.example.com' }] },
    },
    routes: { framework: 'none', discover: [], include: [{ path: '/account', critical: true }] },
    defaultViewports: ['desktop-1440'],
    analysis: { visual: { dynamicDetectors: false } },
    cache: { productionTtlMinutes: 0 },
  });

function fakeGitHub() {
  const calls: { kind: 'check' | 'comment'; status?: string; conclusion?: string; body?: string }[] = [];
  const github = {
    upsertCheckRun: async (c: { status: string; conclusion?: string }) => (calls.push({ kind: 'check', status: c.status, ...(c.conclusion ? { conclusion: c.conclusion } : {}) }), 1),
    upsertComment: async (_repo: string, _pr: number, _marker: string, body: string) => (calls.push({ kind: 'comment', body }), 1),
  } as unknown as GitHubPort;
  return { github, calls };
}

async function setup(
  visual: ScriptedModel | null,
  onPublish: (input: Parameters<ReturnType<typeof publisher>>[0], engine: Awaited<ReturnType<typeof createLocalEngine>>) => Promise<void> | void = () => {},
) {
  const { github, calls } = fakeGitHub();
  const publish = publisher(github);
  const reasoning = classifier();
  const engine: Awaited<ReturnType<typeof createLocalEngine>> = await createLocalEngine({
    repository: 'acme/shop',
    config: config(),
    configVersion: 'test',
    browser: tokenBrowser(),
    models: { visual, reasoning: reasoning.model },
    clock: new ManualClock(),
    ids: new SequentialIds(),
    actor: 'local:test',
    publish: async (input) => {
      await publish(input);
      await onPublish(input, engine);
    },
  });
  return { engine, calls, reasoning };
}

describe('verdict first, descriptions once', () => {
  it('[VISUAL-008, LIFE-015, GH-005] the check run is concluded before the descriptions exist; one comment edit adds them and the check run is not touched again', async () => {
    const vision = gatedVision(describeAll);
    const kinds: string[] = [];
    const { engine, calls, reasoning } = await setup(vision.model, (input) => {
      kinds.push(input.enrichment ? 'enrichment' : input.interim ? 'interim' : 'verdict');
      // The descriptions are released only once the verdict is out: the verdict cannot have waited for them.
      if (!input.enrichment && !input.interim) vision.release();
    });
    const outcome = await engine.review({ pr, deployments, only: { categories: ['visual'] } });
    expect(outcome.status, outcome.reason).toBe('succeeded');
    expect(kinds).toEqual(['verdict', 'enrichment']);
    // One completed check run with its conclusion; two comment versions.
    expect(calls.map((c) => c.kind)).toEqual(['check', 'comment', 'comment']);
    expect(calls[0]).toMatchObject({ status: 'completed' });
    const [first, second] = calls.filter((c) => c.kind === 'comment').map((c) => c.body!);
    expect(first).toContain('AI visual descriptions are being added');
    expect(first).not.toContain(DESCRIPTION);
    expect(second).toContain(DESCRIPTION);
    expect(second).not.toContain('AI visual descriptions are being added');
    // The classifier never saw a description (VISUAL-008).
    expect(reasoning.sent().join('\n')).not.toContain(DESCRIPTION);
    expect(reasoning.sent().join('\n')).not.toContain('visualDescription');
    // The stored report carries the descriptions, with the verdict unchanged.
    const report = (await engine.store.getReport(outcome.reviewId))!;
    expect(report.findings.some((f) => f.assessment?.visualDescription === DESCRIPTION)).toBe(true);
    expect(report.pendingDescriptions).toBeUndefined();
    expect(report.conclusion).toBe(calls[0]!.conclusion);
    const audit = await engine.store.listAudit({ repository: 'acme/shop', limit: 200 });
    expect(
      audit
        .filter((a) => a.action === 'result_published')
        .map((a) => a.reason)
        .sort(),
    ).toEqual(['enrichment_authorized', 'publication_authorized']);
    await engine.close();
  });

  it('[VISUAL-008] classifications, severities, the partial flag and the conclusion are the same with descriptions, with failed descriptions and with no vision model', async () => {
    const run = async (visual: ScriptedModel | null) => {
      const { engine } = await setup(visual);
      const outcome = await engine.review({ pr, deployments, only: { categories: ['visual'] } });
      expect(outcome.status, outcome.reason).toBe('succeeded');
      await engine.close();
      const r = outcome.report!;
      return {
        r,
        verdict: { conclusion: r.conclusion, partial: r.partial, partialReasons: r.partialReasons, findings: r.findings.map((f) => [f.observation.kind, f.classification, f.severity, f.confidence]) },
      };
    };
    const described = await run(new ScriptedModel('scripted-vision', [describeAll]));
    const failed = await run(new ScriptedModel('scripted-vision', [new Error('vision is down')]));
    const none = await run(null);
    expect(described.r.findings.some((f) => f.assessment?.visualDescription === DESCRIPTION)).toBe(true);
    expect(failed.verdict).toEqual(described.verdict);
    expect(none.verdict).toEqual(described.verdict);
    expect((failed.r.notes ?? []).join(' ')).toMatch(/not described/);
  });

  it('[LIFE-015] a push after the verdict supersedes the review: the comment is not edited and the check run keeps its conclusion', async () => {
    const vision = gatedVision(describeAll);
    const { engine, calls } = await setup(vision.model, (input, e) => {
      if (input.enrichment || input.interim) return;
      // A new commit arrives after the verdict and before the descriptions.
      e.coordinator.handlePullRequestEvent({
        deliveryId: 'd-push',
        action: 'synchronize',
        pr: { number: pr.number, headSha: 'c'.repeat(40), baseSha: pr.baseSha, baseRef: pr.baseRef, author: pr.author, isFork: false, isDraft: false, labels: [], seq: Number.MAX_SAFE_INTEGER },
      });
      vision.release();
    });
    const outcome = await engine.review({ pr, deployments, only: { categories: ['visual'] } });
    expect(outcome.status).toBe('stopped');
    expect(calls.map((c) => c.kind)).toEqual(['check', 'comment']);
    expect(calls[0]).toMatchObject({ status: 'completed' });
    expect(engine.coordinator.getReview(outcome.reviewId)!.state).toBe('superseded');
    await engine.close();
  });
});
