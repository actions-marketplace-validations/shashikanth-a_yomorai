import type { MetadataStore } from '@yomorai/core';
import { YomoraiError as MemoryError, type Finding, type MemoryEntry, type NoiseCandidate, type Observation } from '@yomorai/schemas';
import { sha256Hex, utf8 } from '@yomorai/security';

/**
 * Repository memory (CLASS-014). An entry applies to one route, one viewport and one finding fingerprint.
 * The fingerprint names what an observation is about (category, kind, route, viewport, checkpoint, and its
 * selector or its region on a 16-pixel grid), not its wording, so the same region matches across reviews
 * while a different element or a different kind of difference does not.
 */

const GRID = 16;
const snap = (n: number) => Math.round(n / GRID) * GRID;

export async function observationFingerprint(o: Pick<Observation, 'category' | 'kind' | 'route' | 'viewport' | 'checkpoint' | 'selector' | 'region'>): Promise<string> {
  const region = o.region ? [snap(o.region.x), snap(o.region.y), snap(o.region.width), snap(o.region.height)] : null;
  return sha256Hex(utf8(JSON.stringify([o.category, o.kind, o.route, o.viewport, o.checkpoint, o.selector, region])));
}

/** Active entries matching each observation, by observation id. A deterministic failure never matches. */
export async function matchMemory(entries: readonly MemoryEntry[], observations: readonly Observation[]): Promise<Map<string, { id: string; createdBy: string; expiresAt: string }>> {
  const out = new Map<string, { id: string; createdBy: string; expiresAt: string }>();
  if (entries.length === 0) return out;
  for (const o of observations) {
    if (o.deterministicFailure) continue;
    const fp = await observationFingerprint(o);
    const hit = entries.find((e) => e.route === o.route && e.viewport === o.viewport && e.fingerprint === fp);
    if (hit) out.set(o.id, { id: hit.id, createdBy: hit.renewedBy ?? hit.createdBy, expiresAt: hit.expiresAt });
  }
  return out;
}

/* ------------------------------------------------------- maintainer actions */

export const MEMORY_DEFAULT_DAYS = 30;
export const MEMORY_MAX_DAYS = 180;
const DAY_MS = 86_400_000;

type MemoryStore = Pick<MetadataStore, 'putMemoryEntry' | 'getMemoryEntry' | 'listMemoryEntries' | 'putNoiseCandidate' | 'listNoiseCandidates' | 'appendAudit'>;

export interface MemoryActor {
  login: string;
  /** Whether the actor's live permission reaches the repository's maintainer level (AUTHZ-004). */
  maintainer: boolean;
}

const days = (n: number | undefined): number => {
  const d = n ?? MEMORY_DEFAULT_DAYS;
  if (!Number.isInteger(d) || d < 1 || d > MEMORY_MAX_DAYS) throw new MemoryError('invalid_input', 'An entry expires after 1 to ' + MEMORY_MAX_DAYS + ' days.');
  return d;
};

async function refuse(
  store: MemoryStore,
  repository: string,
  actor: MemoryActor,
  subject: string,
  reason: string,
  code: 'not_authorized' | 'deterministic_failure_not_acceptable' | 'invalid_input',
): Promise<never> {
  await store.appendAudit({ actor: { type: 'user', id: actor.login }, action: 'memory_entry_refused', target: { repository, subject }, outcome: 'denied', reason });
  throw new MemoryError(
    code,
    code === 'deterministic_failure_not_acceptable' ? 'A deterministic failure (' + subject + ') cannot be remembered as accepted: deterministic_failure_not_acceptable.' : reason,
  );
}

/**
 * CLASS-014: a maintainer remembers one finding: as an accepted difference, or as a noise mask. Scoped to
 * the finding's route, viewport and fingerprint; expiring; audited. A deterministic failure is refused.
 */
