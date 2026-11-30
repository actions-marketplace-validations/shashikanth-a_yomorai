import { handleSelfTest } from './selftest.ts';
import { getAgentByName, routeAgentRequest } from 'agents';
import { createApi, type ApiHost } from '@yomorai/api';
import { YomoraiError } from '@yomorai/schemas';
import { expireEvidence } from '@yomorai/storage';
import { settingsOf, type Env } from './env.ts';
import { createWorkerHost, withRequest, type WorkerHostParts } from './host.ts';
import { LedgerObject } from './ledger.ts';
import { PerfRunner } from './perf-container.ts';
import { agentName, clock, evidenceOf, githubOf, loggerOf, storeOf } from './platform.ts';
import { RepoAgent } from './repo-agent.ts';
import { createSessions } from './session.ts';
import type { RepoAgentPort } from './webhook.ts';
import { ReviewWorkflow } from './workflow.ts';

/**
 * The Worker: the HTTP API and webhook intake (`createApi` over a Cloudflare
 * `ApiHost`), the dashboard's static assets, and the nightly retention run.
 * The Durable Object and Workflow classes are exported for the runtime.
 */
export { LedgerObject, PerfRunner, RepoAgent, ReviewWorkflow };

type AgentStub = Awaited<ReturnType<typeof getAgentByName<Env, RepoAgent>>>;

/** The repository's agent as a port. Each call resolves the stub, which is cheap and never stale. */
function agentPort(env: Env, repository: string): RepoAgentPort {
  let stub: Promise<AgentStub> | null = null;
  const agent = () => (stub ??= getAgentByName<Env, RepoAgent>(env.REPO_AGENT, agentName(repository)));
  // RPC results arrive as plain data; the casts only undo the stub's wrapper types.
  const call = async <T>(fn: (a: AgentStub) => unknown): Promise<T> => (await fn(await agent())) as T;
  return {
    configure: (setup) => call((a) => a.configure(setup)),
    getReview: (id) => call((a) => a.getReview(id)),
    listReviews: (pr) => call((a) => a.listReviews(pr)),
    currentReview: (pr) => call((a) => a.currentReview(pr)),
    getPr: (pr) => call((a) => a.getPr(pr)),
    minApproverPermission: () => call((a) => a.minApproverPermission()),
    handlePullRequestEvent: (event) => call((a) => a.handlePullRequestEvent(event)),
    approve: (input) => call((a) => a.approve(input)),
    revoke: (input) => call((a) => a.revoke(input)),
    cancel: (input) => call((a) => a.cancelReview(input)),
    requestReview: (input) => call((a) => a.requestReview(input)),
    resumeFromHumanAuth: (id, actor) => call((a) => a.resumeFromHumanAuth(id, actor)),
    startExecution: (id) => call((a) => a.startExecution(id)),
  };
}

function partsOf(env: Env): WorkerHostParts {
  const logger = loggerOf(env, { component: 'api' });
  const settings = settingsOf(env);
  for (const name of ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'SESSION_SECRET'] as const) {
    if (!env[name]) throw new YomoraiError('invalid_config', 'Secret ' + name + ' is not set; the dashboard sign-in needs it.');
  }
  return {
    store: storeOf(env),
    blobs: evidenceOf(env),
    clock,
    logger,
    settings,
    sessions: createSessions({
      clientId: env.GITHUB_CLIENT_ID!,
      clientSecret: env.GITHUB_CLIENT_SECRET!,
      sessionSecret: env.SESSION_SECRET!,
      fetch: (input, init) => fetch(input, init),
      now: () => clock.now(),
      logger,
    }),
    agent: (repository) => agentPort(env, repository),
    ledgerUsage: async (installationId, scopes) => env.LEDGER.get(env.LEDGER.idFromName(installationId)).usage(scopes) as Promise<Awaited<ReturnType<WorkerHostParts['ledgerUsage']>>>,
    githubFor: (installationId) => githubOf(env, installationId),
    has: { browser: Boolean(env.BROWSER), ai: Boolean(env.AI), performance: Boolean(env.PERF_RUNNER_TOKEN && (env.PERF_RUNNER_URL || env.PERF_RUNNER)) },
    dashboardUrl: env.DASHBOARD_URL ?? null,
    // The caller was authorized by the API; the socket then receives this repository's review and stage events.
    // https://developers.cloudflare.com/agents/api-reference/routing/
    upgradeEvents: async (request, review) => {
      const url = new URL(request.url);
      url.pathname = '/agents/repo-agent/' + encodeURIComponent(agentName(review.target.repository));
      return (await routeAgentRequest(new Request(url, request), env)) ?? new Response(null, { status: 404 });
    },
  };
}

const hosts = new WeakMap<Env, { host: ApiHost; parts: WorkerHostParts }>();
function hostOf(env: Env): { host: ApiHost; parts: WorkerHostParts } {
  let entry = hosts.get(env);
  if (!entry) {
    const parts = partsOf(env);
    hosts.set(env, (entry = { host: createWorkerHost(parts), parts }));
  }
  return entry;
}

const API_PATH = /^\/(api|webhooks|auth)(\/|$)/;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/healthz/deep') return handleSelfTest(request, env);
    if (url.pathname === '/healthz' || API_PATH.test(url.pathname)) {
      let entry: ReturnType<typeof hostOf>;
      try {
        entry = hostOf(env);
      } catch (error) {
        const message = error instanceof YomoraiError ? error.message : 'The deployment is not configured.';
        // The health check always answers: it reports what is missing instead of failing.
        if (url.pathname === '/healthz') {
          const schema = await storeOf(env).schemaStatus().catch(() => null);
          return Response.json({ ok: false, configured: false, reason: message, schema }, { status: 503 });
        }
        return Response.json({ code: 'invalid_config', message, retryable: false }, { status: 503 });
      }
      const cors = (env.CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
      const api = createApi(withRequest(entry.host, entry.parts, request), cors.length ? { cors: { origins: cors } } : {});
      return api.fetch(request, env, ctx);
    }
    // Everything else is the dashboard: static files with a single-page-app fallback (see `assets` in wrangler.jsonc).
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },

  /** STORE-004: the retention run. Evidence past its retention period is removed and the removal is audited. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const run = async () => {
      const logger = loggerOf(env, { component: 'retention' });
      const store = storeOf(env);
      if (!(await store.schemaStatus()).upToDate) {
        logger.warn('retention_skipped', { reason: 'schema_out_of_date' });
        return;
      }
      let expired = 0;
      let blobsDeleted = 0;
      for (let pass = 0; pass < 20; pass++) {
        const result = await expireEvidence({ store, blobs: evidenceOf(env), now: clock.now(), limit: 200 });
        expired += result.expired;
        blobsDeleted += result.blobsDeleted;
        if (!result.more) break;
      }
      logger.info('retention_run', { expired, blobsDeleted });
    };
    ctx.waitUntil(run());
  },
} satisfies ExportedHandler<Env>;
