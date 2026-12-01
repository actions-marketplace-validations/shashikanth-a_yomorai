import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { systemClock, type BrowserProvider, type ExecutionRequest } from '@yomorai/core';
import type { AuthResolver } from '@yomorai/engine';
import { RepoConfig, type AuditRecord, type PullRequestInfo, type RepoConfigInput } from '@yomorai/schemas';
import { generateKeyHex } from '@yomorai/security';
import { SqlMetadataStore } from '@yomorai/storage';
import { createAuthResolver, saveProfileSecret, type AuthResolverDeps } from '@yomorai/auth-profiles';
import { localHeadedChannel } from '../../packages/auth-profiles/src/node.ts';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { createLocalEngine } from '../../packages/adapters-node/src/local.ts';
import { nodeSqliteDriver } from '../../packages/adapters-node/src/storage/index.ts';
import { TEST_EMAIL, TEST_PASSWORD } from '../../apps/sample-app/server/serve.mjs';
import { request, scenario, serveVariant, type SampleServer } from './sample.ts';

const REPO = 'larkspur/shop';
const KEY = generateKeyHex();
const SHA_PROD = 'a'.repeat(40);
const SHA_PREV = 'b'.repeat(40);

let chromiumProvider: BrowserProvider;
let executed: ExecutionRequest[] = [];
let browser: BrowserProvider;
let prod: SampleServer;
let prev: SampleServer;

const loginFlow = (path = '/login') => ({
  path,
  steps: [
    { action: 'type' as const, target: { label: 'Email' }, text: '{{credentials.email}}' },
    { action: 'type' as const, target: { label: 'Password' }, text: '{{credentials.password}}' },
    { action: 'click' as const, target: { role: 'button', name: 'Sign in' } },
  ],
  success: '#account',
});

const configWith = (authProfiles: RepoConfigInput['authProfiles'], over: Partial<RepoConfigInput> = {}) =>
  RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: [prod.url], discovery: [{ type: 'static', url: prod.url }] },
      preview: { origins: [prev.url], discovery: [{ type: 'static', url: prev.url }] },
    },
    defaultViewports: ['desktop-1440'],
    authProfiles,
    ...over,
  });

async function setup(authProfiles: RepoConfigInput['authProfiles'], over: Partial<AuthResolverDeps> = {}) {
  const config = configWith(authProfiles);
  const store = new SqlMetadataStore(nodeSqliteDriver(':memory:'), { clock: systemClock, secretValues: [] });
  await store.migrate();
  for (const [profileId, p] of Object.entries(config.authProfiles)) {
    if (p.mode === 'authenticated')
      await saveProfileSecret({
        store,
        keyHex: KEY,
        keyVersion: 'k1',
        repository: REPO,
        environment: p.environment,
        profileId,
        payload: { credentials: { email: TEST_EMAIL, password: TEST_PASSWORD } },
        clock: systemClock,
      });
  }
  const resolver = createAuthResolver({
    config,
    store,
    secrets: { get: async (name) => (name === 'YOMORAI_PROFILE_KEY' ? KEY : null) },
    browser,
    coordinator: { awaitHumanAuth: async () => ({ ok: true }) },
    audit: async (record) => void (await store.appendAudit(record)),
    clock: systemClock,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    analysis: config.analysis,
    ...over,
  });
  return { config, store, resolver, audits: (): Promise<AuditRecord[]> => store.listAudit({}) };
}

const ask = (over: Partial<Parameters<AuthResolver['stateFor']>[0]> = {}) => ({
  reviewId: 'rev-1',
  repository: REPO,
  environment: 'preview' as const,
  profileId: 'tester',
  baseUrl: prev.url,
  executionId: 'ex-auth-1',
  ...over,
});
const account = () => scenario('account', '/account', [{ action: 'assert', expect: { kind: 'visible', target: { css: '#account' } } }]);
const logins = (s: SampleServer) => s.requests().filter((r) => r.method === 'POST' && r.path === '/api/login').length;
const typedSteps = () => executed.filter((r) => r.stopBefore === null && r.scenario.steps.some((s) => s.action === 'type'));

beforeAll(async () => {
  chromiumProvider = localChromiumProvider();
  browser = { name: chromiumProvider.name, execute: (r) => (executed.push(r), chromiumProvider.execute(r)), close: () => chromiumProvider.close() };
  [prod, prev] = await Promise.all([serveVariant('baseline', SHA_PROD), serveVariant('baseline', SHA_PREV)]);
}, 240_000);

afterAll(async () => {
  await chromiumProvider?.close();
  await Promise.all([prod?.close(), prev?.close()]);
});

