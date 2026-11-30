/**
 * Starts real Yomorai backends for the dashboard tests and prints how to reach
 * them as one line of JSON.
 *
 * Each backend is a local engine that has run (or can run) a complete review
 * of a sample-application variant in real Chromium, served by the same HTTP
 * API the Worker serves, with the built dashboard as its static files. Nothing
 * here is mocked: the dashboard under test shows what these engines produced.
 *
 *   tsx --tsconfig tsconfig.json apps/web/tests/backend.ts
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { PullRequestInfo, RepoConfigInput } from '@yomorai/schemas';
import { createLocalEngine, type LocalEngine } from '../../../packages/adapters-node/src/local.ts';
import { startLocalServer, type LocalServer } from '../../../packages/adapters-node/src/server.ts';
import { fixtureModel } from '../../../verification/e2e/fixture-model.ts';
import { reviewVariant, sampleConfig, SHA_BASE, SHA_HEAD } from '../../../verification/e2e/review.ts';
import { serveVariant } from '../../../verification/e2e/sample.ts';

const staticDir = fileURLToPath(new URL('../dist', import.meta.url));
const variantsDir = fileURLToPath(new URL('../../../fixtures/variants/', import.meta.url));

export interface BackendInfo {
  url: string;
  token: string;
  repository: string;
  reviewId: string | null;
  prNumber: number | null;
}
export interface BackendManifest {
  control: string;
  backends: Record<'functional' | 'a11y' | 'visual' | 'tests' | 'empty' | 'live', BackendInfo>;
}

interface Running {
  info: BackendInfo;
  engine: LocalEngine;
  server: LocalServer;
  close: () => Promise<void>;
}

async function reviewed(variant: string, route: string, config: Partial<RepoConfigInput> = {}): Promise<Running> {
  const r = await reviewVariant(variant, { models: { reasoning: fixtureModel(variant) }, tests: true, only: { routes: [route] }, config });
  const server = await startLocalServer({ engine: r.engine, staticDir, port: 0, resolvePullRequest: async (n) => (n === r.pr.number ? r.pr : null) });
  return {
    info: { url: server.url, token: server.token, repository: r.pr.repository, reviewId: r.outcome.reviewId, prNumber: r.pr.number },
    engine: r.engine,
    server,
    close: async () => {
      await server.close();
      await r.close();
    },
  };
}

/** A configured repository that has never been reviewed. */
async function empty(): Promise<Running> {
  const repository = 'larkspur/shop';
  const engine = await createLocalEngine({
    repository,
    configVersion: 'test',
    actor: 'local:reviewer',
    config: sampleConfig({ production: 'http://127.0.0.1:9', preview: 'http://127.0.0.1:9' }),
  });
  const server = await startLocalServer({ engine, staticDir, port: 0 });
  return { info: { url: server.url, token: server.token, repository, reviewId: null, prNumber: null }, engine, server, close: async () => void (await Promise.all([server.close(), engine.close()])) };
}

/** A repository with no reviews yet, able to run one when asked through the API. */
async function live(variant: string, route: string): Promise<Running> {
  const repository = 'larkspur/shop';
  const [production, preview] = await Promise.all([serveVariant('baseline', SHA_BASE), serveVariant(variant, SHA_HEAD)]);
  const meta = JSON.parse(readFileSync(variantsDir + variant + '/pr.json', 'utf8')) as { number: number; title: string; body: string; labels: string[]; author: string };
  const pr: PullRequestInfo = { repository, number: meta.number, title: meta.title, body: meta.body, labels: meta.labels, author: meta.author, baseRef: 'main', baseSha: SHA_BASE, headSha: SHA_HEAD, isFork: false, isDraft: false, files: [] };
  const engine = await createLocalEngine({
    repository,
    configVersion: 'test',
    actor: 'local:reviewer',
    models: { reasoning: fixtureModel(variant) },
    config: sampleConfig({ production: production.url, preview: preview.url }, { routes: { framework: 'react-router', include: [{ path: route, critical: true }] } }),
  });
  const server = await startLocalServer({ engine, staticDir, port: 0, resolvePullRequest: async (n) => (n === pr.number ? pr : null) });
  return {
    info: { url: server.url, token: server.token, repository, reviewId: null, prNumber: pr.number },
    engine,
    server,
    close: async () => void (await Promise.all([server.close(), engine.close(), production.close(), preview.close()])),
  };
}

