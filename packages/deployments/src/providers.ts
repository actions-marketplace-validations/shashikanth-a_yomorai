/**
 * Deployment providers (DEPLOY-001). Each one turns a configured discovery
 * source into candidates. A candidate's URL is always copied from a provider
 * response or from configuration, never assembled here (DEPLOY-003).
 */
import { YomoraiError, type DiscoverySource } from '@yomorai/schemas';
import { matchesGlob } from '@yomorai/security';
import type { DeploymentCandidate, DeploymentProvider, DiscoveryContext } from '@yomorai/core';

const FULL_SHA = /^[0-9a-f]{40}$/;
const fullSha = (v: unknown): string | null => (typeof v === 'string' && FULL_SHA.test(v.toLowerCase()) ? v.toLowerCase() : null);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Json => (isObject(v) ? v : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function wrongSource(type: string): never {
  throw new YomoraiError('internal', `discovery source handed to the wrong provider (${type})`);
}

/* ------------------------------------------------------- GitHub Deployments */

/**
 * GitHub Deployments and their statuses. Preview looks up deployments of the
 * head SHA; production those of the base SHA, so a production candidate found
 * here is by construction the base commit.
 */
export const githubDeploymentsProvider: DeploymentProvider = {
  type: 'github-deployments',
  async discover(ctx, source) {
    if (source.type !== 'github-deployments') return wrongSource(source.type);
    const sha = ctx.environment === 'preview' ? ctx.headSha : ctx.baseSha;
    const out: DeploymentCandidate[] = [];
    for (const d of await ctx.github.listDeployments(ctx.repository, sha)) {
      if (d.sha !== sha) continue;
      if (source.environment !== undefined && !matchesGlob(source.environment, d.environment)) continue;
      // Only the most recent status says what the deployment is now.
      const latest = [...d.statuses].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      if (!latest || latest.state !== 'success' || !latest.environmentUrl) continue;
      out.push({ url: latest.environmentUrl, provider: 'github-deployments', deploymentId: String(d.id), sha: d.sha, source: 'github-deployment', ready: true });
    }
    return out;
  },
};

/* ------------------------------------------------------------------ comment */

const COMMENT_SCAN_MAX = 65_536;

/**
 * Deployment bot comments. The configured pattern's first capture group is
 * the URL. The commit is taken only from the comment's own text: the head SHA
 * if the comment names it in full, a single other full SHA if it names one,
 * otherwise unknown (`sha: null`), which discovery accepts for a preview only
 * after the page's build identifier confirms the commit (DEPLOY-002).
 */
export const commentProvider: DeploymentProvider = {
  type: 'comment',
  async discover(ctx, source) {
    if (source.type !== 'comment') return wrongSource(source.type);
    let pattern: RegExp;
    try {
      pattern = new RegExp(source.pattern, 'g');
    } catch {
      throw new YomoraiError('invalid_config', 'deployment comment pattern is not a valid regular expression');
    }
    const wanted = source.author?.toLowerCase().replace(/\[bot\]$/, '');
    const comments = await ctx.github.listComments(ctx.repository, ctx.prNumber);
    const out: DeploymentCandidate[] = [];
    // Newest first: a bot that posts a new comment per deployment is read latest-first.
    for (const c of [...comments].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
      const author = c.author.toLowerCase().replace(/\[bot\]$/, '');
      // Without a configured author only bots are read, so a participant cannot advertise a URL.
      if (wanted === undefined ? !c.authorIsBot : author !== wanted) continue;
      const body = c.body.slice(0, COMMENT_SCAN_MAX);
      const named = new Set((body.match(/\b[0-9a-f]{40}\b/gi) ?? []).map((s) => s.toLowerCase()));
      const expected = ctx.environment === 'preview' ? ctx.headSha : ctx.baseSha;
      const sha = named.has(expected) ? expected : named.size === 1 ? [...named][0]! : null;
      const seen = new Set<string>();
      for (const m of body.matchAll(pattern)) {
        const url = m[1];
        if (!url || seen.has(url)) continue;
        seen.add(url);
        out.push({ url, provider: 'comment', deploymentId: `comment-${c.id}`, sha, source: `comment:${c.author}`, ready: true });
      }
    }
    return out;
  },
};

/* --------------------------------------------------------------- Cloudflare */

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
export const CLOUDFLARE_TOKEN_SECRET = 'CLOUDFLARE_API_TOKEN';
const CLOUDFLARE_MAX_PAGES = 5;

async function cloudflareGet(ctx: DiscoveryContext, path: string): Promise<Json> {
  const token = await ctx.secrets.get(CLOUDFLARE_TOKEN_SECRET);
  if (!token) throw new YomoraiError('invalid_config', `secret ${CLOUDFLARE_TOKEN_SECRET} is not set; Cloudflare discovery needs it`);
  const where = path.split('?')[0]!;
  let res: Response;
  try {
    res = await ctx.fetch(CLOUDFLARE_API + path, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, redirect: 'manual' });
  } catch {
    // The cause is dropped: a fetch error may echo the request, which carries the token.
    throw new YomoraiError('provider_unavailable', `Cloudflare API could not be reached (${where})`, { retryable: true });
  }
  if (res.status === 429 || res.status >= 500) {
    throw new YomoraiError('provider_unavailable', `Cloudflare API answered ${res.status} (${where})`, { retryable: true, details: { status: res.status } });
  }
  if (res.status === 401 || res.status === 403) throw new YomoraiError('not_authorized', `Cloudflare API denied access (${where})`, { details: { status: res.status } });
  if (res.status === 404) throw new YomoraiError('not_found', `Not found on Cloudflare (${where})`, { details: { status: 404 } });
  const body = obj(await res.json().catch(() => null));
  if (!res.ok || body.success !== true) {
    throw new YomoraiError('provider_unavailable', `Cloudflare API returned an unusable response (${where})`, { retryable: false, details: { status: res.status } });
  }
  return body;
}

