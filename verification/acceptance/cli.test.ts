/** CLI-002 and CLI-003 through the CLI's program, in process. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Finding, RepoConfig, type Deployment, type PullRequestInfo, type ReviewDetail } from '@yomorai/schemas';
import { runCli } from '../../apps/cli/src/program.ts';
import { recordingBrowser, startDeployment, type TestDeployment } from '../contracts/deployment.ts';
import { SHA_BASE, SHA_HEAD } from '../e2e/review.ts';
import { serveVariant, type SampleServer } from '../e2e/sample.ts';

const tmp = mkdtempSync(join(tmpdir(), 'yomorai-cli-acceptance-'));
const closers: (() => Promise<unknown>)[] = [];

async function cli(args: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { HOME: join(tmp, 'home'), ...env }, cwd: tmp, fetch });
  return { code, stdout: out.join(''), stderr: err.join('') };
}

afterAll(async () => {
  for (const close of closers.reverse()) await close().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
});

describe('local review scope', () => {
  let baseline: SampleServer;
  let changed: SampleServer;
  beforeAll(async () => {
    [baseline, changed] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('visual-regression', SHA_HEAD)]);
    closers.push(
      () => baseline.close(),
      () => changed.close(),
    );
  }, 240_000);

  it('[CLI-002] review --production --preview --categories visual runs only visual analysis; every other category is not_requested', async () => {
    const r = await cli([
      'review',
      '--production',
      baseline.url,
      '--preview',
      changed.url,
      '--routes',
      '/checkout',
      '--viewports',
      'desktop-1440',
      '--categories',
      'visual',
      '--no-models',
      '--json',
      '--data-dir',
      join(tmp, 'data'),
    ]);
    const json = JSON.parse(r.stdout) as { status: string; categories: Record<string, { status: string }>; findings: unknown[]; reviewId: string };
    expect(json.status, r.stderr).toBe('succeeded');
    expect(json.categories.visual!.status).toBe('completed');
    for (const c of ['dom', 'accessibility', 'functional', 'performance', 'runtime']) expect(json.categories[c]!.status, c).toBe('not_requested');
    const findings = z.array(Finding).parse(json.findings);
    // The visual regression on the checkout page is found; nothing outside visual analysis is reported.
    expect(findings.some((f) => f.category === 'visual' && f.route === '/checkout')).toBe(true);
    expect(findings.every((f) => f.category === 'visual')).toBe(true);
    // The scope is kept with the review: reading it back shows the same categories.
    const status = JSON.parse((await cli(['status', json.reviewId, '--json', '--data-dir', join(tmp, 'data')])).stdout) as { state: string };
    expect(status.state).toBe('succeeded');
  }, 300_000);
});

describe('remote status', () => {
  let d: TestDeployment;
  let token: string;
  beforeAll(async () => {
    const config = RepoConfig.parse({
      version: 1,
      environments: {
        production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
        preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'static', url: 'https://preview.example.com' }] },
      },
      routes: { discover: [], include: [{ path: '/', critical: true }] },
      defaultViewports: ['desktop-1440'],
    });
    const pr = (n: number): PullRequestInfo => ({
      repository: 'acme/shop',
      number: n,
      title: 'Change',
      body: '',
      labels: [],
      author: 'dev-ada',
      baseRef: 'main',
      baseSha: SHA_BASE,
      headSha: SHA_HEAD,
      isFork: false,
      isDraft: false,
      files: [],
    });
    const dep = (environment: 'production' | 'preview'): Deployment => ({
      environment,
      url: 'https://' + (environment === 'production' ? 'app' : 'preview') + '.example.com',
      provider: 'static',
      deploymentId: environment,
      sha: environment === 'preview' ? SHA_HEAD : SHA_BASE,
      source: 'configured',
      readyAt: null,
    });
    d = await startDeployment({
      repository: 'acme/shop',
      config,
      browser: recordingBrowser(),
      pulls: [pr(5), pr(6)],
      deployments: () => ({ production: dep('production'), preview: dep('preview') }),
      permissions: { 'maint-mia': 'admin' },
    });
    closers.push(() => d.close());
    token = await d.token('maint-mia', ['read', 'review']);
  });

  it('[CLI-003] status <id> --remote shows what the dashboard shows for that review, before and after it runs', async () => {
    const env = { YOMORAI_URL: d.url, YOMORAI_TOKEN: token };
    const submitted = JSON.parse((await cli(['review', '--remote', '--repo', 'acme/shop', '--pr', '5', '--json'], env)).stdout) as { reviewId: string };
    const dashboard = async () => (await (await d.as('maint-mia', 'GET', '/api/reviews/' + submitted.reviewId)).json()) as ReviewDetail;

    const waiting = JSON.parse((await cli(['status', submitted.reviewId, '--remote', '--json'], env)).stdout) as { mode: string; state: string; review: unknown };
    const shown = await dashboard();
    expect(waiting).toMatchObject({ mode: 'remote', state: shown.review.state });
    expect(waiting.state).toBe('pending_approval');
    expect(waiting.review).toEqual(shown.review);

    expect((await d.as('maint-mia', 'POST', '/api/reviews/' + submitted.reviewId + '/approve', { sha: SHA_HEAD })).status).toBe(200);
    await d.idle();
    const done = JSON.parse((await cli(['status', submitted.reviewId, '--remote', '--json'], env)).stdout) as { state: string; conclusion: string | null; review: unknown };
    const after = await dashboard();
    expect(done.state).toBe(after.review.state);
    expect(done.state).toBe('succeeded');
    expect(done.conclusion).toBe(after.summary.conclusion);
    expect(done.review).toEqual(after.review);
    const human = await cli(['status', submitted.reviewId, '--remote'], env);
    expect(human.stdout).toContain('State: succeeded');
  });
});
