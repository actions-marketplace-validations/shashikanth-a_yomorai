import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemClock, type BrowserProvider } from '@yomorai/core';
import type { AuthResolver } from '@yomorai/engine';
import { RepoConfig, type PullRequestInfo } from '@yomorai/schemas';
import { createRedactor, generateKeyHex } from '@yomorai/security';
import { createLogger, memorySink } from '@yomorai/telemetry';
import { renderComment, renderDetails, renderHtml, renderSummary } from '@yomorai/reporting';
import { createAuthResolver, saveProfileSecret, secretValuesOf, type ProfileSecretPayload } from '@yomorai/auth-profiles';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import { createLocalEngine, type LocalEngine } from '../../packages/adapters-node/src/local.ts';
import { TEST_EMAIL, TEST_PASSWORD } from '../../apps/sample-app/server/serve.mjs';
import { serveVariant, type SampleServer } from '../e2e/sample.ts';

/**
 * AUTH-004, scenario "Log scan": after an authenticated review, nothing the
 * review wrote anywhere contains a credential or the session it obtained.
 */

const REPO = 'larkspur/shop';
const KEY = generateKeyHex();
const SHA_PROD = 'a'.repeat(40);
const SHA_PREV = 'b'.repeat(40);
const payload: ProfileSecretPayload = { credentials: { email: TEST_EMAIL, password: TEST_PASSWORD } };

let browser: BrowserProvider;
let prod: SampleServer;
let prev: SampleServer;
let engine: LocalEngine;
let reviewId: string;
const logs = memorySink();
const sessionCookies = new Set<string>();
let logins = 0;

/** Every form in which a value could have been written. */
const forms = (secret: string) => [...new Set([secret, encodeURIComponent(secret), Buffer.from(secret).toString('base64'), Buffer.from(secret).toString('hex')])];
const occurrences = (haystack: Buffer, secrets: string[]) => secrets.flatMap(forms).filter((f) => haystack.includes(f));

beforeAll(async () => {
  browser = localChromiumProvider();
  [prod, prev] = await Promise.all([serveVariant('baseline', SHA_PROD), serveVariant('baseline', SHA_PREV)]);
  const config = RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: [prod.url], discovery: [{ type: 'static', url: prod.url }] },
      preview: { origins: [prev.url], discovery: [{ type: 'static', url: prev.url }] },
    },
    defaultViewports: ['desktop-1440'],
    routes: { framework: 'react-router', include: [{ path: '/account', authProfile: 'tester', critical: true }] },
    authProfiles: {
      tester: {
        mode: 'authenticated',
        environment: 'preview',
        origins: [prev.url],
        login: {
          path: '/login',
          steps: [
            { action: 'type', target: { label: 'Email' }, text: '{{credentials.email}}' },
            { action: 'type', target: { label: 'Password' }, text: '{{credentials.password}}' },
            { action: 'click', target: { role: 'button', name: 'Sign in' } },
          ],
          success: '#account',
        },
      },
    },
  });
  // The host registers the profile's values with the redactor before the review starts.
  const secretValues = secretValuesOf(payload);
  let resolver: AuthResolver | null = null;
  engine = await createLocalEngine({
    repository: REPO,
    config,
    configVersion: 'test',
    actor: 'local:reviewer',
    browser,
    secrets: { get: async (name) => (name === 'YOMORAI_PROFILE_KEY' ? KEY : null) },
    secretValues,
    logger: createLogger({ sink: logs.sink, redact: createRedactor(secretValues).redact }),
    auth: { stateFor: (i) => resolver!.stateFor(i) },
  });
  await saveProfileSecret({ store: engine.store, keyHex: KEY, keyVersion: 'k1', repository: REPO, environment: 'preview', profileId: 'tester', payload, clock: systemClock });
  resolver = createAuthResolver({
    config,
    store: engine.store,
    secrets: engine.deps.secrets,
    browser,
    coordinator: engine.deps.coordinator,
    audit: async (r) => void (await engine.store.appendAudit(r)),
    registerSecrets: (values) => values.filter((v) => !secretValues.includes(v)).forEach((v) => sessionCookies.add(v)),
    clock: systemClock,
    sleep: engine.deps.sleep,
    analysis: config.analysis,
  });
  const pr: PullRequestInfo = {
    repository: REPO,
    number: 31,
    title: 'Account page copy',
    body: 'Rewords the account page.',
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
  const outcome = await engine.review({ pr, deployments: { production: deployment('production', prod, SHA_PROD), preview: deployment('preview', prev, SHA_PREV) } });
  reviewId = outcome.reviewId;
  logins = prev.requests().filter((r) => r.method === 'POST' && r.path === '/api/login').length;
}, 300_000);