export async function rememberFinding(
  store: MemoryStore,
  input: { repository: string; finding: Finding; kind: 'noise_mask' | 'accepted_baseline'; actor: MemoryActor; days?: number; nowMs: number; id: string; fromCandidate?: string | null },
): Promise<MemoryEntry> {
  const f = input.finding;
  if (!input.actor.maintainer) return refuse(store, input.repository, input.actor, 'finding ' + f.id, 'not_maintainer', 'not_authorized');
  if (f.observation.deterministicFailure)
    return refuse(store, input.repository, input.actor, f.observation.kind + ' on ' + f.route, 'deterministic_failure_not_acceptable', 'deterministic_failure_not_acceptable');
  const d = days(input.days);
  const entry = {
    id: input.id,
    repository: input.repository,
    kind: input.kind,
    route: f.route,
    viewport: f.viewport,
    fingerprint: await observationFingerprint(f.observation),
    description: f.category + ' ' + f.observation.kind + ' on ' + f.route + ' (' + f.viewport + ')',
    createdBy: input.actor.login,
    createdAt: new Date(input.nowMs).toISOString(),
    renewedBy: null,
    renewedAt: null,
    expiresAt: new Date(input.nowMs + d * DAY_MS).toISOString(),
    removedBy: null,
    removedAt: null,
    fromCandidate: input.fromCandidate ?? null,
  };
  await store.putMemoryEntry(entry);
  await store.appendAudit({
    actor: { type: 'user', id: input.actor.login },
    action: 'memory_entry_created',
    target: { repository: input.repository, subject: entry.id + ' ' + entry.kind + ' ' + entry.description },
    outcome: 'success',
    reason: 'expires:' + entry.expiresAt,
  });
  return entry;
}

/** CLASS-014: extend an entry by up to the maximum, from now. */
export async function renewMemoryEntry(store: MemoryStore, input: { repository: string; id: string; actor: MemoryActor; days?: number; nowMs: number }) {
  if (!input.actor.maintainer) return refuse(store, input.repository, input.actor, input.id, 'not_maintainer', 'not_authorized');
  const entry = await store.getMemoryEntry(input.id);
  if (!entry || entry.repository !== input.repository || entry.removedAt) throw new MemoryError('not_found', 'No memory entry ' + input.id + '.');
  const next = { ...entry, renewedBy: input.actor.login, renewedAt: new Date(input.nowMs).toISOString(), expiresAt: new Date(input.nowMs + days(input.days) * DAY_MS).toISOString() };
  await store.putMemoryEntry(next);
  await store.appendAudit({
    actor: { type: 'user', id: input.actor.login },
    action: 'memory_entry_renewed',
    target: { repository: input.repository, subject: entry.id },
    outcome: 'success',
    reason: 'expires:' + next.expiresAt,
  });
  return next;
}

export async function removeMemoryEntry(store: MemoryStore, input: { repository: string; id: string; actor: MemoryActor; nowMs: number }) {
  if (!input.actor.maintainer) return refuse(store, input.repository, input.actor, input.id, 'not_maintainer', 'not_authorized');
  const entry = await store.getMemoryEntry(input.id);
  if (!entry || entry.repository !== input.repository) throw new MemoryError('not_found', 'No memory entry ' + input.id + '.');
  const next = { ...entry, removedBy: input.actor.login, removedAt: new Date(input.nowMs).toISOString() };
  await store.putMemoryEntry(next);
  await store.appendAudit({
    actor: { type: 'user', id: input.actor.login },
    action: 'memory_entry_removed',
    target: { repository: input.repository, subject: entry.id },
    outcome: 'success',
    reason: 'removed',
  });
  return next;
}

/**
 * CLASS-014: propose noise masks from history. A region that varied by itself (self-variance) in at least
 * `minSeen` of the last `window` reviews of a route and viewport becomes a proposal, which applies to
 * nothing until a maintainer accepts it. Nothing is ever learned automatically.
 */
