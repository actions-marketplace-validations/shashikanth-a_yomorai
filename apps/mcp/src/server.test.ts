import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFakeDeployment, type FakeDeployment } from '../../cli/src/testing.ts';
import { createLocalBackend, createRemoteBackend, type Backend, type BackendIo } from './backend.ts';
import { createMcpServer, TOOL_NAMES } from './server.ts';

const SECRET = 'planted-secret-value-77c1e0';
const root = mkdtempSync(join(tmpdir(), 'yomorai-mcp-unit-'));
const closers: (() => Promise<unknown>)[] = [];
let api: FakeDeployment;

interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content: { type: string; text?: string }[];
}

async function connect(backend: Backend, io: BackendIo): Promise<Client> {
  const server = createMcpServer({ backend, io, dataDir: join(root, 'data') });
  const client = new Client({ name: 'unit-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  closers.push(() => client.close(), () => server.close());
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => (await c.callTool({ name, arguments: args })) as ToolResult;

let local: Client;
let remote: Client;
beforeAll(async () => {
  api = await startFakeDeployment({ token: 'yom_' + SECRET, permission: 'write' });
  const localIo: BackendIo = { env: { HOME: join(root, 'home') }, cwd: root, fetch };
  local = await connect(createLocalBackend(localIo, { dataDir: join(root, 'local-data') }), localIo);
  const remoteIo: BackendIo = { env: { HOME: join(root, 'home'), YOMORAI_TOKEN: 'yom_' + SECRET, SESSION_SECRET: SECRET }, cwd: root, fetch };
  remote = await connect(createRemoteBackend(remoteIo, { url: api.url, token: 'yom_' + SECRET }), remoteIo);
});
afterAll(async () => {
  for (const close of closers.reverse()) await close().catch(() => {});
  await api.close();
  rmSync(root, { recursive: true, force: true });
});

describe('MCP tools', () => {
  it('[MCP-001] lists exactly the seven tools, each with an object input schema, an output schema and a description', async () => {
    const { tools } = await local.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['generate_test_candidates', 'get_affected_routes', 'get_finding_evidence', 'get_review_status', 'list_findings', 'start_review', 'verify_change']);
    expect([...TOOL_NAMES].sort()).toEqual(tools.map((t) => t.name).sort());
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe('object');
      expect(t.outputSchema?.type, t.name).toBe('object');
      expect(t.description!.length, t.name).toBeGreaterThan(20);
    }
    // Inputs are validated against the published schema: a call that violates it is refused before any work.
    const missing = await call(local, 'verify_change', { baselineUrl: 'http://127.0.0.1:1' });
    expect(missing.structuredContent).toMatchObject({ error: { code: 'invalid_input', retryable: false } });
  });

  it('[MCP-003] an unknown review is not_found and not retryable, on every tool that reads a review', async () => {
    for (const name of ['get_review_status', 'list_findings', 'get_affected_routes', 'generate_test_candidates']) {
      const r = await call(local, name, { reviewId: 'rev_nope' });
      expect(r.isError, name).toBe(true);
      expect(r.structuredContent, name).toEqual({ error: { code: 'not_found', message: expect.any(String), retryable: false } });
    }
    const evidence = await call(local, 'get_finding_evidence', { reviewId: 'rev_nope', findingId: 'f1' });
    expect(evidence.structuredContent).toMatchObject({ error: { code: 'not_found', retryable: false } });
  });

  it('[MCP-003] a deployment that cannot be reached is provider_unavailable and retryable', async () => {
    const io: BackendIo = { env: { HOME: join(root, 'home') }, cwd: root, fetch };
    const down = await connect(createRemoteBackend(io, { url: 'http://127.0.0.1:9', token: 'yom_x' }), io);
    expect((await call(down, 'get_review_status', { reviewId: 'rev_1' })).structuredContent).toMatchObject({ error: { code: 'provider_unavailable', retryable: true } });
  });

  it('[MCP-004] start_review for a pull request that needs approval reports pending_approval and starts nothing', async () => {
    api.plan = { startState: 'pending_approval', then: ['running', 'succeeded'] };
    const before = api.requests.length;
    const r = await call(remote, 'start_review', { repository: 'acme/shop', prNumber: 9 });
    expect(r.structuredContent).toMatchObject({ status: 'pending_approval', started: false, backend: 'remote' });
    // One submission; no approval, no event stream followed.
    expect(api.requests.slice(before).map((q) => q.method + ' ' + q.path)).toEqual(['POST /api/repos/acme/shop/reviews']);
    expect(api.reviews.get(r.structuredContent!.reviewId as string)!.review.state).toBe('pending_approval');
  });

  it('[MCP-004] a secret from the environment never leaves the server, even when the deployment echoes it in an error', async () => {
    // The deployment's 404 message quotes the repository name, which here carries the secret.
    const r = await call(remote, 'start_review', { repository: 'acme/' + SECRET, prNumber: 1 });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ error: { code: 'not_found', retryable: false } });
    expect(JSON.stringify(r)).not.toContain(SECRET);
    // The request itself was made with the token; the result does not carry it.
    expect(api.requests.at(-1)!.authorization).toBe('Bearer yom_' + SECRET);
  });
});
