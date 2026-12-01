import type { Observation, RepoConfig, RuntimeEvent, Severity } from '@yomorai/schemas';
import { normalizeEvent, normalizeMessage, normalizeUrl } from './normalize.ts';
import { toObservations } from './observation.ts';
import type { AnalysisContext, AnalysisGap, EvidenceRefs, ObservationDraft } from './observation.ts';

/** `AnalysisConfig['runtime']['ignore']`. */
export type RuntimeIgnoreRules = RepoConfig['analysis']['runtime']['ignore'];

/** All events of one environment sharing a normalised key. */
export interface RuntimeEventGroup {
  key: string;
  type: RuntimeEvent['type'];
  /** The first event's message, as recorded. */
  message: string;
  /** Normalised URL path. */
  path: string;
  status: number | null;
  count: number;
  /** Scenario steps the event occurred at, ascending; null is page load. */
  stepIndices: (number | null)[];
  /** First event of the group, unmodified. */
  sample: RuntimeEvent;
}

export interface IgnoredRuntimeEvents {
  message: string;
  rule: string;
  count: number;
}

const COMPARED = new Set<RuntimeEvent['type']>(['page_error', 'unhandled_rejection', 'console_error', 'console_warning', 'http_error', 'request_failed', 'csp_violation']);
const LABEL: Record<RuntimeEvent['type'], string> = {
  page_error: 'uncaught exception',
  unhandled_rejection: 'unhandled promise rejection',
  console_error: 'console error',
  console_warning: 'console warning',
  http_error: 'HTTP error',
  request_failed: 'failed request',
  csp_violation: 'CSP violation',
  request_blocked: 'blocked request',
  navigation_blocked: 'blocked navigation',
};

function severityOf(e: RuntimeEvent): Severity {
  switch (e.type) {
    case 'page_error':
    case 'unhandled_rejection':
      return 'high';
    case 'http_error':
      return (e.status ?? 0) >= 500 ? 'high' : 'medium';
    case 'console_warning':
      return 'low';
    default:
      return 'medium';
  }
}

/**
 * An ignore pattern is a case-insensitive fragment of the event's message or
 * URL in which `*` matches anything; written as `/…/flags` it is a regular
 * expression instead.
 */
export function compileIgnorePattern(pattern: string): (e: RuntimeEvent) => boolean {
  let re: RegExp | null = null;
  const literal = /^\/(.+)\/([a-z]*)$/.exec(pattern);
  if (literal) {
    try {
      re = new RegExp(literal[1] ?? '', literal[2] ?? '');
    } catch {
      re = null;
    }
  }
  re ??= new RegExp(
    pattern
      .split('*')
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*'),
    'i',
  );
  const test = re;
  return (e) => {
    test.lastIndex = 0;
    if (test.test(e.message)) return true;
    test.lastIndex = 0;
    return e.url !== '' && test.test(e.url);
  };
}

function group(events: RuntimeEvent[]): Map<string, RuntimeEventGroup> {
  const out = new Map<string, RuntimeEventGroup>();
  for (const e of events) {
    const key = normalizeEvent(e);
    const g = out.get(key);
    if (g) {
      g.count += 1;
      if (!g.stepIndices.includes(e.stepIndex)) g.stepIndices.push(e.stepIndex);
    } else {
      out.set(key, { key, type: e.type, message: e.message, path: normalizeUrl(e.url), status: e.status ?? null, count: 1, stepIndices: [e.stepIndex], sample: e });
    }
  }
  for (const g of out.values()) g.stepIndices.sort((a, b) => (a ?? -1) - (b ?? -1));
  return out;
}

