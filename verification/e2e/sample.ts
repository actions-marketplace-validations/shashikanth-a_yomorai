/** Shared helpers for end-to-end tests against the sample application. */
import { RepoConfig, BUILTIN_VIEWPORTS, type Scenario, type ScenarioStep } from '@yomorai/schemas';
import type { ExecutionRequest } from '@yomorai/core';
import { startServer } from '../../apps/sample-app/server/serve.mjs';
import { builtVariant } from './variant-cache.ts';

/** Built variants come from a content-addressed cache; see variant-cache.ts. */
export { builtVariant, variantInputHash } from './variant-cache.ts';

export interface SampleServer {
  url: string;
  port: number;
  close(): Promise<void>;
  requests(): { method: string; path: string }[];
  reset(): void;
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
