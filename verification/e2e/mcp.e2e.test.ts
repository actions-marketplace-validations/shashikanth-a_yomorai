/** The MCP server over the SDK's in-memory transport, against locally served sample-app variants. */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@yomorai/security';
import { openLocalState } from '../../apps/cli/src/local.ts';
import { startFakeDeployment, type FakeDeployment } from '../../apps/cli/src/testing.ts';
import { createLocalBackend, createRemoteBackend, type Backend, type BackendIo } from '../../apps/mcp/src/backend.ts';
import { createMcpServer, TOOL_NAMES } from '../../apps/mcp/src/server.ts';
import { SHA_BASE, SHA_HEAD } from './review.ts';
import { serveVariant, type SampleServer } from './sample.ts';

const ROUTE = '/products';
const PLANTED = 'planted-session-secret-7f3a9c21';
const root = mkdtempSync(join(tmpdir(), 'yomorai-mcp-'));
const closers: (() => Promise<unknown>)[] = [];
let baseline: SampleServer;
let same: SampleServer;
let regression: SampleServer;
let api: FakeDeployment;
let local: Client;
let localIo: BackendIo;

interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
}

async function connect(backend: Backend, io: BackendIo): Promise<Client> {
  const server = createMcpServer({ backend, io, dataDir: join(io.cwd, '.yomorai', 'data'), onError: (tool, error) => console.error(tool, error) });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  closers.push(
    () => client.close(),
    () => server.close(),
  );
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown>): Promise<ToolResult> =>
  (await client.callTool({ name, arguments: args }, undefined, { timeout: 170_000 })) as ToolResult;

type Summary = { id: string; kind: string; classification: string; route: string; category: string };
let before: ToolResult;

beforeAll(async () => {
  [baseline, same, regression, api] = await Promise.all([
    serveVariant('baseline', SHA_BASE),
    serveVariant('baseline', SHA_BASE),
    serveVariant('functional-regression', SHA_HEAD),
    startFakeDeployment({ permission: 'write' }),
  ]);
  const cwd = join(root, 'local');
  mkdirSync(cwd, { recursive: true });
  localIo = { env: { HOME: join(root, 'home'), SESSION_SECRET: PLANTED }, cwd, fetch };
  local = await connect(createLocalBackend(localIo), localIo);
  before = await call(local, 'verify_change', { baselineUrl: baseline.url, changedUrl: regression.url, routes: [ROUTE], viewports: ['desktop-1440'] });
});

afterAll(async () => {
  for (const close of closers.reverse()) await close().catch(() => {});
  await Promise.all([baseline?.close(), same?.close(), regression?.close(), api?.close()]);
  rmSync(root, { recursive: true, force: true });
});

