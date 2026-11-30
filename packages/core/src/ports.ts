import type { AuditInput } from '@yomorai/schemas';

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const iso = (ms: number): string => new Date(ms).toISOString();

/** A clock tests can move. */
export class ManualClock implements Clock {
  constructor(private t = Date.UTC(2026, 10, 30, 10, 0, 0)) {}
  now(): number {
    return this.t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
  set(ms: number): void {
    this.t = ms;
  }
}

export interface IdGenerator {
  next(prefix: string): string;
}

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** Time-ordered, collision-resistant ids such as rev_01jf3k… */
export const randomIds: IdGenerator = {
  next(prefix) {
    let t = Date.now();
    let time = '';
    for (let i = 0; i < 9; i++) {
      time = ALPHABET[t % 32]! + time;
      t = Math.floor(t / 32);
    }
    const rand = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => ALPHABET[b % 32]).join('');
    return prefix + '_' + time + rand;
  },
};

/** Deterministic ids for tests: rev_1, rev_2, … */
export class SequentialIds implements IdGenerator {
  private readonly counters = new Map<string, number>();
  next(prefix: string): string {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return prefix + '_' + n;
  }
}

export type AuditSink = (record: AuditInput) => void;

export const newTraceId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