beforeEach(() => {
  executed = [];
  prod.reset();
  prev.reset();
});

describe('authenticated profiles against the sample application', () => {
  it('[AUTH-001, AUTH-004] a scripted login reaches /account, and the resulting state opens /account in a following execution without logging in', async () => {
    const s = await setup({ tester: { mode: 'authenticated', environment: 'preview', origins: [prev.url], login: loginFlow() } });
    // Without the state, /account sends the visitor to the sign-in page.
    const anonymous = await browser.execute(request(prev, 'preview', account()));
    expect(anonymous.steps.completed).toBe(false);
    expect(anonymous.steps.steps.at(-1)!.url).toContain('/login');

    const state = await s.resolver.stateFor(ask());
    expect(state!.origins).toEqual([prev.url]);
    expect(logins(prev)).toBe(1);
    expect(logins(prod)).toBe(0);

    const following = await browser.execute(request(prev, 'preview', account(), { auth: state }));
    expect(following.steps.completed).toBe(true);
    expect(following.steps.steps.at(-1)!.url).toMatch(/\/account$/);
    expect(following.authChallenge).toBeNull();
    // Still one login: the second execution used the state.
    expect(logins(prev)).toBe(1);
    // The captured state was not written back to the store.
    expect(await s.store.listAuthProfiles(REPO)).toHaveLength(1);
    const row = await s.store.getAuthProfile(REPO, 'preview', 'tester');
    expect(row!.encrypted).not.toContain(TEST_PASSWORD);
  });

  it('[AUTH-006] the state is applied only to the declared origin', async () => {
    const s = await setup({ tester: { mode: 'authenticated', environment: 'preview', origins: [prev.url], login: loginFlow() } });
    const state = (await s.resolver.stateFor(ask()))!;
    const cookies = (state.storageState as { cookies: { name: string; domain: string }[] }).cookies;
    expect(cookies.map((c) => [c.name, c.domain])).toEqual([['session', new URL(prev.url).hostname]]);
    // The same server reached under another host name is another origin: the session is not sent there.
    const elsewhere = prev.url.replace('127.0.0.1', 'localhost');
    const other = await browser.execute({ ...request(prev, 'preview', account(), { auth: state }), baseUrl: elsewhere, allowedOrigins: [elsewhere] });
    expect(other.steps.completed).toBe(false);
    expect(other.steps.steps.at(-1)!.url).toContain('/login');
    // And the profile's credentials are never typed into an undeclared origin.
    await expect(s.resolver.stateFor(ask({ baseUrl: elsewhere }))).rejects.toMatchObject({ code: 'origin_not_allowed' });
    await expect(s.resolver.stateFor(ask({ baseUrl: prod.url }))).rejects.toMatchObject({ code: 'origin_not_allowed' });
    expect(logins(prev)).toBe(1);
  });

  it('[AUTH-003] a CAPTCHA on the sign-in page stops the login: nothing is typed, nothing is solved', async () => {
    const s = await setup({ tester: { mode: 'authenticated', environment: 'preview', origins: [prev.url], login: loginFlow('/captcha-login') } });
    const error = await s.resolver.stateFor(ask()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'auth_challenge_detected', details: { challenge: 'captcha' } });
    expect((error as Error).message).not.toContain(TEST_PASSWORD);
    // Only the look at the page ran, and it stopped before the first typing step.
    expect(executed).toHaveLength(1);
    expect(executed[0]!.stopBefore).toBe(1);
    expect(typedSteps()).toEqual([]);
    expect(prev.requests().filter((r) => r.method !== 'GET')).toEqual([]);
    // The challenge frame was loaded once by the page and never driven.
    expect(prev.requests().filter((r) => r.path.startsWith('/__captcha/')).length).toBeLessThanOrEqual(1);
  });

  it('[AUTH-003] a verification-code page in authenticated mode stops with auth_challenge_detected', async () => {
    const s = await setup({
      tester: {
        mode: 'authenticated',
        environment: 'preview',
        origins: [prev.url],
        login: {
          path: '/account/mfa',
          steps: [
            { action: 'type', target: { label: 'Verification code' }, text: '{{credentials.password}}' },
            { action: 'click', target: { role: 'button', name: 'Verify' } },
          ],
          success: '#mfa-ok',
        },
      },
    });
    await expect(s.resolver.stateFor(ask())).rejects.toMatchObject({ code: 'auth_challenge_detected', details: { challenge: 'mfa' } });
    expect(typedSteps()).toEqual([]);
    expect(prev.requests().filter((r) => r.path === '/api/mfa')).toEqual([]);
  });

  it('[AUTH-005] a production profile without readOnly is refused; with it, the production guard still blocks the login request', async () => {
    const s = await setup({ prod: { mode: 'authenticated', environment: 'production', origins: [prod.url], readOnly: true, login: loginFlow() } });
    s.config.authProfiles.prod!.readOnly = false;
    await expect(s.resolver.stateFor(ask({ environment: 'production', profileId: 'prod', baseUrl: prod.url }))).rejects.toMatchObject({ code: 'invalid_config' });
    expect(executed).toEqual([]);
    expect(await s.audits()).toEqual([]);
    // Declared read-only it is loaded, but its POST is not on production's safe-request list, so the guard stops it.
    s.config.authProfiles.prod!.readOnly = true;
    await expect(s.resolver.stateFor(ask({ environment: 'production', profileId: 'prod', baseUrl: prod.url }))).rejects.toMatchObject({ code: 'not_authorized' });
    expect(logins(prod)).toBe(0);
  });

  it('[AUDIT-001, AUTH-004] the load is audited with profile, review and execution, and the record holds no secret', async () => {
    const s = await setup({ tester: { mode: 'authenticated', environment: 'preview', origins: [prev.url], login: loginFlow() } });
    const state = (await s.resolver.stateFor(ask({ reviewId: 'rev-42', executionId: 'ex-42' })))!;
    const cookie = (state.storageState as { cookies: { value: string }[] }).cookies[0]!.value;
    const records = await s.audits();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      action: 'credential_accessed',
      outcome: 'success',
      actor: { type: 'system' },
      target: { repository: REPO, reviewId: 'rev-42', executionId: 'ex-42', subject: 'auth-profile:tester:preview' },
    });
    for (const secret of [TEST_EMAIL, TEST_PASSWORD, cookie, KEY]) expect(JSON.stringify(records)).not.toContain(secret);
    expect(await s.store.verifyAudit()).toMatchObject({ ok: true });
  });
});