/**
 * DASH-006: a maintainer lowers the monthly budget below 125% of what the
 * review really spent, so spend crosses 80% of it. The configuration is saved
 * as the API would save it; the ledger takes a scope's new limit at its next
 * reservation, which is made here for nothing and released at once.
 */
async function lowerBudget(r: Running): Promise<void> {
  const { engine } = r;
  const month = new Date(engine.deps.clock.now()).toISOString().slice(0, 7);
  const scope = 'repo:' + r.info.repository + ':' + month;
  const spent = engine.ledger.usage(scope)?.committedUsd ?? 0;
  const limitUsd = Math.max(0.0001, Math.round((spent / 0.85) * 1e6) / 1e6);
  const stored = (await engine.store.getConfig(r.info.repository))!;
  const config = { ...stored.config, budgets: { ...stored.config.budgets, perRepositoryMonthlyUsd: limitUsd } };
  await engine.store.saveConfig(r.info.repository, 'test-budget', config, 'local:reviewer');
  const opId = 'budget-change-' + month;
  engine.ledger.reserve({ opId, reviewId: 'budget-change', amountUsd: 0, scopes: [{ scope, limitUsd }] });
  engine.ledger.releaseAll('budget-change');
}

type BlobMap = Map<string, { bytes: Uint8Array; contentType: string }>;
const blobsOf = (engine: LocalEngine): BlobMap => (engine.deps.blobs as unknown as { objects: BlobMap }).objects;

async function main(): Promise<void> {
  const [functional, a11y, visual, tests, none, running] = await Promise.all([
    reviewed('functional-regression', '/products'),
    reviewed('a11y-regression', '/products'),
    reviewed('visual-regression', '/checkout'),
    // An intended change only: its verified scenarios become test candidates (TESTGEN).
    reviewed('intended-visual', '/products'),
    empty(),
    live('visual-regression', '/checkout'),
  ]);
  await lowerBudget(a11y);
  const all = { functional, a11y, visual, tests, empty: none, live: running };
  const saved = new Map<string, Uint8Array>();

  // Test control: corrupt or restore the stored bytes of one evidence item (STORE-002).
  const control = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const target = all[url.searchParams.get('backend') as keyof typeof all];
    const sha = url.searchParams.get('sha256') ?? '';
    const done = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST' || !target) return done(404, { ok: false });
    const blobs = blobsOf(target.engine);
    const object = blobs.get(sha);
    if (!object) return done(404, { ok: false, reason: 'no such blob' });
    if (url.pathname === '/corrupt') {
      // Copies, not views: the stored bytes may be a Buffer, whose slice() shares memory.
      if (!saved.has(sha)) saved.set(sha, Uint8Array.from(object.bytes));
      const bytes = Uint8Array.from(object.bytes);
      bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
      blobs.set(sha, { ...object, bytes });
      return done(200, { ok: true });
    }
    if (url.pathname === '/restore') {
      const original = saved.get(sha);
      if (original) blobs.set(sha, { ...object, bytes: original });
      saved.delete(sha);
      return done(200, { ok: true });
    }
    return done(404, { ok: false });
  });
  await new Promise<void>((ok) => control.listen(0, '127.0.0.1', ok));

  const manifest: BackendManifest = {
    control: 'http://127.0.0.1:' + (control.address() as AddressInfo).port,
    backends: { functional: functional.info, a11y: a11y.info, visual: visual.info, tests: tests.info, empty: none.info, live: running.info },
  };
  process.stdout.write(JSON.stringify(manifest) + '\n');

  const stop = async () => {
    control.close();
    await Promise.allSettled(Object.values(all).map((b) => b.close()));
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
