import { createServer, type Server } from 'node:http';
import fc from 'fast-check';
import type { Browser } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlaywrightProvider } from '@yomorai/browser';
import type { BrowserProvider } from '@yomorai/core';
import { request, scenario, type SampleServer } from '../e2e/sample.ts';

/**
 * Conformance of browser execution to formal/isolation/Isolation.tla, on a
 * real browser.
 *
 * An execution is <<repo, env, pr>>. Each <<repo, env>> has its own secret,
 * applied as a session cookie for that environment's origin. Generated rounds
 * run several executions at the same time. After every round the model's
 * invariants are checked on what the server actually received:
 *
 *   NoSecretAcrossRepoEnv   a request carries only the secret of its own repo and env
 *   NoCookieOutsideOrigin   the other environment's origin never receives the cookie
 *   ContextSingleOwner      (follows from the two above: no request shows two secrets)
 *   ContextDestroyedOnEnd   no browser context is left when executions end
 */

const REPOS = ['repoA', 'repoB'] as const;
const ENVS = ['production', 'preview'] as const;
const PRS = ['pr1', 'pr2'] as const;
const secretOf = (repo: string, env: string) => 'secret-' + repo + '-' + env;

interface Exec {
  repo: (typeof REPOS)[number];
  env: (typeof ENVS)[number];
  pr: (typeof PRS)[number];
  withProfile: boolean;
}

const exec: fc.Arbitrary<Exec> = fc.record({ repo: fc.constantFrom(...REPOS), env: fc.constantFrom(...ENVS), pr: fc.constantFrom(...PRS), withProfile: fc.boolean() });
const rounds = fc.array(fc.array(exec, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 3 });

let server: Server;
let port: number;
let browser: Browser;
let provider: BrowserProvider;
const seen: { tag: string; host: string; cookie: string }[] = [];

// Production and preview are two origins of one test server: different host names, so different cookie scopes.
const hostOf = (env: string) => (env === 'production' ? '127.0.0.1' : 'localhost');
const urlOf = (env: string) => 'http://' + hostOf(env) + ':' + port;

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    seen.push({ tag: u.searchParams.get('tag') ?? '', host: (req.headers.host ?? '').split(':')[0]!, cookie: String(req.headers.cookie ?? '') });
    res.setHeader('access-control-allow-origin', req.headers.origin ?? '*');
    res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('content-type', 'text/html');
    const other = u.searchParams.get('other');
    const tag = u.searchParams.get('tag') ?? '';
    // The page also asks the OTHER environment's origin for a resource, with credentials.
    res.end(other ? '<h1>page</h1><script>fetch(' + JSON.stringify(other + '/x?tag=' + tag + '-cross') + ', { credentials: "include" }).catch(() => {})</script>' : 'ok');
  });
  await new Promise<void>((r) => server.listen(0, '::', r));
  port = (server.address() as { port: number }).port;
  browser = await chromium.launch();
  provider = createPlaywrightProvider({ name: 'local-chromium', launch: async () => browser, permissions: ['local-network-access'] });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((r) => server.close(r));
});

let counter = 0;

async function runRound(execs: Exec[], plant?: (e: Exec) => Exec['env']): Promise<void> {
  const tagged = execs.map((e) => ({ e, tag: 'x' + ++counter }));
  await Promise.all(
    tagged.map(({ e, tag }) => {
      const origin = urlOf(e.env);
      const other = urlOf(e.env === 'production' ? 'preview' : 'production');
      const fake: SampleServer = { url: origin, port, close: async () => {}, requests: () => [], reset: () => {} };
      // A planted defect can declare the wrong origin for the profile.
      const cookieEnv = plant ? plant(e) : e.env;
      const auth = e.withProfile
        ? {
            origins: [urlOf(cookieEnv)],
            storageState: {
              cookies: [{ name: 'sid', value: secretOf(e.repo, e.env), domain: hostOf(cookieEnv), path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }],
              origins: [],
            },
          }
        : null;
      const path = '/page?tag=' + tag + '&other=' + encodeURIComponent(other);
      return provider.execute(request(fake, 'preview', scenario(tag, path, [{ action: 'waitFor', state: 'ready' }]), { auth, audits: { axe: false, focusOrder: false } }));
    }),
  );
  await new Promise((r) => setTimeout(r, 150));

  // ContextDestroyedOnEnd
  expect(browser.contexts().length, 'contexts left after the round').toBe(0);

  for (const { e, tag } of tagged) {
    const own = seen.filter((s) => s.tag === tag);
    const cross = seen.filter((s) => s.tag === tag + '-cross');
    expect(own.length, 'page request of ' + tag).toBeGreaterThan(0);
    const expected = e.withProfile ? 'sid=' + secretOf(e.repo, e.env) : '';
    // NoSecretAcrossRepoEnv / ContextSingleOwner: exactly its own secret, or none.
    for (const s of own) expect(s.cookie, JSON.stringify(e)).toBe(expected);
    // NoCookieOutsideOrigin: the other environment's origin never sees it.
    for (const s of cross) {
      expect(s.host).toBe(hostOf(e.env === 'production' ? 'preview' : 'production'));
      expect(s.cookie, 'cross-origin request of ' + JSON.stringify(e)).toBe('');
    }
  }
}

describe('isolation model conformance', () => {
  it('[BROWSER-006, AUTH-004, AUTH-006, VERIFY-004] concurrent executions see only their own credentials, only on their own origin, and leave nothing behind', async () => {
    await fc.assert(
      fc.asyncProperty(rounds, async (rs) => {
        seen.length = 0;
        for (const r of rs) await runRound(r);
        // Nothing survives into a later execution without a profile.
        await runRound([{ repo: 'repoA', env: 'production', pr: 'pr1', withProfile: false }]);
      }),
      { numRuns: 12 },
    );
  }, 300_000);

  it('[AUTH-006, VERIFY-004] detects credentials applied to an origin the profile does not declare', async () => {
    const out = await fc.check(
      fc.asyncProperty(rounds, async (rs) => {
        seen.length = 0;
        // Planted defect: every profile is bound to the production origin, whatever its environment.
        for (const r of rs) await runRound(r, () => 'production');
      }),
      { numRuns: 12 },
    );
    expect(out.failed).toBe(true);
  }, 300_000);
});