describe('human-assisted profiles', () => {
  const profiles = (minutes = 5): RepoConfigInput['authProfiles'] => ({
    sso: { mode: 'human_assisted', environment: 'preview', origins: [prev.url], login: loginFlow(), humanTimeoutMinutes: minutes },
  });

  it('[AUTH-002] the review waits, a person signs in through the local browser, and the state is used for the following execution', async () => {
    // The window a person would see, opened without a display so the test can act as that person.
    const visible = await chromium.launch({ headless: true });
    const waited: string[] = [];
    try {
      const s = await setup(profiles(), { humanAuth: localHeadedChannel({ launch: async () => visible }), coordinator: { awaitHumanAuth: async (id) => (waited.push(id), { ok: true }) } });
      const pending = s.resolver.stateFor(ask({ profileId: 'sso' }));
      await expect.poll(() => visible.contexts()[0]?.pages()[0]?.url() ?? '', { timeout: 20_000 }).toContain('/login');
      expect(waited).toEqual(['rev-1']);
      const page = visible.contexts()[0]!.pages()[0]!;
      await page.getByLabel('Email').fill(TEST_EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Sign in' }).click();
      const state = (await pending)!;
      // Confirmed by the success selector; the window is closed afterwards.
      expect(visible.isConnected()).toBe(false);
      const following = await browser.execute(request(prev, 'preview', account(), { auth: state }));
      expect(following.steps.completed).toBe(true);
      expect((await s.audits()).map((a) => [a.action, a.outcome]).reverse()).toEqual([
        ['human_auth_requested', 'success'],
        ['human_auth_completed', 'success'],
      ]);
      // Yomorai itself typed nothing: no scripted execution ran for the login.
      expect(typedSteps()).toEqual([]);
      expect(await s.store.listAuthProfiles(REPO)).toEqual([]);
    } finally {
      await visible.close().catch(() => {});
    }
  });

  it('[AUTH-002] with nobody signing in, the wait ends as human_auth_timeout and the browser is closed', async () => {
    const visible = await chromium.launch({ headless: true });
    try {
      // The timeout is ended by hand, but only once the resolver has started waiting for it. The sign-in
      // URL is visible as soon as navigation commits, before the page's `load` (fonts, images) completes
      // and before the wait begins; ending a timer that does not exist yet would leave the review waiting.
      let expire: () => void = () => {};
      let timerStarted: () => void = () => {};
      const waiting = new Promise<void>((r) => (timerStarted = r));
      const s = await setup(profiles(1), { humanAuth: localHeadedChannel({ launch: async () => visible }), sleep: () => new Promise<void>((r) => ((expire = r), timerStarted())) });
      const pending = s.resolver.stateFor(ask({ profileId: 'sso' })).catch((e: unknown) => e);
      await expect.poll(() => visible.contexts()[0]?.pages()[0]?.url() ?? '', { timeout: 20_000 }).toContain('/login');
      await waiting;
      expire();
      expect(await pending).toMatchObject({ code: 'human_auth_timeout' });
      await expect.poll(() => visible.isConnected(), { timeout: 10_000 }).toBe(false);
      expect((await s.audits()).map((a) => [a.action, a.outcome]).reverse()).toEqual([
        ['human_auth_requested', 'success'],
        ['human_auth_completed', 'failure'],
      ]);
      expect(logins(prev)).toBe(0);
    } finally {
      await visible.close().catch(() => {});
    }
  });
});

describe('in a review', () => {
  it('[AUTH-001] a public scenario loads no credentials; only the scenario that names a profile does', async () => {
    const config = configWith(
      { tester: { mode: 'authenticated', environment: 'preview', origins: [prev.url], login: loginFlow() } },
      {
        routes: {
          framework: 'react-router',
          include: [
            { path: '/pricing', critical: true },
            { path: '/account', authProfile: 'tester', critical: true },
          ],
        },
      },
    );
    const asked: Parameters<AuthResolver['stateFor']>[0][] = [];
    let resolver: AuthResolver | null = null;
    const engine = await createLocalEngine({
      repository: REPO,
      config,
      configVersion: 'test',
      actor: 'local:reviewer',
      browser,
      secrets: { get: async (name) => (name === 'YOMORAI_PROFILE_KEY' ? KEY : null) },
      secretValues: [TEST_EMAIL, TEST_PASSWORD],
      auth: { stateFor: (i) => (asked.push(i), resolver!.stateFor(i)) },
    });
    try {
      await saveProfileSecret({
        store: engine.store,
        keyHex: KEY,
        keyVersion: 'k1',
        repository: REPO,
        environment: 'preview',
        profileId: 'tester',
        payload: { credentials: { email: TEST_EMAIL, password: TEST_PASSWORD } },
        clock: systemClock,
      });
      resolver = createAuthResolver({
        config,
        store: engine.store,
        secrets: engine.deps.secrets,
        browser,
        coordinator: engine.deps.coordinator,
        audit: async (r) => void (await engine.store.appendAudit(r)),
        clock: systemClock,
        sleep: engine.deps.sleep,
        analysis: config.analysis,
      });
      const pr: PullRequestInfo = {
        repository: REPO,
        number: 12,
        title: 'Tidy account page copy',
        body: 'No visible change intended.',
        labels: [],
        author: 'dev-ada',
        baseRef: 'main',
        baseSha: SHA_PROD,
        headSha: SHA_PREV,
        isFork: false,
        isDraft: false,
        files: [],
      };
      const deployment = (environment: 'production' | 'preview', s: SampleServer, sha: string) => ({
        environment,
        url: s.url,
        provider: 'static',
        deploymentId: environment + '-1',
        sha,
        source: 'test',
        readyAt: null,
      });
      const outcome = await engine.review({ pr, deployments: { production: deployment('production', prod, SHA_PROD), preview: deployment('preview', prev, SHA_PREV) }, only: { categories: ['dom'] } });
      expect(outcome.report).not.toBeNull();
      const scenarios = outcome.report!.scenarios;
      expect(scenarios.some((s) => s.route === '/pricing' && s.authProfile === null)).toBe(true);
      // Credentials were requested only for the scenario that names the profile, only in the profile's environment.
      expect(asked.length).toBeGreaterThanOrEqual(1);
      expect(new Set(asked.map((a) => a.profileId + ':' + a.environment))).toEqual(new Set(['tester:preview']));
      const loads = (await engine.store.listAudit({})).filter((a) => a.action === 'credential_accessed');
      expect(loads).toHaveLength(asked.length);
      expect(new Set(loads.map((a) => a.target.executionId))).toEqual(new Set(asked.map((a) => a.executionId)));
      // Every execution of a public scenario ran without state; the account scenario ran with it.
      const reviewRuns = executed.filter((r) => !r.scenario.id.startsWith('auth-login-'));
      expect(reviewRuns.filter((r) => r.scenario.authProfile === null).length).toBeGreaterThan(0);
      expect(reviewRuns.filter((r) => r.scenario.authProfile === null).every((r) => r.auth === null)).toBe(true);
      expect(reviewRuns.filter((r) => r.scenario.authProfile === 'tester' && r.environment === 'preview').every((r) => r.auth !== null)).toBe(true);
      expect(reviewRuns.some((r) => r.scenario.authProfile === 'tester' && r.environment === 'production')).toBe(false);
      expect(logins(prod)).toBe(0);
    } finally {
      await engine.close();
    }
  });
});
