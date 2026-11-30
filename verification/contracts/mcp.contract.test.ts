/**
 * The MCP server against the real deployment API (`createApi` over a socket,
 * with the real coordinator, ledger, store and engine; see deployment.ts),
 * through the server's remote backend with an API token the API issued.
 * One test also runs the published `yomorai-mcp` entry point as a separate
 * process over stdio.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RepoConfig, type Deployment, type PullRequestInfo, type RepoConfigInput } from '@yomorai/schemas';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { createRemoteBackend, type BackendIo } from '../../apps/mcp/src/backend.ts';
import { createMcpServer, TOOL_NAMES } from '../../apps/mcp/src/server.ts';
import { SHA_BASE, SHA_HEAD } from '../e2e/review.ts';
import { mutating, serveVariant, type SampleServer } from '../e2e/sample.ts';
import { recordingBrowser, startDeployment, type TestDeployment } from './deployment.ts';

const REPO = 'acme/shop';
const PROFILE_SECRET = 'profile-secret-Zq81xLw0';
const root = fileURLToPath(new URL('../..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'yomorai-mcp-contract-'));

const pr = (number: number): PullRequestInfo => ({ repository: REPO, number, title: 'Round the primary button', body: '', labels: [], author: 'dev-ada', baseRef: 'main', baseSha: SHA_BASE, headSha: SHA_HEAD, isFork: false, isDraft: false, files: [] });
const deployment = (environment: 'production' | 'preview', url: string): Deployment => ({ environment, url, provider: 'static', deploymentId: environment + '-1', sha: environment === 'preview' ? SHA_HEAD : SHA_BASE, source: 'configured', readyAt: null });

const config = (production: string, preview: string, over: Partial<RepoConfigInput> = {}): RepoConfig =>
  RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: [new URL(production).origin], discovery: [{ type: 'static', url: production }] },
      preview: { origins: [new URL(preview).origin], discovery: [{ type: 'static', url: preview }] },
    },
    routes: { discover: [], include: [{ path: '/', critical: true }] },
    defaultViewports: ['desktop-1440'],
    authProfiles: { shopper: { mode: 'human_assisted', environment: 'preview', origins: [new URL(preview).origin] } },
    ...over,
  });

const PERMISSIONS = { 'maint-mia': 'admin', 'writer-wes': 'write', 'reader-rae': 'read' } as const;

interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content: { type: string; text?: string }[];
}
const closers: (() => Promise<unknown>)[] = [];

async function mcp(d: TestDeployment, token: string): Promise<{ call(name: string, args: Record<string, unknown>): Promise<ToolResult> }> {
  const io: BackendIo = { env: { HOME: join(tmp, 'home'), YOMORAI_URL: d.url, YOMORAI_TOKEN: token }, cwd: tmp, fetch };
  const server = createMcpServer({ backend: createRemoteBackend(io, { url: d.url, token }), io, dataDir: join(tmp, 'data') });
  const client = new Client({ name: 'contract-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  closers.push(() => client.close(), () => server.close());
  return { call: async (name, args) => (await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 })) as ToolResult };
}

const errorOf = (r: ToolResult) => (r.structuredContent as { error: { code: string; retryable: boolean; message: string } }).error;

afterAll(async () => {
  for (const close of closers.reverse()) await close().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
});

describe('MCP against the deployment API: approval, budget and secrets', () => {
  const browser = recordingBrowser();
  let d: TestDeployment;
  let reviewToken: string;
  beforeAll(async () => {
    d = await startDeployment({ repository: REPO, config: config('https://app.example.com', 'https://preview.example.com'), browser, pulls: [pr(21), pr(22)], deployments: () => ({ production: deployment('production', 'https://app.example.com'), preview: deployment('preview', 'https://preview.example.com') }), permissions: PERMISSIONS, secretValues: [PROFILE_SECRET] });
    closers.push(() => d.close());
    reviewToken = await d.token('maint-mia', ['read', 'review']);
  });

  it('[MCP-004] start_review on a pull request that needs approval returns pending_approval and nothing executes until a maintainer approves that commit', async () => {
    const agent = await mcp(d, reviewToken);
    const r = await agent.call('start_review', { repository: REPO, prNumber: 21 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ status: 'pending_approval', started: false, backend: 'remote' });
    const reviewId = (r.structuredContent as { reviewId: string }).reviewId;
    // The deployment created the review and left it waiting: no execution, no browser.
    expect(d.engine.coordinator.getReview(reviewId)!.state).toBe('pending_approval');
    expect(d.executed).toEqual([]);
    expect(browser.executions).toEqual([]);
    expect((await d.engine.store.listAudit({ limit: 100 })).map((a) => a.action)).not.toContain('execution_started');
    // Asking again does not start it either.
    const again = await agent.call('start_review', { repository: REPO, prNumber: 21 });
    expect(again.structuredContent).toMatchObject({ reviewId, status: 'pending_approval', started: false });
    expect(d.executed).toEqual([]);
    expect((await agent.call('get_review_status', { reviewId })).structuredContent).toMatchObject({ status: 'pending_approval', terminal: false });

    // MCP has no way to approve: no tool does it, and its token cannot.
    expect(TOOL_NAMES.some((t) => /approve/.test(t))).toBe(false);
    expect(errorOf(await agent.call('approve', { reviewId })).code).toBe('invalid_input');
    const viaToken = await fetch(d.url + '/api/reviews/' + reviewId + '/approve', { method: 'POST', headers: { authorization: 'Bearer ' + reviewToken, 'content-type': 'application/json' }, body: JSON.stringify({ sha: SHA_HEAD }) });
    expect(viaToken.status).toBe(403);
    expect(d.executed).toEqual([]);

    // A maintainer approves the exact head commit; only now does the engine run.
    const approved = await d.as('maint-mia', 'POST', '/api/reviews/' + reviewId + '/approve', { sha: SHA_HEAD });
    expect(approved.status).toBe(200);
    await d.idle();
    expect(d.executed).toEqual([reviewId]);
    expect(browser.executions.length).toBeGreaterThan(0);
    expect((await agent.call('get_review_status', { reviewId })).structuredContent).toMatchObject({ status: 'succeeded', terminal: true });
  });

  it('[MCP-004] tool results carry no secret value, no token and no raw storage state', async () => {
    // A maintainer stores the profile's secret; the engine must never hand it out.
    const put = await d.as('maint-mia', 'PUT', '/api/repos/' + REPO + '/auth-profiles/preview/shopper', { storageState: { cookies: [{ name: 'session', value: PROFILE_SECRET, domain: 'preview.example.com', path: '/' }] }, credentials: { password: PROFILE_SECRET } });
    expect(put.status).toBe(200);
    const agent = await mcp(d, reviewToken);
    const reviewId = (await agent.call('start_review', { repository: REPO, prNumber: 21 })).structuredContent!.reviewId as string;
    const results: ToolResult[] = [];
    for (const [name, args] of [
      ['get_review_status', { reviewId }],
      ['list_findings', { reviewId }],
      ['get_affected_routes', { reviewId }],
      ['generate_test_candidates', { reviewId, includeCode: true }],
      ['start_review', { repository: REPO, prNumber: 22 }],
      ['get_review_status', { reviewId: 'rev_missing' }],
    ] as const) results.push(await agent.call(name, args));
    const everything = JSON.stringify(results);
    expect(everything).not.toContain(PROFILE_SECRET);
    expect(everything).not.toContain(reviewToken);
    expect(everything).not.toMatch(/storageState|"cookies"|"encrypted"|keyHex|tokenHash/);
    // The status carries what a caller needs, not the stored record.
    expect(Object.keys(results[0]!.structuredContent!).sort()).toEqual(['categories', 'conclusion', 'failure', 'findingCounts', 'headSha', 'partial', 'prNumber', 'repository', 'reviewId', 'stages', 'status', 'terminal']);
  });

  it('[MCP-003] failures from the deployment keep a stable code and retryability', async () => {
    const agent = await mcp(d, reviewToken);
    expect(errorOf(await agent.call('get_review_status', { reviewId: 'rev_unknown' }))).toMatchObject({ code: 'not_found', retryable: false });
    expect(errorOf(await agent.call('list_findings', { reviewId: 'rev_unknown' }))).toMatchObject({ code: 'not_found', retryable: false });
    expect(errorOf(await agent.call('start_review', { repository: REPO, prNumber: 999 }))).toMatchObject({ code: 'not_found', retryable: false });
    expect(errorOf(await agent.call('start_review', { repository: 'other/repo', prNumber: 21 })).retryable).toBe(false);
    const readOnly = await mcp(d, await d.token('maint-mia', ['read']));
    expect(errorOf(await readOnly.call('start_review', { repository: REPO, prNumber: 21 }))).toMatchObject({ code: 'not_authorized', retryable: false });
    const revoked = await mcp(d, 'yom_' + '0'.repeat(64));
    expect(errorOf(await revoked.call('get_review_status', { reviewId: 'rev_unknown' }))).toMatchObject({ code: 'not_authorized', retryable: false });
    const unreachable = await mcp({ ...d, url: 'http://127.0.0.1:9' }, reviewToken);
    expect(errorOf(await unreachable.call('get_review_status', { reviewId: 'rev_unknown' }))).toMatchObject({ code: 'provider_unavailable', retryable: true });
  });
});

describe('MCP against the deployment API: budget', () => {
  const browser = recordingBrowser();
  let d: TestDeployment;
  beforeAll(async () => {
    // A per-review budget smaller than one browser execution costs.
    const tight = config('https://app.example.com', 'https://preview.example.com', { budgets: { perReviewUsd: 0.0001 } });
    d = await startDeployment({ repository: REPO, config: tight, browser, pulls: [pr(31)], deployments: () => ({ production: deployment('production', 'https://app.example.com'), preview: deployment('preview', 'https://preview.example.com') }), permissions: PERMISSIONS });
    closers.push(() => d.close());
  });

  it('[MCP-004, MCP-003] a review started through MCP stops at the budget: budget_exhausted, nothing executed, nothing left reserved', async () => {
    const agent = await mcp(d, await d.token('maint-mia', ['read', 'review']));
    const reviewId = (await agent.call('start_review', { repository: REPO, prNumber: 31 })).structuredContent!.reviewId as string;
    expect((await d.as('maint-mia', 'POST', '/api/reviews/' + reviewId + '/approve', { sha: SHA_HEAD })).status).toBe(200);
    await d.idle();
    expect(d.executed).toEqual([reviewId]);
    // The reservation is made before the browser is used, so the browser was never called.
    expect(browser.executions).toEqual([]);
    expect(d.engine.ledger.openReservations()).toEqual([]);
    const status = (await agent.call('get_review_status', { reviewId })).structuredContent as { status: string; terminal: boolean; failure: { code: string } | null };
    expect(status).toMatchObject({ status: 'budget_exhausted', terminal: true });
    expect(status.failure?.code).toBe('budget_exhausted');
  });
});

describe('MCP against the deployment API: production guard', () => {
  let production: SampleServer;
  let preview: SampleServer;
  let d: TestDeployment;
  const browser = localChromiumProvider();
  beforeAll(async () => {
    [production, preview] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('baseline', SHA_HEAD)]);
    const cfg = config(production.url, preview.url, {
      routes: { discover: [], include: [] },
      scenarios: [{
        id: 'checkout',
        route: '/checkout',
        steps: [
          { action: 'navigate', path: '/checkout' },
          { action: 'type', target: { label: 'Full name' }, text: 'Test Person', clear: true },
          { action: 'type', target: { label: 'Email' }, text: 'test@example.com', clear: true },
          { action: 'type', target: { label: 'Address' }, text: '1 Test Street', clear: true },
          { action: 'click', target: { role: 'button', name: 'Place order' } },
        ],
      }],
    });
    d = await startDeployment({ repository: REPO, config: cfg, browser, pulls: [pr(41)], deployments: () => ({ production: deployment('production', production.url), preview: deployment('preview', preview.url) }), permissions: PERMISSIONS });
    closers.push(() => d.close(), () => browser.close(), () => production.close(), () => preview.close());
  }, 240_000);

  it('[MCP-004] a review started through MCP sends nothing that changes data to production', async () => {
    const agent = await mcp(d, await d.token('maint-mia', ['read', 'review']));
    const reviewId = (await agent.call('start_review', { repository: REPO, prNumber: 41 })).structuredContent!.reviewId as string;
    production.reset();
    preview.reset();
    expect((await d.as('maint-mia', 'POST', '/api/reviews/' + reviewId + '/approve', { sha: SHA_HEAD })).status).toBe(200);
    await d.idle();
    expect((await agent.call('get_review_status', { reviewId })).structuredContent).toMatchObject({ status: 'succeeded', terminal: true });
    // Preview placed the order; production never received a state-changing request.
    expect(mutating(preview).length).toBeGreaterThan(0);
    expect(mutating(production)).toEqual([]);
    expect(production.requests().length).toBeGreaterThan(0);
  }, 240_000);
});

describe('MCP server process', () => {
  it('[MCP-001] the yomorai-mcp entry point lists all seven tools with input and output schemas over stdio, and answers from the deployment', async () => {
    const d = await startDeployment({ repository: REPO, config: config('https://app.example.com', 'https://preview.example.com'), browser: recordingBrowser(), pulls: [pr(51)], deployments: () => ({ production: deployment('production', 'https://app.example.com'), preview: deployment('preview', 'https://preview.example.com') }), permissions: PERMISSIONS });
    closers.push(() => d.close());
    const token = await d.token('maint-mia', ['read', 'review']);
    const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'apps/mcp/src/bin.ts')], cwd: tmp, env: { PATH: process.env.PATH ?? '', HOME: join(tmp, 'home'), YOMORAI_URL: d.url, YOMORAI_TOKEN: token }, stderr: 'pipe' });
    const client = new Client({ name: 'stdio-client', version: '0.0.0' });
    await client.connect(transport);
    closers.push(() => client.close());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools).toHaveLength(7);
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe('object');
      expect(t.outputSchema?.type, t.name).toBe('object');
      expect(Object.keys(t.outputSchema?.properties ?? {}), t.name).toContain('error');
    }
    const started = (await client.callTool({ name: 'start_review', arguments: { repository: REPO, prNumber: 51 } })) as ToolResult;
    expect(started.structuredContent).toMatchObject({ status: 'pending_approval', started: false, backend: 'remote' });
    const reviewId = started.structuredContent!.reviewId as string;
    const status = (await client.callTool({ name: 'get_review_status', arguments: { reviewId } })) as ToolResult;
    expect(status.structuredContent).toMatchObject({ reviewId, status: 'pending_approval', repository: REPO, prNumber: 51, headSha: SHA_HEAD });
    expect(JSON.stringify([started, status])).not.toContain(token);
  }, 60_000);

  it('[MCP-002] verify_change through the entry point finds the layout-breaking regression, then reports clean once it is fixed', async () => {
    const [baseline, broken, fixed] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('functional-regression', SHA_HEAD), serveVariant('baseline', SHA_HEAD)]);
    closers.push(() => baseline.close(), () => broken.close(), () => fixed.close());
    // No deployment configured: the local backend, in its own data directory. HOME stays the user's: that is where the browser is installed.
    const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'apps/mcp/src/bin.ts')], cwd: tmp, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? tmp, ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}), YOMORAI_DATA_DIR: join(tmp, 'local-data') }, stderr: 'pipe' });
    const client = new Client({ name: 'stdio-agent', version: '0.0.0' });
    await client.connect(transport);
    closers.push(() => client.close());
    type Verify = { status: string; reviewId: string; findings: { kind: string; classification: string }[] };
    const verify = async (changedUrl: string) =>
      ((await client.callTool({ name: 'verify_change', arguments: { baselineUrl: baseline.url, changedUrl, routes: ['/products'], viewports: ['desktop-1440'], categories: ['functional'] } }, undefined, { timeout: 170_000 })) as ToolResult).structuredContent as Verify;
    const first = await verify(broken.url);
    expect(first.status, JSON.stringify(first)).toBe('issues');
    expect(first.findings.some((f) => f.kind === 'broken_modal' && f.classification === 'confirmed_regression')).toBe(true);
    const second = await verify(fixed.url);
    expect(second.status).toBe('clean');
    expect(second.findings).toEqual([]);
    // Both reviews are kept and readable by id.
    const status = ((await client.callTool({ name: 'get_review_status', arguments: { reviewId: first.reviewId } })) as ToolResult).structuredContent;
    expect(status).toMatchObject({ status: 'succeeded', terminal: true });
  }, 400_000);
});
