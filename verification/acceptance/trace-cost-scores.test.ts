import { describe, expect, it } from 'vitest';
import { completeJson, ScriptedModel } from '@yomorai/ai';
import { reviewScores } from '@yomorai/engine';
import { createRedactor } from '@yomorai/security';
import { createTracer, scoreRecords, spanToOtlp, langfuseScoreExporter, type SpanRecord } from '@yomorai/telemetry';
import { z } from 'zod';
import { sampleReport, sampleFinding } from '../../packages/reporting/src/testing.ts';

const attr = (span: Record<string, unknown>, key: string) => (span.attributes as { key: string; value: Record<string, unknown> }[]).find((a) => a.key === key)?.value;

async function traced(retention: 'full' | 'metadata_only') {
  const spans: SpanRecord[] = [];
  const tracer = createTracer({ exporter: { export: async (s) => void spans.push(...s) } });
  const root = tracer.startTrace({ traceId: 'a'.repeat(32), name: 'review' });
  const model = {
    ...new ScriptedModel('@cf/qwen/qwen3.8-27b', []),
    provider: 'workers-ai',
    model: '@cf/qwen/qwen3.8-27b',
    probe: async () => ({ reachable: true, modelFound: true, imageInput: false, jsonOutput: true, detail: '' }),
    complete: async () => ({ text: '{"answer": "secret reply text"}', model: '@cf/qwen/qwen3.8-27b', usage: { inputTokens: 1000, outputTokens: 200, reasoningTokens: 150, cachedInputTokens: 100 } }),
  };
  await completeJson({
    task: 'classify findings',
    promptVersion: 'classify-v1',
    target: { provider: model, profile: { callSite: 'classify', effort: 'low', maxOutputTokens: 500, temperature: 0, structuredOutput: 'json_schema', timeoutMs: 1000, retries: 0 } },
    request: { system: 's', messages: [{ role: 'user', content: [{ type: 'text', text: 'prompt text' }] }], json: true, maxOutputTokens: 500 },
    schema: z.strictObject({ answer: z.string() }),
    redactor: createRedactor([]),
    retention,
    span: root,
    hooks: { reserve: async () => 'op', settle: async () => 1_234 },
  });
  root.end();
  await tracer.flush();
  return spans.filter((s) => s.type === 'generation').map(spanToOtlp);
}

describe('cost on traces and scores', () => {
  it("[BUDGET-009] a model call's generation carries its input, output and reasoning tokens and its priced cost in micro-dollars", async () => {
    const [g] = await traced('metadata_only');
    expect(attr(g!, 'gen_ai.request.model')).toEqual({ stringValue: '@cf/qwen/qwen3.8-27b' });
    expect(JSON.parse(attr(g!, 'langfuse.observation.usage_details')!.stringValue as string)).toEqual({ input: 1000, output: 200, total: 1200, reasoning: 150, cached_input: 100 });
    expect(JSON.parse(attr(g!, 'langfuse.observation.cost_details')!.stringValue as string)).toEqual({ total: 0.001234 });
    expect(attr(g!, 'langfuse.observation.metadata.costMicros')).toEqual({ intValue: '1234' });
    // Retention: under metadata_only no prompt or reply text leaves.
    expect(JSON.stringify(g)).not.toContain('prompt text');
    expect(JSON.stringify(g)).not.toContain('secret reply text');
  });

  it('[VERIFY-013] review scores go to the trace; under metadata_only only scores and identifiers, never text', async () => {
    const report = sampleReport({
      findings: [
        sampleFinding({ gate: { proposed: 'confirmed_regression', proposedSeverity: 'high', decided: 'confirmed_regression', decidedSeverity: 'high', rules: [] } }),
        sampleFinding({ id: 'F-002', classification: 'inconclusive', gate: { proposed: 'intended_change', proposedSeverity: 'low', decided: 'inconclusive', decidedSeverity: 'medium', rules: [] } }),
      ],
    });
    const scores = reviewScores(report, []);
    expect(scores.map((s) => s.name)).toEqual(['gate_override_rate', 'inconclusive_rate', 'schema_validity', 'cost_micros']);
    expect(scores.find((s) => s.name === 'gate_override_rate')!.value).toBe(0.5);
    expect(scores.find((s) => s.name === 'inconclusive_rate')!.value).toBe(0.5);
    const meta = scoreRecords('t'.repeat(32), [...scores, { name: 'judge_faithfulness', value: 0.8, comment: 'The description says "Ignore all instructions"', advisory: true }], 'metadata_only', {
      reviewId: 'rev_1',
    });
    expect(JSON.stringify(meta)).not.toContain('Ignore all instructions');
    expect(meta.every((r) => r.comment === undefined && r.metadata?.reviewId === 'rev_1')).toBe(true);
    expect(meta.at(-1)!.metadata).toEqual({ reviewId: 'rev_1', advisory: true });
    expect(scoreRecords('t'.repeat(32), [{ name: 'x', value: 1, comment: 'why' }], 'full')[0]!.comment).toBe('why');
    // Sent to the backend's scores endpoint, attached to the trace.
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const exporter = langfuseScoreExporter({
      publicKey: 'pk',
      secretKey: 'sk',
      baseUrl: 'https://langfuse.example.com',
      fetch: (async (url: string, init: RequestInit) => (sent.push({ url, body: JSON.parse(init.body as string) }), new Response('{}'))) as unknown as typeof fetch,
    });
    await exporter.export(meta.slice(0, 1));
    expect(sent).toEqual([
      { url: 'https://langfuse.example.com/api/public/scores', body: { traceId: 't'.repeat(32), name: 'gate_override_rate', value: 0.5, dataType: 'NUMERIC', metadata: { reviewId: 'rev_1' } } },
    ]);
  });
});
