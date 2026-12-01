/** MCP-002: the agent loop through `verify_change`, local backend, against served sample-application builds. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalBackend, type BackendIo } from '../../apps/mcp/src/backend.ts';
import { createMcpServer } from '../../apps/mcp/src/server.ts';
import { SHA_BASE, SHA_HEAD } from '../e2e/review.ts';
import { serveVariant, type SampleServer } from '../e2e/sample.ts';

const root = mkdtempSync(join(tmpdir(), 'yomorai-mcp-verify-'));
let baseline: SampleServer;
let broken: SampleServer;
let fixed: SampleServer;
let client: Client;

type Result = { structuredContent?: { status: string; reviewId: string | null; blocking: number; findings: { kind: string; classification: string; route: string }[] } };

beforeAll(async () => {
  [baseline, broken, fixed] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant('functional-regression', SHA_HEAD), serveVariant('baseline', SHA_HEAD)]);
  const io: BackendIo = { env: { HOME: join(root, 'home') }, cwd: root, fetch };
  const server = createMcpServer({ backend: createLocalBackend(io, { dataDir: join(root, 'data') }), io });
  client = new Client({ name: 'agent', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
}, 240_000);

afterAll(async () => {
  await client?.close();
  await Promise.all([baseline?.close(), broken?.close(), fixed?.close()]);
  rmSync(root, { recursive: true, force: true });
});

const verify = async (changedUrl: string) =>
  (await client.callTool({ name: 'verify_change', arguments: { baselineUrl: baseline.url, changedUrl, routes: ['/products'], viewports: ['desktop-1440'], categories: ['functional'] } }, undefined, {
    timeout: 170_000,
  })) as Result;

describe('verify_change', () => {
  it('[MCP-002] reports the broken modal before the fix and not after it, with an overall status each time', async () => {
    const before = (await verify(broken.url)).structuredContent!;
    expect(before.status, JSON.stringify(before)).toBe('issues');
    expect(before.findings.some((f) => f.kind === 'broken_modal' && f.classification === 'confirmed_regression' && f.route === '/products')).toBe(true);
    expect(before.blocking).toBeGreaterThan(0);

    const after = (await verify(fixed.url)).structuredContent!;
    expect(after.status, JSON.stringify(after)).toBe('clean');
    expect(after.findings.some((f) => f.kind === 'broken_modal')).toBe(false);
    expect(after.blocking).toBe(0);
    expect(after.reviewId).not.toBe(before.reviewId);
  }, 360_000);
});