/**
 * Cloudflare Pages.
 *
 * `GET /accounts/{account_id}/pages/projects/{project_name}/deployments?env=preview|production&page=N`
 * Each deployment has `id`, `url`, `environment`, `is_skipped`,
 * `deployment_trigger.metadata.commit_hash` and `latest_stage { name, status }`
 * (stage names queued, initialize, clone_repo, build, deploy; a finished
 * deployment is `deploy` + `success`). Pagination is in `result_info.total_pages`.
 * https://developers.cloudflare.com/api/resources/pages/subresources/projects/subresources/deployments/methods/list/
 *
 * Preview: the deployments triggered by the head commit. Production: the most
 * recent finished production deployment, with the commit it was built from.
 */
export const cloudflarePagesProvider: DeploymentProvider = {
  type: 'cloudflare-pages',
  async discover(ctx, source) {
    if (source.type !== 'cloudflare-pages') return wrongSource(source.type);
    const base = `/accounts/${encodeURIComponent(source.accountId)}/pages/projects/${encodeURIComponent(source.project)}/deployments`;
    const out: DeploymentCandidate[] = [];
    for (let page = 1; page <= CLOUDFLARE_MAX_PAGES; page++) {
      const body = await cloudflareGet(ctx, `${base}?env=${ctx.environment}&page=${page}`);
      const items = Array.isArray(body.result) ? body.result.map(obj) : [];
      for (const d of items) {
        if (d.is_skipped === true || str(d.environment) !== ctx.environment) continue;
        const url = str(d.url);
        const id = str(d.id);
        if (!url || !id) continue;
        const sha = fullSha(obj(obj(d.deployment_trigger).metadata).commit_hash);
        const stage = obj(d.latest_stage);
        const ready = stage.name === 'deploy' && stage.status === 'success';
        if (ctx.environment === 'preview' ? sha !== ctx.headSha : !ready) continue;
        out.push({ url, provider: 'cloudflare-pages', deploymentId: id, sha, source: 'cloudflare-pages-api', ready });
        if (ctx.environment === 'production') return out;
      }
      const totalPages = Number(obj(body.result_info).total_pages);
      if (out.length > 0 || items.length === 0 || !(Number.isFinite(totalPages) && page < totalPages)) break;
    }
    return out;
  },
};

