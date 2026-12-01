/**
 * Reviews one sample-application variant against the baseline, locally, and
 * prints what was found. With --trace, the review is also exported as a trace
 * to the destination configured in .env (LANGFUSE_* or OTEL_*).
 *
 *   pnpm tsx scripts/review-variant.ts <variant> [--trace]
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTracer, exporterFromEnv } from '@yomorai/telemetry';
import { reviewVariant } from '../verification/e2e/review.ts';

const env: Record<string, string | undefined> = { ...process.env };
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line);
    if (m && env[m[1]!] === undefined) env[m[1]!] = m[2];
  }
}
const exporter = process.argv.includes('--trace') ? exporterFromEnv(env) : null;
const tracer = exporter ? createTracer({ exporter, onError: (e) => console.error('trace export failed:', e instanceof Error ? e.message : e) }) : undefined;

const name = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'intended-visual';
const t0 = Date.now();
const r = await reviewVariant(name, tracer ? { tracer } : {});
const rep = r.outcome.report;
console.log(name, r.outcome.status, r.outcome.reason ?? '', ((Date.now() - t0) / 1000).toFixed(1) + 's');
if (rep) {
  console.log('conclusion', rep.conclusion, 'partial', rep.partial, rep.partialReasons, 'cost', rep.costUsd?.toFixed(5));
  console.log('intent routes', rep.intent?.affectedRoutes.map((x) => x.path + ':' + x.impact).join(' '), '| uncertainty', rep.intent?.uncertainty.level);
  console.log('scenarios', rep.scenarios.map((s) => s.id + '[' + s.status + ']').join(' '));
  const groups = new Map<string, number>();
  for (const f of rep.findings) {
    const k = [f.category, f.observation.kind, f.route, f.classification, f.severity, f.environmentalCause ?? ''].join(' | ');
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  for (const [k, n] of [...groups].sort()) console.log('  ' + n + 'x ' + k);
  console.log(
    'gaps',
    rep.evidenceGaps.length,
    rep.evidenceGaps.slice(0, 5).map((g) => g.kind + '/' + g.environment + '/' + g.reason.slice(0, 60)),
  );
  console.log('expected', JSON.stringify(r.expected.findings));
  console.log('prod mutating', r.production.requests().filter((x) => x.method !== 'GET').length);
}
await r.close();
if (tracer) {
  await tracer.flush();
  console.log('trace exported for review', r.outcome.reviewId);
}
