import type { ReviewReport } from '@yomorai/schemas';

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) out[key] = sortKeys(v);
  }
  return out;
}

/** The report as JSON with keys in a stable (sorted) order, so two renderings of equal reports are byte-identical. */
export function renderJson(report: ReviewReport): string {
  return JSON.stringify(sortKeys(report), null, 2) + '\n';
}
