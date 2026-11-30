/** Shared helpers for end-to-end tests against the sample application. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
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

/**
 * Built variants are cached by the content of everything that goes into the
 * build: the sample application (without node_modules and test output), the
 * variant's overlay, the lockfile (the Vite version) and the Node version. A
 * changed input gives a new directory, so a cached build is never stale, and
 * the cache can outlive a test run (CI restores it between runs).
 *
 *   YOMORAI_VARIANT_CACHE       an isolated cache under the temp directory
 *                               (the mutation runner gives every run its own)
 *   YOMORAI_VARIANT_CACHE_DIR   the cache directory itself (CI caches it)
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const sampleAppDir = join(repoRoot, 'apps', 'sample-app');
const variantsDir = join(repoRoot, 'fixtures', 'variants');
const NOT_BUILD_INPUTS = new Set(['node_modules', 'test-results', 'playwright-report', 'dist', '.turbo', '.wrangler', '.DS_Store']);

const cacheRoot = process.env.YOMORAI_VARIANT_CACHE
  ? join(tmpdir(), 'yomorai-variants-' + process.env.YOMORAI_VARIANT_CACHE)
  : (process.env.YOMORAI_VARIANT_CACHE_DIR ?? join(tmpdir(), 'yomorai-variants'));
const building = new Map<string, Promise<string>>();

function hashTree(hash: ReturnType<typeof createHash>, dir: string, label: string): void {
  if (!existsSync(dir)) return;
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (NOT_BUILD_INPUTS.has(entry.name)) continue;
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) {
        const content = readFileSync(p);
        hash.update(`${label}:${relative(dir, p).split('\\').join('/')}\0${content.length}\0`).update(content);
      }
    }
  };
  walk(dir);
}

const inputHashes = new Map<string, string>();

/** Content hash of every input of the build of `name` ("baseline" or a variant with an overlay). */
export function variantInputHash(name: string): string {
  let h = inputHashes.get(name);
  if (!h) {
    const hash = createHash('sha256').update(`node ${process.version}\0variant ${name}\0`);
    hashTree(hash, sampleAppDir, 'app');
    if (name !== 'baseline') hashTree(hash, join(variantsDir, name, 'overlay'), 'overlay');
    const lock = join(repoRoot, 'pnpm-lock.yaml');
    if (existsSync(lock)) hash.update('lock\0').update(readFileSync(lock));
    h = hash.digest('hex').slice(0, 20);
    inputHashes.set(name, h);
  }
  return h;
}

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
    const dir = join(cacheRoot, `${name}-${variantInputHash(name)}`);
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