const ordered = (groups: RuntimeEventGroup[]): RuntimeEventGroup[] => [...groups].sort((a, b) => (a.stepIndices[0] ?? -1) - (b.stepIndices[0] ?? -1) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

export interface CompareRuntimeInput {
  production: RuntimeEvent[] | null;
  preview: RuntimeEvent[] | null;
  ignore: RuntimeIgnoreRules;
  /**
   * Index of the first scenario step production did not execute (SCEN-008).
   * Preview events at or after it have no production counterpart and are
   * reported as preview-only instead of introduced.
   */
  productionStoppedBefore?: number | null;
  context: AnalysisContext;
  evidence: EvidenceRefs;
  idPrefix: string;
}

export interface CompareRuntimeResult {
  observations: Observation[];
  introduced: RuntimeEventGroup[];
  resolved: RuntimeEventGroup[];
  /** Preview events from steps production never ran. */
  previewOnly: RuntimeEventGroup[];
  /** Events left out by a configured rule, counted over both environments (RUNTIME-003). */
  ignored: IgnoredRuntimeEvents[];
  /** Events stopped by a guard; they describe the review's own safety measures, not the application. */
  blocked: { production: RuntimeEvent[]; preview: RuntimeEvent[] };
  gaps: AnalysisGap[];
}

/**
 * RUNTIME-001..003: events present in preview and not in production are
 * introduced, the reverse resolved. Nothing is dropped: every event is
 * compared, listed as ignored by a configured rule, or returned as blocked.
 */
export function compareRuntime(input: CompareRuntimeInput): CompareRuntimeResult {
  const gaps: AnalysisGap[] = [];
  if (!input.production) gaps.push({ kind: 'runtime_events', environment: 'production', reason: 'production runtime events are missing' });
  if (!input.preview) gaps.push({ kind: 'runtime_events', environment: 'preview', reason: 'preview runtime events are missing' });

  const rules = input.ignore.map((r) => ({ rule: r.pattern, matches: compileIgnorePattern(r.pattern) }));
  const ignoredMap = new Map<string, IgnoredRuntimeEvents>();
  const blocked = { production: [] as RuntimeEvent[], preview: [] as RuntimeEvent[] };
  const stop = input.productionStoppedBefore ?? null;
  const late: RuntimeEvent[] = [];

  const sift = (events: RuntimeEvent[] | null, environment: 'production' | 'preview'): RuntimeEvent[] => {
    const kept: RuntimeEvent[] = [];
    for (const e of events ?? []) {
      if (e.blockedBy !== undefined || !COMPARED.has(e.type)) {
        blocked[environment].push(e);
        continue;
      }
      const rule = rules.find((r) => r.matches(e));
      if (rule) {
        const key = `${rule.rule}\u0000${normalizeEvent(e)}`;
        const entry = ignoredMap.get(key);
        if (entry) entry.count += 1;
        else ignoredMap.set(key, { message: e.message, rule: rule.rule, count: 1 });
        continue;
      }
      if (environment === 'preview' && stop !== null && e.stepIndex !== null && e.stepIndex >= stop) {
        late.push(e);
        continue;
      }
      kept.push(e);
    }
    return kept;
  };
  const prodEvents = sift(input.production, 'production');
  const prevEvents = sift(input.preview, 'preview');
  const ignored = [...ignoredMap.values()].sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : a.message < b.message ? -1 : a.message > b.message ? 1 : 0));
  const previewOnly = input.preview ? ordered([...group(late).values()]) : [];
  if (!input.production || !input.preview) {
    return { observations: [], introduced: [], resolved: [], previewOnly: [], ignored, blocked, gaps };
  }

  const before = group(prodEvents);
  const after = group(prevEvents);
  const introduced = ordered([...after.values()].filter((g) => !before.has(g.key)));
  const resolved = ordered([...before.values()].filter((g) => !after.has(g.key)));
  const facts = (g: RuntimeEventGroup): Record<string, unknown> => ({
    type: g.type,
    message: g.message,
    normalizedMessage: normalizeMessage(g.message),
    path: g.path,
    status: g.status,
    method: g.sample.method ?? null,
    count: g.count,
    stepIndices: g.stepIndices,
    stack: g.sample.stack ? g.sample.stack.split('\n').slice(0, 8).join('\n') : null,
    productionEvents: prodEvents.length,
    previewEvents: prevEvents.length,
  });
  const where = (g: RuntimeEventGroup): string => {
    const step = g.stepIndices[0];
    return `${g.path ? ` at ${g.path}` : ''}${g.status !== null ? ` (${g.status})` : ''}${step === null || step === undefined ? '' : `, step ${step}`}`;
  };
  const text = (g: RuntimeEventGroup): string => (g.message.length > 120 ? `${g.message.slice(0, 119)}…` : g.message);

  const drafts: ObservationDraft[] = [];
  for (const g of introduced) {
    drafts.push({
      category: 'runtime',
      kind: `introduced_${g.type}`,
      severityHint: severityOf(g.sample),
      deterministicFailure: g.type !== 'console_warning',
      summary: `New ${LABEL[g.type]} in preview${where(g)}: ${text(g)}`,
      facts: facts(g),
    });
  }
  for (const g of previewOnly) {
    drafts.push({
      category: 'runtime',
      kind: `preview_only_${g.type}`,
      severityHint: g.type === 'console_warning' ? 'low' : 'medium',
      previewOnly: true,
      completeness: 0.5,
      summary: `${LABEL[g.type]} in a preview-only step${where(g)}: ${text(g)} — production did not run this step, so there is no production comparison`,
      facts: { ...facts(g), productionStoppedBefore: stop },
    });
  }
  for (const g of resolved) {
    drafts.push({
      category: 'runtime',
      kind: `resolved_${g.type}`,
      severityHint: 'info',
      summary: `${LABEL[g.type]} in production no longer occurs in preview${where(g)}: ${text(g)}`,
      facts: facts(g),
    });
  }
  return { observations: toObservations(drafts, input.context, input.evidence, input.idPrefix), introduced, resolved, previewOnly, ignored, blocked, gaps };
}
