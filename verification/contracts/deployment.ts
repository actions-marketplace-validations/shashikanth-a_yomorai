/**
 * A deployment for contract tests of the clients (MCP, CLI remote mode): the
 * real HTTP API (`createApi`) served over a real socket, over a real
 * coordinator, budget ledger, metadata store and review engine. It behaves
 * like the Worker where the clients can tell: a requested review waits for
 * approval by a maintainer for its exact head commit, and only an approved
 * review is executed, through the same engine. Callers sign in as a session
 * user (header `x-test-user`) or with an API token the API itself issued.
 */
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { createApi, reviewEvents, ReviewEventHub, type ApiHost, type CoordinatorFacade, type Identity } from '@yomorai/api';
import { iso, type BrowserProvider, type PullRequestSnapshot } from '@yomorai/core';
import { runReview } from '@yomorai/engine';
import { YomoraiError, type CreateTokenResponse, type Deployment, type Permission, type PullRequestInfo, type RepoConfig, type Review } from '@yomorai/schemas';
import { generateKeyHex } from '@yomorai/security';
import { exportCandidates } from '@yomorai/testgen';
import { createLocalEngine, type LocalEngine } from '../../packages/adapters-node/src/local.ts';

export interface DeploymentOptions {
  repository: string;
  config: RepoConfig;
  browser: BrowserProvider;
  /** Pull requests the deployment knows, by number. */
  pulls: PullRequestInfo[];
  /** Where each pull request's production and preview are. */
  deployments: (pr: PullRequestInfo) => { production: Deployment; preview: Deployment };
  /** Session users and their permission on the repository. */
  permissions: Record<string, Permission>;
  /** Values the engine must keep out of everything it stores. */
  secretValues?: string[];
}

export interface TestDeployment {
  url: string;
  engine: LocalEngine;
  /** Reviews whose execution was started, in order. */
  executed: string[];
  /** Resolves when every started execution has finished. */
  idle(): Promise<void>;
  /** A request as a signed-in session user. */
  as(user: string, method: string, path: string, body?: unknown): Promise<Response>;
  /** Issues an API token through the API, as `user`. */
  token(user: string, scopes: ('read' | 'review' | 'approve')[]): Promise<string>;
  close(): Promise<void>;
}

const snapshotOf = (pr: PullRequestInfo, seq: number): PullRequestSnapshot => ({
  number: pr.number,
  headSha: pr.headSha,
  baseSha: pr.baseSha,
  baseRef: pr.baseRef,
  author: pr.author,
  isFork: pr.isFork,
  isDraft: pr.isDraft,
  labels: pr.labels,
  seq,
});

