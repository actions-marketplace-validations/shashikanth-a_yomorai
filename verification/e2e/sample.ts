/** Shared helpers for end-to-end tests against the sample application. */
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepoConfig, BUILTIN_VIEWPORTS, type Scenario, type ScenarioStep } from '@yomorai/schemas';
import type { ExecutionRequest } from '@yomorai/core';
import { buildVariant } from '../../apps/sample-app/scripts/build-variant.mjs';
import { startServer } from '../../apps/sample-app/server/serve.mjs';

export interface SampleServer {
  url: string;
  port: number;
  close(): Promise<void>;
  requests(): { method: string; path: string }[];
  reset(): void;
}

// One build per variant per test run, shared by every test file in the process tree.
const cacheRoot = join(tmpdir(), 'yomorai-variants-' + (process.env.YOMORAI_VARIANT_CACHE ?? String(process.ppid)));
const building = new Map<string, Promise<string>>();

/**
 * Test files run in several worker processes, and a build empties its output
 * directory first. One process builds a variant (it holds a lock directory
 * while it does); the others wait for the finished build. The build is made
 * in a directory of its own and moved into place in one rename, so a
 * directory being served is never written to. A lock older than the longest
 * build is taken over.
 */
const LOCK_STALE_MS = 300_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildOnce(name: string, dir: string): Promise<string> {
  mkdirSync(cacheRoot, { recursive: true });
  const lock = dir + '.lock';
  for (;;) {
    if (existsSync(join(dir, 'variant.json'))) return dir;
    try {
      mkdirSync(lock);
      break;
    } catch {
      let age = 0;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        continue;
      }
      if (age > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      else await pause(250);
    }
  }
  const scratch = dir + '.build-' + process.pid + '-' + Math.random().toString(36).slice(2);
  try {
    if (!existsSync(join(dir, 'variant.json'))) {
      await buildVariant(name, scratch);
      renameSync(scratch, dir);
    }
    return dir;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}

export function builtVariant(name: string): Promise<string> {
  let p = building.get(name);
  if (!p) {
    const dir = join(cacheRoot, name);
    p = existsSync(join(dir, 'variant.json')) ? Promise.resolve(dir) : buildOnce(name, dir);
    building.set(name, p);
  }
  return p;
}

export async function serveVariant(name: string, sha: string): Promise<SampleServer> {
  return startServer({ dir: await builtVariant(name), port: 0, sha, name }) as Promise<SampleServer>;
}

export const analysis = RepoConfig.parse({
  version: 1,
  environments: {
    production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
    preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'github-deployments' }] },
  },
}).analysis;

export const scenario = (id: string, route: string, steps: ScenarioStep[], over: Partial<Scenario> = {}): Scenario => ({
  id,
  name: id,
  route,
  viewport: 'desktop-1440',
  authProfile: null,
  sources: ['configured'],
  impact: 'configured',
  priority: 1,
  requires: [],
  steps: [{ action: 'navigate', path: route }, ...steps],
  removedInProduction: [],
  productionStopBefore: null,
  status: 'planned',
  notes: [],
  ...over,
});

let n = 0;
export const request = (server: SampleServer, environment: 'production' | 'preview', s: Scenario, over: Partial<ExecutionRequest> = {}): ExecutionRequest => ({
  executionId: 'ex-' + ++n,
  environment,
  baseUrl: server.url,
  scenario: s,
  viewport: BUILTIN_VIEWPORTS[s.viewport]!,
  viewportName: s.viewport,
  allowedOrigins: [new URL(server.url).origin],
  safeRequests: [],
  analysis,
  stopBefore: null,
  auth: null,
  ...over,
});

export const mutating = (server: SampleServer) => server.requests().filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method));
