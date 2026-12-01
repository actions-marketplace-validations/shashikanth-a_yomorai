import { beforeEach, describe, expect, it } from 'vitest';
import { RepoConfig, YomoraiError } from '@yomorai/schemas';
import { canonicalJson, sha256Hex } from '@yomorai/security';
import { nodeSqliteDriver, type NodeSqliteDriver } from '../../adapters-node/src/storage/sqlite.ts';
import { sampleConfig } from '../../schemas/src/testing.ts';
import { SqlMetadataStore } from './metadata-store.ts';
import type { SqlDriver } from './sql.ts';
import { sampleCandidate, sampleEvidence, sampleReview, T0, T0_MS } from './testing.ts';

const codeOf = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'no error',
    (e: unknown) => (e instanceof YomoraiError ? e.code : String(e)),
  );
const iso = (ms: number): string => new Date(ms).toISOString();

describe('SqlMetadataStore', () => {
  let driver: NodeSqliteDriver;
  let clock: { t: number; now(): number };
  let store: SqlMetadataStore;

  beforeEach(async () => {
    driver = nodeSqliteDriver(':memory:');
    clock = {
      t: T0_MS,
      now() {
        return this.t;
      },
    };
    store = new SqlMetadataStore(driver, { clock });
    await store.migrate();
  });

  it('[STORE-001] configuration versions are immutable and the newest one is the default', async () => {
    const v1 = RepoConfig.parse(sampleConfig());
    const v2 = RepoConfig.parse(sampleConfig({ retention: { screenshotsDays: 7, domDays: 30, performanceDays: 90, modelIoDays: 14, auditDays: 365 } }));
    expect(await store.getConfig('acme/shop')).toBeNull();
    await store.saveConfig('acme/shop', 'cfg-1', v1, 'maint-mia');
    clock.t += 1000;
    await store.saveConfig('acme/shop', 'cfg-2', v2, 'dev-ada');
    await store.saveConfig('acme/shop', 'cfg-1', v1, 'maint-mia'); // same content: accepted, changes nothing
    expect(await codeOf(store.saveConfig('acme/shop', 'cfg-1', v2, 'dev-ada'))).toBe('invalid_input');
    expect(await store.getConfig('acme/shop')).toEqual({ version: 'cfg-2', config: v2, author: 'dev-ada', savedAt: iso(T0_MS + 1000) });
    expect(await store.getConfig('acme/shop', 'cfg-1')).toEqual({ version: 'cfg-1', config: v1, author: 'maint-mia', savedAt: T0 });
    expect(await store.getConfig('acme/shop', 'cfg-9')).toBeNull();
    expect(await store.getConfig('acme/other')).toBeNull();
    expect(await codeOf(store.saveConfig('acme/shop', 'cfg-3', { version: 1 } as never, 'x'))).toBe('invalid_input');
  });

  it('[STORE-001] authentication profiles are stored encrypted and listed without the blob', async () => {
    const profile = { repository: 'acme/shop', environment: 'preview' as const, profileId: 'member', encrypted: '{"v":1,"iv":"aa","ct":"bb"}', keyVersion: 'k1', updatedAt: T0 };
    await store.putAuthProfile(profile);
    await store.putAuthProfile({ ...profile, environment: 'production', profileId: 'viewer' });
    await store.putAuthProfile({ ...profile, encrypted: '{"v":1,"iv":"cc","ct":"dd"}', keyVersion: 'k2' });
    expect(await store.getAuthProfile('acme/shop', 'preview', 'member')).toEqual({ ...profile, encrypted: '{"v":1,"iv":"cc","ct":"dd"}', keyVersion: 'k2' });
    expect(await store.getAuthProfile('acme/shop', 'production', 'member')).toBeNull();
    const listed = await store.listAuthProfiles('acme/shop');
    expect(listed).toEqual([
      { repository: 'acme/shop', environment: 'preview', profileId: 'member', keyVersion: 'k2', updatedAt: T0 },
      { repository: 'acme/shop', environment: 'production', profileId: 'viewer', keyVersion: 'k1', updatedAt: T0 },
    ]);
    // Plaintext storage state is refused.
    expect(await codeOf(store.putAuthProfile({ ...profile, encrypted: 'session=abc123' }))).toBe('invalid_input');
    expect(await codeOf(store.putAuthProfile({ ...profile, environment: 'staging' as never }))).toBe('invalid_input');
  });

  it('[STORE-001] API tokens are found by hash, touched and revoked once', async () => {
    const token = { id: 'tok-1', repository: 'acme/shop', name: 'ci', tokenHash: 'h'.repeat(64), scopes: ['reviews:read'], createdAt: T0, lastUsedAt: null, revokedAt: null };
    await store.putApiToken(token);
    await store.putApiToken({ ...token, id: 'tok-2', tokenHash: 'g'.repeat(64), name: 'laptop' });
    expect(await store.findApiToken(token.tokenHash)).toEqual(token);
    expect(await store.findApiToken('unknown')).toBeNull();
    await store.touchApiToken('tok-1', iso(T0_MS + 1000));
    await store.revokeApiToken('tok-1', iso(T0_MS + 2000));
    await store.revokeApiToken('tok-1', iso(T0_MS + 9000));
    expect(await store.findApiToken(token.tokenHash)).toEqual({ ...token, lastUsedAt: iso(T0_MS + 1000), revokedAt: iso(T0_MS + 2000) });
    expect((await store.listApiTokens('acme/shop')).map((t) => t.id)).toEqual(['tok-1', 'tok-2']);
    expect(await store.listApiTokens('acme/other')).toEqual([]);
    expect(await codeOf(store.revokeApiToken('tok-9', T0))).toBe('not_found');
    // Two tokens can never share a hash.
    await expect(store.putApiToken({ ...token, id: 'tok-3' })).rejects.toThrow();
  });

  it('[STORE-001] a test candidate decision updates state, decider and time only', async () => {
    await store.saveReview(sampleReview());
    await store.saveTestCandidates([sampleCandidate(), sampleCandidate({ id: 'tc-2', reviewId: 'rev-2' })]);
    await store.updateTestCandidate('tc-1', { state: 'approved', decidedBy: 'maint-mia', decidedAt: T0 });
    expect(await store.getTestCandidate('tc-1')).toEqual(sampleCandidate({ state: 'approved', decidedBy: 'maint-mia', decidedAt: T0 }));
    expect((await store.listTestCandidates({ reviewId: 'rev-2' })).map((c) => c.id)).toEqual(['tc-2']);
    expect((await store.listTestCandidates({})).map((c) => c.id)).toEqual(['tc-1', 'tc-2']);
    expect(await codeOf(store.updateTestCandidate('tc-9', { state: 'rejected', decidedBy: 'x', decidedAt: T0 }))).toBe('not_found');
    expect(await codeOf(store.updateTestCandidate('tc-1', { state: 'bogus' as never, decidedBy: 'x', decidedAt: T0 }))).toBe('invalid_input');
  });

  it('[STORE-003] the reserved expiry note cannot be written by a caller', async () => {
    expect(await codeOf(store.putEvidence(sampleEvidence({ note: 'evidence_expired:2026-01-01T00:00:00.000Z' })))).toBe('invalid_input');
    expect(await store.getEvidence('ev-1')).toBeNull();
  });

  it('[STORE-004] expiry times written with and without milliseconds are compared as instants', async () => {
    await store.putEvidence(sampleEvidence({ id: 'ev-a', expiresAt: '2026-12-01T00:00:00Z' }));
    await store.putEvidence(sampleEvidence({ id: 'ev-b', expiresAt: '2026-12-01T00:00:00.500Z' }));
    expect((await store.listExpiredEvidence('2026-12-01T00:00:00.100Z', 10)).map((e) => e.id)).toEqual(['ev-a']);
    expect((await store.listExpiredEvidence('2026-12-01T00:00:01Z', 10)).map((e) => e.id)).toEqual(['ev-a', 'ev-b']);
    expect((await store.getEvidence('ev-a'))?.expiresAt).toBe('2026-12-01T00:00:00Z');
  });

  it('[AUDIT-003] the hash is sha256(prevHash + canonical JSON of the record without its hash)', async () => {
    const input = {
      actor: { type: 'github_app' as const, id: 'yomorai' },
      action: 'result_published' as const,
      target: { repository: 'acme/shop', prNumber: 7 },
      outcome: 'success' as const,
      reason: 'check_run_updated',
    };
    const first = await store.appendAudit(input);
    const second = await store.appendAudit(input);
    const { hash: h1, ...body1 } = first;
    const { hash: h2, ...body2 } = second;
    expect(h1).toBe(await sha256Hex('' + canonicalJson(body1)));
    expect(h2).toBe(await sha256Hex(h1 + canonicalJson(body2)));
    expect(body2).toEqual({ seq: 2, timestamp: T0, ...input, prevHash: h1 });
  });

  it('[AUDIT-003] a long log verifies across pages and a late break is still found', async () => {
    for (let i = 0; i < 1010; i++)
      await store.appendAudit({ actor: { type: 'system', id: 'orchestrator' }, action: 'execution_started', target: { reviewId: `rev-${i}` }, outcome: 'success', reason: 'started' });
    expect(await store.verifyAudit()).toEqual({ ok: true, records: 1010 });
    await driver.run('DROP TRIGGER audit_no_delete');
    await driver.run('DELETE FROM audit_log WHERE seq = 1005');
    expect(await store.verifyAudit()).toMatchObject({ ok: false, brokenAtSeq: 1005 });
  });

  it('[AUDIT-003] a writer that loses the race re-reads the head, waits and appends after the winner', async () => {
    const waits: number[] = [];
    // Another process appends between this store's read of the head and its write, twice.
    let interference = 2;
    const other = new SqlMetadataStore(driver, { clock });
    const racing: SqlDriver = {
      run: (sql, params) => driver.run(sql, params),
      all: (sql, params) => driver.all(sql, params),
      batch: async (statements) => {
        if (interference > 0 && statements.some((s) => s.sql.includes('audit_head'))) {
          interference--;
          await other.appendAudit({ actor: { type: 'system', id: 'other' }, action: 'execution_started', target: {}, outcome: 'success', reason: 'other' });
        }
        return driver.batch(statements);
      },
    };
    const slow = new SqlMetadataStore(racing, { clock, sleep: async (ms) => void waits.push(ms) });
    const record = await slow.appendAudit({ actor: { type: 'system', id: 'slow' }, action: 'execution_started', target: {}, outcome: 'success', reason: 'slow' });
    expect(record.seq).toBe(3);
    expect(waits).toHaveLength(2);
    expect(await store.verifyAudit()).toEqual({ ok: true, records: 3 });
    expect((await store.listAudit({})).map((r) => r.actor.id)).toEqual(['slow', 'other', 'other']);
  });

  it('[AUDIT-003] appending fails with a retryable error instead of forking the chain when contention never ends', async () => {
    const other = new SqlMetadataStore(driver, { clock });
    const racing: SqlDriver = {
      run: (sql, params) => driver.run(sql, params),
      all: (sql, params) => driver.all(sql, params),
      batch: async (statements) => {
        await other.appendAudit({ actor: { type: 'system', id: 'other' }, action: 'execution_started', target: {}, outcome: 'success', reason: 'other' });
        return driver.batch(statements);
      },
    };
    const starved = new SqlMetadataStore(racing, { clock, sleep: async () => undefined });
    const error = await starved.appendAudit({ actor: { type: 'system', id: 'starved' }, action: 'execution_started', target: {}, outcome: 'success', reason: 'x' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'internal', retryable: true });
    const verified = await store.verifyAudit();
    expect(verified.ok).toBe(true);
    expect((await store.listAudit({ limit: 1000 })).every((r) => r.actor.id === 'other')).toBe(true);
  });

  it('[AUDIT-002] an audit record cannot be appended before the schema exists', async () => {
    const empty = new SqlMetadataStore(nodeSqliteDriver(':memory:'), { clock });
    await expect(empty.appendAudit({ actor: { type: 'system', id: 'x' }, action: 'config_changed', target: {}, outcome: 'success', reason: 'x' })).rejects.toThrow();
  });
});