afterAll(async () => {
  await engine?.close();
  await browser?.close();
  await Promise.all([prod?.close(), prev?.close()]);
});

describe('an authenticated review leaves no secret behind', () => {
  it('[AUTH-004] the review really signed in and captured the signed-in page', async () => {
    expect(logins).toBeGreaterThanOrEqual(1);
    expect(sessionCookies.size).toBeGreaterThanOrEqual(1);
    for (const c of sessionCookies) expect(c.length).toBeGreaterThanOrEqual(16);
    const snapshots = await engine.store.listEvidence(reviewId, { kind: 'dom_snapshot', environment: 'preview' });
    expect(snapshots.length).toBeGreaterThanOrEqual(1);
    const texts = await Promise.all(snapshots.map(async (e) => Buffer.from((await engine.deps.blobs.get(e.sha256))!).toString('utf8')));
    // The account page was reached with the session, and its account line was stored with the identity removed.
    expect(texts.some((t) => t.includes('Signed in as') && t.includes('[REDACTED]'))).toBe(true);
    expect((await engine.store.listAudit({})).some((a) => a.action === 'credential_accessed' && a.target.reviewId === reviewId)).toBe(true);
    // The scanner itself recognises each form of a value.
    expect(occurrences(Buffer.from('x ' + Buffer.from(TEST_PASSWORD).toString('base64') + ' ' + encodeURIComponent(TEST_EMAIL)), [TEST_PASSWORD, TEST_EMAIL])).toHaveLength(2);
  });

  it('[AUTH-004] no log event, audit record, evidence item, stored report or rendered report contains a credential or the session cookie', async () => {
    const secrets = [TEST_EMAIL, TEST_PASSWORD, KEY, ...sessionCookies];
    const found: string[] = [];
    const scan = (where: string, data: Uint8Array | string) => {
      const hits = occurrences(Buffer.from(data), secrets);
      if (hits.length) found.push(where + ' (' + hits.length + ' value' + (hits.length > 1 ? 's' : '') + ')');
    };

    expect(logs.events.length).toBeGreaterThan(5);
    logs.events.forEach((e, i) => scan('log event ' + i + ' ' + e.event, JSON.stringify(e)));

    const audit = await engine.store.listAudit({ limit: 1000 });
    expect(audit.length).toBeGreaterThan(2);
    audit.forEach((a) => scan('audit record ' + a.seq + ' ' + a.action, JSON.stringify(a)));

    const evidence = await engine.store.listEvidence(reviewId);
    expect(evidence.length).toBeGreaterThan(4);
    for (const item of evidence) {
      scan('evidence row ' + item.id, JSON.stringify(item));
      const bytes = await engine.deps.blobs.get(item.sha256);
      expect(bytes, item.id).not.toBeNull();
      scan('evidence blob ' + item.kind + ' ' + item.metadata.environment + ' ' + item.metadata.checkpoint, bytes!);
    }

    const report = await engine.store.getReport(reviewId);
    expect(report).not.toBeNull();
    scan('stored report', JSON.stringify(report));
    scan('rendered comment', renderComment(report!));
    scan('rendered details', renderDetails(report!));
    scan('rendered summary', renderSummary(report!));
    scan('rendered html', renderHtml(report!));
    scan('findings', JSON.stringify(await engine.store.listFindings(reviewId)));
    scan('review record', JSON.stringify(await engine.store.getReview(reviewId)));

    // The profile at rest is ciphertext.
    const row = await engine.store.getAuthProfile(REPO, 'preview', 'tester');
    scan('stored profile', row!.encrypted);
    expect(await engine.store.listAuthProfiles(REPO)).toHaveLength(1);

    expect(found).toEqual([]);
  });
});
