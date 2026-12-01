/**
 * LIFE-011: structured stage logs and per-stage metrics. Portable: sinks are
 * injected, nothing here knows about a platform.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEvent {
  time: string;
  level: LogLevel;
  event: string;
  traceId?: string;
  reviewId?: string;
  stage?: string;
  attempt?: number;
  outcome?: string;
  durationMs?: number;
  errorCode?: string;
  [key: string]: unknown;
}

export type LogSink = (event: LogEvent) => void;

export interface Logger {
  log(level: LogLevel, event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
  /** A logger that adds these fields to every event. */
  child(fields: Record<string, unknown>): Logger;
}

export interface LoggerOptions {
  sink: LogSink;
  now?: () => string;
  /** Applied to every string field so secret values never reach a sink. */
  redact?: (text: string) => string;
  base?: Record<string, unknown>;
}

export function scrub(value: unknown, redact: (t: string) => string, depth = 0): unknown {
  if (typeof value === 'string') return redact(value);
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (value instanceof Error) return { name: value.name, message: redact(value.message) };
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => scrub(v, redact, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrub(v, redact, depth + 1)]));
}

export function createLogger(opts: LoggerOptions): Logger {
  const now = opts.now ?? (() => new Date().toISOString());
  const redact = opts.redact ?? ((t: string) => t);
  const make = (base: Record<string, unknown>): Logger => {
    const log = (level: LogLevel, event: string, fields: Record<string, unknown> = {}) => {
      opts.sink({ time: now(), level, event, ...(scrub({ ...base, ...fields }, redact) as Record<string, unknown>) });
    };
    return {
      log,
      info: (e, f) => log('info', e, f),
      warn: (e, f) => log('warn', e, f),
      error: (e, f) => log('error', e, f),
      child: (fields) => make({ ...base, ...fields }),
    };
  };
  return make(opts.base ?? {});
}

export const consoleSink: LogSink = (event) => {
  const line = JSON.stringify(event);
  if (event.level === 'error') console.error(line);
  else console.warn(line);
};

export const memorySink = (): { sink: LogSink; events: LogEvent[] } => {
  const events: LogEvent[] = [];
  return { sink: (e) => void events.push(e), events };
};

export const noopLogger: Logger = createLogger({ sink: () => {} });

export interface MetricPoint {
  name: string;
  value: number;
  labels: Record<string, string>;
}

/** Counters and durations, keyed by name and labels. */
export class Metrics {
  private readonly counters = new Map<string, MetricPoint>();
  private readonly durations = new Map<string, { point: MetricPoint; count: number; max: number }>();

  private key(name: string, labels: Record<string, string>) {
    return (
      name +
      '|' +
      Object.keys(labels)
        .sort()
        .map((k) => k + '=' + labels[k])
        .join(',')
    );
  }

  count(name: string, labels: Record<string, string> = {}, by = 1): void {
    const k = this.key(name, labels);
    const p = this.counters.get(k) ?? { name, value: 0, labels };
    p.value += by;
    this.counters.set(k, p);
  }

  duration(name: string, ms: number, labels: Record<string, string> = {}): void {
    const k = this.key(name, labels);
    const d = this.durations.get(k) ?? { point: { name, value: 0, labels }, count: 0, max: 0 };
    d.point.value += ms;
    d.count += 1;
    d.max = Math.max(d.max, ms);
    this.durations.set(k, d);
  }

  snapshot(): { counters: MetricPoint[]; durations: (MetricPoint & { count: number; max: number })[] } {
    return {
      counters: [...this.counters.values()].map((p) => ({ ...p })),
      durations: [...this.durations.values()].map((d) => ({ ...d.point, count: d.count, max: d.max })),
    };
  }
}