export async function startDeployment(o: DeploymentOptions): Promise<TestDeployment> {
  const engine = await createLocalEngine({ repository: o.repository, config: o.config, configVersion: 'v1', browser: o.browser, actor: 'deployment', secretValues: o.secretValues ?? [] });
  const { coordinator } = engine;
  const pulls = new Map(o.pulls.map((p) => [p.number, p]));
  const executed: string[] = [];
  const running = new Set<Promise<void>>();
  const hub = new ReviewEventHub();
  const seen = new Map<string, Review>();
  const profileKey = generateKeyHex();
  let seq = 0;

  const only = (repository: string): void => {
    if (repository !== o.repository) throw new YomoraiError('not_found', 'Repository ' + repository + ' is not installed.');
  };

  /** What the Worker's workflow does once a review is approved: start it and run the engine. */
  function execute(reviewId: string): void {
    const started = coordinator.startExecution(reviewId);
    if (!started.ok) return;
    executed.push(reviewId);
    const review = coordinator.getReview(reviewId)!;
    const pr = pulls.get(review.target.prNumber)!;
    const run = runReview(engine.deps, { reviewId, traceId: review.traceId, target: review.target, pr, config: o.config, isFork: pr.isFork, files: {}, deployments: o.deployments(pr) })
      .then(() => {})
      .catch(() => {})
      .finally(() => running.delete(run));
    running.add(run);
  }

  const facade: CoordinatorFacade = {
    getReview: async (id) => coordinator.getReview(id),
    listReviews: async (n) => coordinator.listReviews(n),
    currentReview: async (n) => coordinator.currentReview(n),
    getPr: async (n) => coordinator.getPr(n),
    minApproverPermission: async () => coordinator.minApproverPermission(),
    approve: async (input) => {
      const result = coordinator.approve(input);
      if (result.ok && coordinator.getReview(result.reviewId)?.state === 'queued') execute(result.reviewId);
      return result;
    },
    revoke: async (input) => coordinator.revoke(input),
    cancel: async (input) => coordinator.cancel(input),
    requestReview: async (input) => coordinator.requestReview(input),
    resumeFromHumanAuth: async (id, actor) => coordinator.resumeFromHumanAuth(id, actor),
  };

  let poller: ReturnType<typeof setInterval> | null = null;
  const poll = () => {
    for (const id of hub.watched()) {
      const next = coordinator.getReview(id);
      if (!next) continue;
      for (const event of reviewEvents(seen.get(id) ?? null, next, iso(engine.deps.clock.now()))) hub.publish(id, event);
      seen.set(id, structuredClone(next));
    }
  };

  const host: ApiHost = {
    store: engine.store,
    blobs: engine.deps.blobs,
    clock: engine.deps.clock,
    ids: engine.deps.ids,
    logger: engine.deps.logger,
    authenticate: async (request) => {
      const login = request.headers.get('x-test-user');
      return login ? { login, avatarUrl: null, via: 'session' } : null;
    },
    permissionFor: async (identity: Identity, repository) => (repository === o.repository ? (o.permissions[identity.login] ?? 'none') : 'none'),
    repositories: async () => [o.repository],
    coordinator: (repository) => (only(repository), facade),
    async startReview(repository, request, identity) {
      only(repository);
      if (request.productionUrl || request.previewUrl) throw new YomoraiError('invalid_input', 'This deployment discovers deployments from the repository configuration; only prNumber is accepted.');
      const pr = pulls.get(request.prNumber);
      if (!pr) throw new YomoraiError('not_found', 'Pull request #' + request.prNumber + ' does not exist.');
      const permission = identity.via === 'token' ? 'write' : (o.permissions[identity.login] ?? 'none');
      const requested = coordinator.requestReview({ pr: snapshotOf(pr, ++seq), actor: identity.login, permission, trigger: 'api' });
      if (!requested.ok) throw new YomoraiError(requested.reason === 'insufficient_permission' ? 'not_authorized' : 'stale_review', 'The review could not be requested (' + requested.reason + ').');
      return { reviewId: requested.reviewId, created: requested.created, state: coordinator.getReview(requested.reviewId)!.state };
    },
    ledgerUsage: async (scopes) => Object.fromEntries(scopes.map((s) => [s, engine.ledger.usage(s)])),
    installationId: async () => engine.deps.installationId,
    subscribe(reviewId, listener) {
      const unsubscribe = hub.subscribe(reviewId, listener);
      poller ??= setInterval(poll, 50);
      return unsubscribe;
    },
    integrations: async () => [
      { name: 'github', available: false, detail: 'No GitHub App in this test deployment.' },
      { name: 'browser', available: true, detail: o.browser.name },
      { name: 'performance', available: false, detail: 'No performance runner is configured.' },
      { name: 'visual_model', available: false, detail: 'No visual model is configured.' },
      { name: 'reasoning_model', available: false, detail: 'No reasoning model is configured.' },
      { name: 'tracing', available: false, detail: 'No trace destination is configured.' },
    ],
    repositoryInfo: async () => ({ isOrgRepo: false, defaultBranch: 'main' }),
    loadConfig: (repository) => (repository === o.repository ? engine.store.getConfig(repository) : Promise.resolve(null)),
    async saveConfig(repository, loaded, author) {
      only(repository);
      await engine.store.saveConfig(repository, loaded.version, loaded.config, author);
      coordinator.setPolicy({ triggers: loaded.config.triggers, trust: loaded.config.trust }, loaded.version);
    },
    async exportTests(repository, request, identity) {
      only(repository);
      const candidates = [];
      for (const id of request.candidateIds) {
        const c = await engine.store.getTestCandidate(id);
        if (!c) throw new YomoraiError('not_found', 'Unknown test candidate: ' + id + '.');
        candidates.push(c);
      }
      const r = await exportCandidates({ candidates, mode: request.mode, directory: request.directory, repository, actor: identity.login });
      return { mode: r.mode, files: r.files, patch: r.patch, pullRequest: null, candidates: r.candidates };
    },
    profileKey: async () => ({ keyHex: profileKey, keyVersion: 'v1' }),
    pullRequest: async (repository, n) => (repository === o.repository ? (pulls.get(n) ?? null) : null),
  };

  const app = createApi(host);
  const server = serve({ fetch: (request) => app.fetch(request), port: 0, hostname: '127.0.0.1' });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const as = (user: string, method: string, path: string, body?: unknown) =>
    fetch(url + path, {
      method,
      headers: { 'x-test-user': user, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  return {
    url,
    engine,
    executed,
    idle: async () => {
      while (running.size) await Promise.allSettled([...running]);
    },
    as,
    async token(user, scopes) {
      const res = await as(user, 'POST', '/api/repos/' + o.repository + '/tokens', { name: 'test ' + scopes.join('+'), scopes });
      if (res.status !== 201) throw new Error('token creation failed: ' + res.status + ' ' + (await res.text()));
      return ((await res.json()) as CreateTokenResponse).secret;
    },
    async close() {
      if (poller) clearInterval(poller);
      await Promise.allSettled([...running]);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      });
      await engine.close();
    },
  };
}

/** A browser that records what it was asked to run and answers as a page with nothing on it would. */
export function recordingBrowser(): BrowserProvider & { executions: { environment: string; scenarioId: string; baseUrl: string }[] } {
  const executions: { environment: string; scenarioId: string; baseUrl: string }[] = [];
  return {
    name: 'scripted',
    executions,
    async execute(request) {
      executions.push({ environment: request.environment, scenarioId: request.scenario.id, baseUrl: request.baseUrl });
      const at = new Date().toISOString();
      const steps = request.scenario.steps.map((step, index) => ({ index, action: step.action, outcome: 'succeeded' as const, url: request.baseUrl, dialogOpen: false, durationMs: 5 }));
      return {
        executionId: request.executionId,
        environment: request.environment,
        scenarioId: request.scenario.id,
        browserProvider: 'scripted',
        browserVersion: '1.0',
        startedAt: at,
        endedAt: at,
        steps: { steps, completed: true, stoppedBefore: null },
        checkpoints: [
          {
            name: 'final',
            afterStep: steps.length - 1,
            screenshot: null,
            dom: { url: request.baseUrl, title: 'Shop', viewport: { width: 1440, height: 900 }, document: { width: 1440, height: 900 }, nodes: [], truncated: false },
            axTree: { nodes: [] },
            focusOrder: null,
            axe: null,
            missing: [{ kind: 'screenshot' as const, reason: 'the scripted browser takes no screenshots' }],
          },
        ],
        runtime: [],
        resources: { entries: [] },
        blocked: [],
        firstGuardedStep: null,
        authChallenge: null,
        browserSeconds: 2,
      };
    },
    async close() {},
  };
}
