import type { SyncKv } from './kv.ts';

/**
 * Remote browsers of one repository (BROWSER-012), held by the repository's own agent: no global
 * singleton, one coordinator per repository. Every change is written to the agent's storage in the same
 * synchronous turn, so concurrent reviews of the repository are served one call at a time.
 *
 *   slots     at most `limit` browsers open for the repository at once. A holder that finds none free
 *             gets a place in line and asks again; places are served strictly in order, so waiting
 *             reviews proceed in the order they asked. A lease that is not renewed expires, so a step
 *             that died does not hold its slot for ever.
 *   sessions  warm Browser Run sessions that are free for reuse. A session is taken for exclusive use and
 *             given back when its holder is done; one that failed is dropped and never offered again.
 *             A session idle for longer than its keep-alive has been closed by the service and is
 *             forgotten.
 *
 * Storage layout (JSON): `slot:<holder>` lease, `wait:<seq>` place in line, `session:<id>` free session.
 */

export interface SlotOptions {
  /** Browsers the repository may hold at once; never above the account's documented concurrency. */
  limit: number;
  /** A lease not renewed for this long is given up (longer than the longest step, 30 minutes). */
  leaseMs: number;
  /** Keep-alive of a warm session: idle longer than this, the service has closed it. */
  keepAliveMs: number;
}

export type SlotAnswer = { granted: true } | { granted: false; position: number };

interface Lease { holder: string; at: number }
interface Place { holder: string; at: number; seq: number }

const SLOT = 'slot:';
const WAIT = 'wait:';
const SESSION = 'session:';
const SEQ = 'wait-seq';

export class BrowserSlots {
  constructor(private readonly kv: SyncKv, private readonly opts: SlotOptions) {
    if (!Number.isInteger(opts.limit) || opts.limit < 1) throw new RangeError('the browser limit must be at least 1');
  }

  private leases(now: number): Lease[] {
    const live: Lease[] = [];
    for (const [key, value] of this.kv.list(SLOT)) {
      const lease = JSON.parse(value) as Lease;
      if (now - lease.at > this.opts.leaseMs) this.kv.delete(key);
      else live.push(lease);
    }
    return live;
  }

  private line(now: number): Place[] {
    const places: Place[] = [];
    for (const [key, value] of this.kv.list(WAIT)) {
      const place = JSON.parse(value) as Place;
      // A holder that stopped asking has gone away; its place is given up after a lease period.
      if (now - place.at > this.opts.leaseMs) this.kv.delete(key);
      else places.push(place);
    }
    return places.sort((a, b) => a.seq - b.seq);
  }

  /** Ask for a browser slot; ask again while the answer is `granted: false`. Asking again keeps one's place. */
  acquire(holder: string, now: number): SlotAnswer {
    if (this.kv.get(SLOT + holder)) {
      this.kv.put(SLOT + holder, JSON.stringify({ holder, at: now }));
      return { granted: true };
    }
    const held = this.leases(now).length;
    const line = this.line(now);
    let mine = line.find((p) => p.holder === holder);
    if (!mine) {
      const seq = Number(this.kv.get(SEQ) ?? '0') + 1;
      this.kv.put(SEQ, String(seq));
      mine = { holder, at: now, seq };
      line.push(mine);
    }
    const position = line.findIndex((p) => p.holder === holder);
    // Strict order: only the head of the line may take a free slot.
    if (held < this.opts.limit && position === 0) {
      this.kv.delete(WAIT + String(mine.seq).padStart(12, '0'));
      this.kv.put(SLOT + holder, JSON.stringify({ holder, at: now }));
      return { granted: true };
    }
    this.kv.put(WAIT + String(mine.seq).padStart(12, '0'), JSON.stringify({ ...mine, at: now }));
    return { granted: false, position: position + 1 };
  }

  release(holder: string): void {
    this.kv.delete(SLOT + holder);
    for (const [key, value] of this.kv.list(WAIT)) if ((JSON.parse(value) as Place).holder === holder) this.kv.delete(key);
  }

  inUse(now: number): number {
    return this.leases(now).length;
  }

  /** A free warm session, taken for exclusive use; null when there is none. */
  takeSession(now: number): string | null {
    for (const [key, value] of this.kv.list(SESSION)) {
      this.kv.delete(key);
      const { at } = JSON.parse(value) as { at: number };
      // Leave a margin: a session about to reach its keep-alive may close while being connected.
      if (now - at < this.opts.keepAliveMs * 0.8) return key.slice(SESSION.length);
    }
    return null;
  }

  giveSession(sessionId: string, now: number): void {
    this.kv.put(SESSION + sessionId, JSON.stringify({ at: now }));
  }

  dropSession(sessionId: string): void {
    this.kv.delete(SESSION + sessionId);
  }

  freeSessions(): number {
    return this.kv.list(SESSION).length;
  }
}

/** BROWSER-012: the per-repository browser limit, clamped to the account's documented concurrency. */
export function browserLimitOf(env: { BROWSERS_PER_REPOSITORY?: string; BROWSER_ACCOUNT_LIMIT?: string }): number {
  const account = positive(env.BROWSER_ACCOUNT_LIMIT) ?? 3;
  return Math.min(positive(env.BROWSERS_PER_REPOSITORY) ?? 2, account);
}

export function contextsPerBrowserOf(env: { CONTEXTS_PER_BROWSER?: string }): number {
  return Math.min(positive(env.CONTEXTS_PER_BROWSER) ?? 4, 8);
}

const positive = (v: string | undefined): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : null;
};