/**
 * Cloudflare Workers preview versions.
 *
 * `GET /accounts/{account_id}/workers/workers/{worker_id}/versions?page=N&per_page=100`
 * where `worker_id` "can be ID or name". Each version has `id`, `urls` ("All
 * routable URLs that always point to this version. Does not include alias
 * URLs") and optional `annotations` with `workers/tag` ("User-provided
 * identifier for the version") and `workers/message`.
 * https://developers.cloudflare.com/api/resources/workers/subresources/beta/subresources/workers/subresources/versions/methods/list/
 *
 * The API has no commit field on a version. The association is the tag the
 * upload sets (`wrangler versions upload --tag <commit sha>`), or a message
 * that names the full commit SHA. The URL is copied from `urls`; the
 * `<version-prefix>-<worker-name>.<subdomain>.workers.dev` form described in
 * https://developers.cloudflare.com/workers/configuration/previews/ is never assembled here.
 *
 * Production is not resolved by this provider: the version list does not say
 * which version is serving production traffic. Configure production with a
 * `static` source and a build identifier path instead.
 */
export const cloudflareWorkersProvider: DeploymentProvider = {
  type: 'cloudflare-workers',
  async discover(ctx, source) {
    if (source.type !== 'cloudflare-workers') return wrongSource(source.type);
    if (ctx.environment !== 'preview') return [];
    const perPage = 100;
    const base = `/accounts/${encodeURIComponent(source.accountId)}/workers/workers/${encodeURIComponent(source.script)}/versions`;
    const out: DeploymentCandidate[] = [];
    for (let page = 1; page <= CLOUDFLARE_MAX_PAGES; page++) {
      const body = await cloudflareGet(ctx, `${base}?page=${page}&per_page=${perPage}`);
      const items = Array.isArray(body.result) ? body.result.map(obj) : [];
      for (const v of items) {
        const annotations = obj(v.annotations);
        const tagged = fullSha(str(annotations['workers/tag']).trim());
        const inMessage = (str(annotations['workers/message']).match(/\b[0-9a-f]{40}\b/gi) ?? []).map((s) => s.toLowerCase());
        if (tagged !== ctx.headSha && !(tagged === null && inMessage.includes(ctx.headSha))) continue;
        const url = (Array.isArray(v.urls) ? v.urls : []).find((u): u is string => typeof u === 'string' && u.length > 0);
        const id = str(v.id);
        if (!url || !id) continue;
        out.push({ url, provider: 'cloudflare-workers', deploymentId: id, sha: ctx.headSha, source: 'cloudflare-workers-api', ready: true });
      }
      if (out.length > 0 || items.length < perPage) break;
    }
    return out;
  },
};

/* ------------------------------------------------------------------- static */

/** An explicitly configured URL. Configuration does not say which commit it serves. */
export const staticProvider: DeploymentProvider = {
  type: 'static',
  async discover(_ctx, source) {
    if (source.type !== 'static') return wrongSource(source.type);
    return [{ url: source.url, provider: 'static', deploymentId: 'static', sha: null, source: 'config', ready: true }];
  },
};

export const defaultProviders: Record<DiscoverySource['type'], DeploymentProvider> = {
  'github-deployments': githubDeploymentsProvider,
  comment: commentProvider,
  'cloudflare-pages': cloudflarePagesProvider,
  'cloudflare-workers': cloudflareWorkersProvider,
  static: staticProvider,
};
