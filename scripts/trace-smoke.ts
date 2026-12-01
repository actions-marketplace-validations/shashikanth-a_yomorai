/**
 * Sends one small sample trace to the configured trace destination and reports
 * whether it was accepted. Reads LANGFUSE_* or OTEL_EXPORTER_OTLP_* from the
 * environment or from .env in the repository root.
 *
 *   pnpm tsx scripts/trace-smoke.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTracer, exporterFromEnv, newTraceId } from '@yomorai/telemetry';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const env: Record<string, string | undefined> = { ...process.env };
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line);
    if (m && env[m[1]!] === undefined) env[m[1]!] = m[2];
  }
}

const exporter = exporterFromEnv(env);
if (!exporter) {
  console.error('No trace destination configured (set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL).');
  process.exit(2);
}

let failure: unknown = null;
const tracer = createTracer({ exporter, onError: (e) => (failure = e) });
const traceId = newTraceId();
const root = tracer.startTrace({
  traceId,
  name: 'review sample/repo#1 (smoke test)',
  sessionId: 'sample/repo#1',
  tags: ['yomorai', 'smoke-test'],
  environment: 'development',
  input: { repository: 'sample/repo', prNumber: 1, headSha: '0'.repeat(40) },
});
const stage = root.child('stage:classify', { metadata: { attempt: 1 } });
stage.child('gate decision', { type: 'guardrail', input: { proposed: 'confirmed_regression' } }).end({ output: { decided: 'inconclusive', rule: 'incomplete_evidence' } });
stage
  .child('classify findings', { type: 'generation', model: 'sample-model', input: [{ role: 'user', content: 'sample' }] })
  .end({ output: { proposals: 0 }, usage: { input: 10, output: 5, total: 15 } });
stage.end({ output: { findings: 0 } });
root.end({ output: { conclusion: 'success' } });
await tracer.flush();

if (failure) {
  console.error('Trace export failed:', failure instanceof Error ? failure.message : failure);
  process.exit(1);
}
console.log('Trace accepted. Trace id: ' + traceId);
