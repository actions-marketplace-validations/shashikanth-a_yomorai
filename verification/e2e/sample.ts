/** Shared helpers for end-to-end tests against the sample application. */
import { existsSync, mkdirSync } from 'node:fs';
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

export function builtVariant(name: string): Promise<string> {
  let p = building.get(name);
  if (!p) {
    const dir = join(cacheRoot, name);
    p = existsSync(join(dir, 'variant.json'))
      ? Promise.resolve(dir)
      : (mkdirSync(cacheRoot, { recursive: true }), (buildVariant(name, dir) as Promise<unknown>).then(() => dir));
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
