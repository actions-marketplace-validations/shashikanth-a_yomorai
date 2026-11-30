import type { Finding } from '@yomorai/schemas';

/**
 * CLI-005: findings from two hosts of the same engine are compared after
 * removing what legitimately differs between two executions: generated
 * identifiers (findings, observations, evidence, executions, intent items),
 * timestamps and measured durations. Everything the engine decided - category,
 * kind, classification, severity, confidence, route, viewport, the gate
 * record, the explanation - is kept. The result is sorted.
 *
 * `comparable` additionally leaves out findings classified as environmental
 * differences: those record what varied without any change (a clock, a
 * rotating banner), so two live executions need not see the same ones. Use it
 * when the two hosts each captured their own evidence; with identical
 * evidence fixtures compare everything.
 */

const ID_FIELDS = new Set(['id', 'productionEvidence', 'previewEvidence', 'evidenceRefs', 'observationId', 'executionId']);
const GENERATED_ID = /\b(?:ev|obs|fnd|find|ex|rev|int|tc)_[0-9a-z]{6,}\b/g;
const TIMESTAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;
const CLOCK = /\b\d{1,2}:\d{2}:\d{2}\b/g;
const DURATION_FIELD = /(^durationMs$|^elapsedMs$|^startedAt$|^endedAt$|^timestamp$)/;

function strip(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(GENERATED_ID, '<id>').replace(TIMESTAMP, '<time>').replace(CLOCK, '<clock>');
  if (Array.isArray(value)) return value.map(strip);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v === undefined || DURATION_FIELD.test(key)) continue;
    if (ID_FIELDS.has(key)) {
      // Keep how much evidence there is; drop which generated identifiers name it.
      out[key] = Array.isArray(v) ? v.length : '<id>';
      continue;
    }
    out[key] = strip(v);
  }
  return out;
}

export type NormalizedFinding = Record<string, unknown>;

export function normalizeFindings(findings: readonly Finding[], opts: { comparable?: boolean } = {}): NormalizedFinding[] {
  return findings
    .filter((f) => !opts.comparable || f.classification !== 'environmental_difference')
    .map((f) => {
      const n = strip(f) as NormalizedFinding;
      // An intent reference is a generated identifier unless it is the literal "none".
      n.intentRef = f.intentRef === 'none' ? 'none' : '<id>';
      return n;
    })
    .map((n) => ({ n, key: JSON.stringify(n) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((x) => x.n);
}