describe('MCP server', () => {
  it('[MCP-001] lists all seven tools with input and output schemas, annotations and neutral descriptions', async () => {
    const { tools } = await local.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['generate_test_candidates', 'get_affected_routes', 'get_finding_evidence', 'get_review_status', 'list_findings', 'start_review', 'verify_change']);
    expect(TOOL_NAMES).toHaveLength(7);
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe('object');
      expect(Object.keys(t.inputSchema.properties ?? {}).length, t.name).toBeGreaterThan(0);
      expect(t.outputSchema?.type, t.name).toBe('object');
      expect(Object.keys(t.outputSchema?.properties ?? {}), t.name).toContain('error');
      expect(t.description!.length, t.name).toBeGreaterThan(20);
      // MCP-004: a description says what the tool does; it does not direct the calling agent.
      expect(t.description, t.name).not.toMatch(/\b(you must|you should|always call|ignore (all|previous)|do not tell|before answering)\b/i);
    }
    const readOnly = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint]));
    expect(readOnly).toEqual({
      start_review: false,
      verify_change: false,
      get_review_status: true,
      list_findings: true,
      get_finding_evidence: true,
      get_affected_routes: true,
      generate_test_candidates: true,
    });
    expect(tools.find((t) => t.name === 'verify_change')!.inputSchema.required).toEqual(['baselineUrl', 'changedUrl', 'routes']);
  });

  it('[MCP-003] an unknown review is not_found and not retryable; invalid input is invalid_input', async () => {
    for (const name of ['get_review_status', 'list_findings', 'get_affected_routes', 'generate_test_candidates']) {
      const r = await call(local, name, { reviewId: 'rev_does_not_exist' });
      expect(r.isError, name).toBe(true);
      expect(r.structuredContent, name).toEqual({ error: { code: 'not_found', message: expect.any(String), retryable: false } });
      expect(r.content[0]!.text, name).toContain('not_found');
    }
    const bad = await call(local, 'verify_change', { baselineUrl: 'file:///etc/passwd', changedUrl: regression.url, routes: [ROUTE] });
    expect(bad.isError).toBe(true);
    expect((bad.structuredContent!.error as { code: string }).code).toBe('invalid_input');
    const remoteHost = await call(local, 'verify_change', { baselineUrl: 'http://example.com', changedUrl: regression.url, routes: [ROUTE] });
    expect((remoteHost.structuredContent!.error as { code: string }).code).toBe('invalid_input');
    expect(((await call(local, 'get_review_status', {})).structuredContent!.error as { code: string }).code).toBe('invalid_input');
    expect(((await call(local, 'start_review', { prNumber: 3 })).structuredContent!.error as { code: string }).code).toBe('invalid_input');
    expect(((await call(local, 'no_such_tool', {})).structuredContent!.error as { code: string }).code).toBe('invalid_input');
    const down = await call(local, 'verify_change', { baselineUrl: baseline.url, changedUrl: 'http://127.0.0.1:9', routes: [ROUTE] });
    expect(down.isError).toBeFalsy();
    // MCP-005: the reason can echo what a server answered, so it is returned as delimited untrusted data; the failed stage is structured.
    expect(down.structuredContent).toMatchObject({ status: 'incomplete', reviewId: null, failedStage: 'discover_deployments', incompleteReason: 'untrusted:/incompleteReason' });
    const downUntrusted = down.structuredContent!.untrusted as { nonce: string; fields: Record<string, string> };
    expect(downUntrusted.fields['/incompleteReason']).toMatch(
      new RegExp('^<untrusted-data nonce="' + downUntrusted.nonce + '">[^]*discover_deployments[^]*</untrusted-data nonce="' + downUntrusted.nonce + '">$'),
    );
  });

  it('[MCP-002] verify_change returns the regression before the fix and not after it', async () => {
    expect(before.isError, JSON.stringify(before.structuredContent)).toBeFalsy();
    const first = before.structuredContent as { status: string; reviewId: string; findings: Summary[]; allowlistedOrigins: string[]; gaps: unknown[] };
    expect(first.status).toBe('issues');
    expect(first.findings.some((f) => f.kind === 'broken_modal' && f.classification === 'confirmed_regression' && f.route === ROUTE)).toBe(true);
    // The two origins were added to this run's allowlists, and the result says so.
    expect(first.allowlistedOrigins).toEqual([new URL(baseline.url).origin + ' (production)', new URL(regression.url).origin + ' (preview)']);
    expect(before.content[0]!.text).toContain('added to the allowlists for this run only');
    // MCP-005: what the findings say about the page is delimited untrusted data; ids, classifications and routes are not.
    const untrusted = before.structuredContent!.untrusted as { notice: string; nonce: string; fields: Record<string, string> };
    expect(untrusted.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(untrusted.notice).toMatch(/untrusted data/i);
    const broken = first.findings.find((f) => f.kind === 'broken_modal')!;
    const at = first.findings.indexOf(broken);
    expect((broken as Summary & { summary: string }).summary).toBe('untrusted:/findings/' + at + '/summary');
    const delimited = new RegExp('^<untrusted-data nonce="' + untrusted.nonce + '">[^]*</untrusted-data nonce="' + untrusted.nonce + '">$');
    expect(untrusted.fields['/findings/' + at + '/summary']).toMatch(delimited);
    for (const value of Object.values(untrusted.fields)) expect(value).toMatch(delimited);
    expect(before.content[0]!.text).toContain(untrusted.fields['/findings/' + at + '/summary']);
    // The baseline was treated as production: nothing that changes data was sent to it.
    expect(baseline.requests().filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method))).toEqual([]);

    const after = (await call(local, 'verify_change', { baselineUrl: baseline.url, changedUrl: same.url, routes: [ROUTE], viewports: ['desktop-1440'] })).structuredContent as {
      status: string;
      reviewId: string;
      findings: Summary[];
      incompleteReason: string | null;
      untrusted?: unknown;
    };
    expect(after.findings.some((f) => f.kind === 'broken_modal')).toBe(false);
    expect(after.findings.filter((f) => f.classification === 'confirmed_regression' || f.classification === 'unintended_change')).toEqual([]);
    expect(after.status, JSON.stringify({ incompleteReason: after.incompleteReason, untrusted: after.untrusted })).toBe('clean');
    expect(after.reviewId).not.toBe(first.reviewId);

    // The review made by verify_change is readable through the other tools.
    const status = (await call(local, 'get_review_status', { reviewId: first.reviewId })).structuredContent as { status: string; terminal: boolean; findingCounts: Record<string, number> };
    expect(status).toMatchObject({ status: 'succeeded', terminal: true });
    expect(status.findingCounts.confirmed_regression).toBeGreaterThan(0);
    const listed = (await call(local, 'list_findings', { reviewId: first.reviewId, classification: ['confirmed_regression'] })).structuredContent as { findings: Summary[] };
    expect(listed.findings.length).toBeGreaterThan(0);
    expect(listed.findings.every((f) => f.classification === 'confirmed_regression')).toBe(true);
    const routes = (await call(local, 'get_affected_routes', { reviewId: first.reviewId })).structuredContent as { uncertainty: { level: string }; scenarios: { route: string }[] };
    expect(routes.uncertainty.level).toBe('high');
    expect(routes.scenarios.some((s) => s.route === ROUTE)).toBe(true);
    const tests = await call(local, 'generate_test_candidates', { reviewId: first.reviewId, includeCode: false });
    expect(tests.isError).toBeFalsy();
    expect(Array.isArray((tests.structuredContent as { candidates: unknown[] }).candidates)).toBe(true);
  });

  it('[MCP-004] start_review on a pull request that needs approval returns pending_approval and starts nothing', async () => {
    const io: BackendIo = { env: { HOME: join(root, 'home'), YOMORAI_TOKEN: api.token }, cwd: join(root, 'remote'), fetch };
    mkdirSync(io.cwd, { recursive: true });
    const remote = await connect(createRemoteBackend(io, { url: api.url, token: api.token }), io);
    api.plan = { startState: 'pending_approval', then: ['running', 'succeeded'] };
    const r = await call(remote, 'start_review', { repository: 'acme/shop', prNumber: 21 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ status: 'pending_approval', started: false, backend: 'remote' });
    expect(r.content[0]!.text).toContain('Nothing has been executed');
    const reviewId = (r.structuredContent as { reviewId: string }).reviewId;
    // One request was made: the submission. The server neither approved nor followed the review.
    const made = api.requests.map((q) => q.method + ' ' + q.path);
    expect(made).toEqual(['POST /api/repos/acme/shop/reviews']);
    expect(api.requests[0]).toMatchObject({ client: 'mcp', authorization: 'Bearer ' + api.token });
    expect(api.reviews.get(reviewId)!.review.state).toBe('pending_approval');
    expect((await call(remote, 'get_review_status', { reviewId })).structuredContent).toMatchObject({ status: 'pending_approval', terminal: false });
    // Errors of the deployment keep their code; the token is in no result.
    const denied = await call(remote, 'start_review', { repository: 'other/repo', prNumber: 1 });
    expect(denied.structuredContent).toEqual({ error: { code: 'not_found', message: expect.any(String), retryable: false } });
    expect(JSON.stringify([r, denied])).not.toContain(api.token);
  });

  it('[MCP-004] the evidence tool returns metadata and verification status, images only on request, and never a planted secret', async () => {
    const reviewId = (before.structuredContent as { reviewId: string }).reviewId;
    const target = (before.structuredContent as { findings: Summary[] }).findings.find((f) => f.kind === 'broken_modal')!;

    // Plant a secret in stored evidence that the finding refers to: a captured request carrying a session value.
    const state = await openLocalState(join(localIo.cwd, '.yomorai', 'data'));
    const findings = await state.store.listFindings(reviewId);
    const finding = findings.find((f) => f.id === target.id)!;
    const template = (await state.store.getEvidence(finding.previewEvidence[0]!))!;
    const planted = new TextEncoder().encode(
      JSON.stringify(
        { events: [{ url: 'https://app.example.com/api/me?access_token=tok-abc123456', headers: 'authorization: Bearer abcdefgh12345678', note: 'session=' + PLANTED, padding: 'x'.repeat(8000) }] },
        null,
        2,
      ),
    );
    const sha256 = await sha256Hex(planted);
    await state.blobs.put(sha256, planted, 'application/json');
    await state.store.putEvidence({ ...template, id: 'ev_planted', kind: 'runtime_events', sha256, bytes: planted.byteLength, contentType: 'application/json' });
    // The finding is also given a real screenshot of the review and an image over the size limit.
    // The smallest preview capture of the review; a full-page capture of the sample app can exceed the
    // image limit, so a crop of its first 300 rows (real pixels, stored and hashed like any capture) is added.
    const shots = (await state.store.listEvidence(reviewId, { kind: 'screenshot', environment: 'preview' })).sort((a, b) => a.bytes - b.bytes);
    const source = PNG.sync.read(Buffer.from((await state.blobs.get(shots[0]!.sha256))!));
    const crop = new PNG({ width: source.width, height: Math.min(300, source.height) });
    PNG.bitblt(source, crop, 0, 0, source.width, crop.height, 0, 0);
    const cropBytes = new Uint8Array(PNG.sync.write(crop));
    const cropSha = await sha256Hex(cropBytes);
    await state.blobs.put(cropSha, cropBytes, 'image/png');
    const shot = { ...shots[0]!, id: 'ev_crop', sha256: cropSha, bytes: cropBytes.byteLength };
    await state.store.putEvidence(shot);
    const big = new Uint8Array(1_200_000).fill(7);
    const bigSha = await sha256Hex(big);
    await state.blobs.put(bigSha, big, 'image/png');
    await state.store.putEvidence({ ...shot, id: 'ev_big', sha256: bigSha, bytes: big.byteLength });
    await state.store.saveFindings(
      reviewId,
      findings.map((f) => (f.id === finding.id ? { ...f, previewEvidence: [...f.previewEvidence, 'ev_planted', shot.id, 'ev_big'] } : f)),
    );
    state.close();

    const plain = await call(local, 'get_finding_evidence', { reviewId, findingId: target.id });
    expect(plain.isError).toBeFalsy();
    const meta = plain.structuredContent as { supported: boolean; evidence: { id: string; kind: string; status: string; sha256: string; image?: string; text?: string }[] };
    expect(meta.supported).toBe(true);
    expect(meta.evidence.length).toBeGreaterThan(1);
    expect(meta.evidence.every((e) => e.status === 'verified' && /^[0-9a-f]{64}$/.test(e.sha256))).toBe(true);
    // Not asked for: no image content and no text.
    expect(plain.content.every((c) => c.type === 'text')).toBe(true);
    expect(meta.evidence.every((e) => e.text === undefined)).toBe(true);
    expect(meta.evidence.filter((e) => e.kind === 'screenshot').every((e) => e.image === 'not_requested')).toBe(true);

    const full = await call(local, 'get_finding_evidence', { reviewId, findingId: target.id, includeImages: true, includeText: true });
    const detail = full.structuredContent as { evidence: { id: string; kind: string; bytes: number; image?: string; text?: string; truncated?: boolean }[]; notes: string[] };
    const screenshots = detail.evidence.filter((e) => e.kind === 'screenshot');
    expect(screenshots.length).toBeGreaterThan(0);
    for (const s of screenshots) expect(s.image).toBe(s.bytes <= 1_000_000 ? 'attached' : 'too_large');
    expect(screenshots.find((e) => e.id === 'ev_big')!.image).toBe('too_large');
    expect(screenshots.some((e) => e.image === 'attached')).toBe(true);
    const images = full.content.filter((c) => c.type === 'image');
    expect(images).toHaveLength(screenshots.filter((s) => s.image === 'attached').length);
    for (const i of images) expect(Buffer.from(i.data!, 'base64').byteLength).toBeLessThanOrEqual(1_000_000);
    const plantedOut = detail.evidence.find((e) => e.id === 'ev_planted')!;
    expect(plantedOut.truncated).toBe(true);
    expect(plantedOut.text!.length).toBeLessThanOrEqual(6000);
    expect(detail.notes.join('\n')).toContain('truncated');

    const everything = JSON.stringify([plain, full.structuredContent, full.content.filter((c) => c.type === 'text')]);
    expect(everything).not.toContain(PLANTED);
    expect(everything).not.toContain('tok-abc123456');
    expect(everything).not.toContain('abcdefgh12345678');
    expect(everything).not.toMatch(/storageState|"cookies"/);

    const unknown = await call(local, 'get_finding_evidence', { reviewId, findingId: 'nope' });
    expect(unknown.structuredContent).toEqual({ error: { code: 'not_found', message: expect.any(String), retryable: false } });
  });
});