export async function proposeNoiseCandidates(
  store: MemoryStore,
  input: { repository: string; recent: { reviewId: string; findings: Finding[] }[]; window?: number; minSeen?: number; nowMs: number; idFor: (fingerprint: string) => string },
): Promise<NoiseCandidate[]> {
  const window = input.window ?? 6;
  const minSeen = input.minSeen ?? 5;
  const recent = input.recent.slice(0, window);
  const seen = new Map<string, { finding: Finding; reviews: Set<string> }>();
  for (const r of recent) {
    for (const f of r.findings) {
      if (f.environmentalCause !== 'self_variance' || f.observation.deterministicFailure) continue;
      const fp = await observationFingerprint(f.observation);
      const s = seen.get(fp) ?? { finding: f, reviews: new Set<string>() };
      s.reviews.add(r.reviewId);
      seen.set(fp, s);
    }
  }
  const existing = new Map((await store.listNoiseCandidates(input.repository)).map((c) => [c.fingerprint, c]));
  const out: NoiseCandidate[] = [];
  for (const [fp, s] of seen) {
    if (s.reviews.size < minSeen) continue;
    const prior = existing.get(fp);
    // A dismissed or accepted proposal is not proposed again.
    if (prior && prior.state !== 'proposed') continue;
    const candidate: NoiseCandidate = {
      id: prior?.id ?? input.idFor(fp),
      repository: input.repository,
      route: s.finding.route,
      viewport: s.finding.viewport,
      fingerprint: fp,
      description: 'region varying by itself: ' + s.finding.observation.kind + ' on ' + s.finding.route + ' (' + s.finding.viewport + ')',
      seenIn: s.reviews.size,
      outOf: recent.length,
      reviewIds: [...s.reviews],
      proposedAt: prior?.proposedAt ?? new Date(input.nowMs).toISOString(),
      state: 'proposed',
    };
    await store.putNoiseCandidate(candidate);
    if (!prior)
      await store.appendAudit({
        actor: { type: 'system', id: 'memory' },
        action: 'noise_candidate_proposed',
        target: { repository: input.repository, subject: candidate.id + ' ' + candidate.description },
        outcome: 'success',
        reason: 'seen_in:' + s.reviews.size + '/' + recent.length,
      });
    out.push(candidate);
  }
  return out;
}

/** CLASS-014: a maintainer accepts a proposed mask; only then does it apply. */
export async function acceptNoiseCandidate(store: MemoryStore, input: { repository: string; candidateId: string; actor: MemoryActor; days?: number; nowMs: number; id: string }) {
  if (!input.actor.maintainer) return refuse(store, input.repository, input.actor, input.candidateId, 'not_maintainer', 'not_authorized');
  const candidate = (await store.listNoiseCandidates(input.repository)).find((c) => c.id === input.candidateId);
  if (!candidate || candidate.state !== 'proposed') throw new MemoryError('not_found', 'No proposed noise mask ' + input.candidateId + '.');
  const entry = {
    id: input.id,
    repository: input.repository,
    kind: 'noise_mask' as const,
    route: candidate.route,
    viewport: candidate.viewport,
    fingerprint: candidate.fingerprint,
    description: candidate.description,
    createdBy: input.actor.login,
    createdAt: new Date(input.nowMs).toISOString(),
    renewedBy: null,
    renewedAt: null,
    expiresAt: new Date(input.nowMs + days(input.days) * DAY_MS).toISOString(),
    removedBy: null,
    removedAt: null,
    fromCandidate: candidate.id,
  };
  await store.putMemoryEntry(entry);
  await store.putNoiseCandidate({ ...candidate, state: 'accepted' });
  await store.appendAudit({
    actor: { type: 'user', id: input.actor.login },
    action: 'memory_entry_created',
    target: { repository: input.repository, subject: entry.id + ' noise_mask from ' + candidate.id },
    outcome: 'success',
    reason: 'expires:' + entry.expiresAt,
  });
  return entry;
}

export async function dismissNoiseCandidate(store: MemoryStore, input: { repository: string; candidateId: string; actor: MemoryActor }) {
  if (!input.actor.maintainer) return refuse(store, input.repository, input.actor, input.candidateId, 'not_maintainer', 'not_authorized');
  const candidate = (await store.listNoiseCandidates(input.repository)).find((c) => c.id === input.candidateId);
  if (!candidate) throw new MemoryError('not_found', 'No noise mask proposal ' + input.candidateId + '.');
  await store.putNoiseCandidate({ ...candidate, state: 'dismissed' });
  await store.appendAudit({
    actor: { type: 'user', id: input.actor.login },
    action: 'noise_candidate_dismissed',
    target: { repository: input.repository, subject: candidate.id },
    outcome: 'success',
    reason: 'dismissed',
  });
}
