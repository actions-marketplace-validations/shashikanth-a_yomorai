import { describe, expect, it } from 'vitest';
import { createLogger, createTracer, exporterFromEnv, langfuseExporter, memoryExporter, memorySink, Metrics, newTraceId, stableSpanId, toOtlpPayload } from './index.ts';

const redact = (t: string) => t.split('s3cret-value').join('[REDACTED]');

describe('structured logging', () => {
  it('[LIFE-011] emits review, stage, attempt, outcome and duration, with secrets removed', () => {
    const { sink, events } = memorySink();
    const log = createLogger({ sink, redact, now: () => '2026-11-30T00:00:00.000Z' }).child({ traceId: 't1', reviewId: 'rev-1' });
    log.info('stage_finished', { stage: 'compare', attempt: 2, outcome: 'succeeded', durationMs: 41, detail: { url: '/x?k=s3cret-value' } });
    expect(events).toEqual([
      {
        time: '2026-11-30T00:00:00.000Z',
        level: 'info',
        event: 'stage_finished',
        traceId: 't1',
        reviewId: 'rev-1',
        stage: 'compare',
        attempt: 2,
        outcome: 'succeeded',
        durationMs: 41,
        detail: { url: '/x?k=[REDACTED]' },
      },
    ]);
  });

  it('[LIFE-011] records counters and durations per stage and provider', () => {
    const m = new Metrics();
    m.count('stage_attempts', { stage: 'compare' });
    m.count('stage_attempts', { stage: 'compare' });
    m.duration('stage_ms', 40, { stage: 'compare', provider: 'local' });
    m.duration('stage_ms', 60, { stage: 'compare', provider: 'local' });
    const s = m.snapshot();
    expect(s.counters).toEqual([{ name: 'stage_attempts', value: 2, labels: { stage: 'compare' } }]);
    expect(s.durations[0]).toMatchObject({ value: 100, count: 2, max: 60 });
  });
});

describe('tracing', () => {
  const setup = () => {
    const exporter = memoryExporter();
    let t = 1000;
    const tracer = createTracer({ exporter, redact, now: () => (t += 10) });
    return { exporter, tracer };
  };

  it('[LIFE-012] builds one trace per review: root agent, stage spans, nested generation', async () => {
    const { exporter, tracer } = setup();
    const traceId = newTraceId();
    const root = tracer.startTrace({ traceId, name: 'review acme/shop#7', sessionId: 'acme/shop#7', tags: ['yomorai'], input: { headSha: 'b'.repeat(40) } });
    const stage = root.child('stage:classify', { metadata: { attempt: 1 } });
    const gen = stage.child('classify findings', { type: 'generation', model: 'reasoning-model', input: [{ role: 'user', content: 'x' }] });
    gen.end({ output: { proposals: [] }, usage: { input: 120, output: 30, total: 150 }, costUsd: 0.0001 });
    stage.end({ output: { findings: 0 } });
    root.end({ output: { conclusion: 'success' } });
    await tracer.flush();

    const byName = Object.fromEntries(exporter.spans.map((s) => [s.name, s]));
    expect(exporter.spans.every((s) => s.traceId === traceId)).toBe(true);
    expect(byName['review acme/shop#7']).toMatchObject({ parentSpanId: null, type: 'agent' });
    expect(byName['stage:classify']!.parentSpanId).toBe(byName['review acme/shop#7']!.spanId);
    expect(byName['classify findings']).toMatchObject({ parentSpanId: byName['stage:classify']!.spanId, type: 'generation', model: 'reasoning-model', usage: { total: 150 } });
    expect(exporter.spans.every((s) => s.trace.sessionId === 'acme/shop#7')).toBe(true);
  });

  it('[LIFE-012, MODEL-004] redacts everything it exports', async () => {
    const { exporter, tracer } = setup();
    const root = tracer.startTrace({ traceId: newTraceId(), name: 'r', input: { cookie: 's3cret-value' } });
    root.child('step', { metadata: { url: '/a?x=s3cret-value' } }).end({ output: 'value s3cret-value', statusMessage: 's3cret-value' });
    root.end();
    await tracer.flush();
    expect(JSON.stringify(exporter.spans)).not.toContain('s3cret-value');
  });

  it('[LIFE-012] marks a failed step as ERROR and rethrows', async () => {
    const { exporter, tracer } = setup();
    const root = tracer.startTrace({ traceId: newTraceId(), name: 'r' });
    await expect(
      root.run('boom', {}, async () => {
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    await tracer.flush();
    expect(exporter.spans[0]).toMatchObject({ name: 'boom', level: 'ERROR', statusMessage: 'nope' });
  });

  it('[LIFE-012] lets separate invocations attach to the same parent', async () => {
    const { exporter, tracer } = setup();
    const traceId = newTraceId();
    const rootId = await stableSpanId(traceId, 'root');
    expect(await stableSpanId(traceId, 'root')).toBe(rootId);
    expect(rootId).toMatch(/^[0-9a-f]{16}$/);
    const handle = tracer.continueTrace({ traceId, parentSpanId: rootId, trace: { name: 'r' } });
    handle.child('stage:compare').end();
    handle.end();
    await tracer.flush();
    expect(exporter.spans).toHaveLength(1);
    expect(exporter.spans[0]!.parentSpanId).toBe(rootId);
  });

  it('[LIFE-012, DEPLOYOPS-001] exports nothing when no destination is configured', async () => {
    expect(exporterFromEnv({})).toBeNull();
    const tracer = createTracer({ exporter: null });
    expect(tracer.enabled).toBe(false);
    tracer.startTrace({ traceId: newTraceId(), name: 'r' }).end();
    await tracer.flush();
  });

  it('[LIFE-012] an export failure does not throw into the review', async () => {
    const errors: unknown[] = [];
    const tracer = createTracer({
      exporter: {
        export: async () => {
          throw new Error('down');
        },
      },
      onError: (e) => errors.push(e),
    });
    tracer.startTrace({ traceId: newTraceId(), name: 'r' }).end();
    await expect(tracer.flush()).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });

  it('[LIFE-012] encodes OTLP JSON with typed observation attributes and sends it with Basic auth', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const tracer = createTracer({ exporter: langfuseExporter({ publicKey: 'pk-x', secretKey: 'sk-y', baseUrl: 'https://lf.example.test/', fetch: fakeFetch }), now: () => 1_700_000_000_000 });
    const root = tracer.startTrace({ traceId: 'a'.repeat(32), name: 'review', environment: 'test' });
    root.child('gen', { type: 'generation', model: 'm1' }).end({ usage: { input: 1, output: 2, total: 3 } });
    root.end();
    await tracer.flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://lf.example.test/api/public/otel/v1/traces');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Basic ' + btoa('pk-x:sk-y'));
    expect(headers['x-langfuse-ingestion-version']).toBe('4');
    const body = JSON.parse(calls[0]!.init.body as string);
    const spans = body.resourceSpans[0].scopeSpans[0].spans as { name: string; traceId: string; startTimeUnixNano: string; attributes: { key: string; value: Record<string, unknown> }[] }[];
    const gen = spans.find((s) => s.name === 'gen')!;
    const attr = (k: string) => gen.attributes.find((a) => a.key === k)?.value;
    expect(gen.traceId).toBe('a'.repeat(32));
    expect(gen.startTimeUnixNano).toBe('1700000000000000000');
    expect(attr('langfuse.observation.type')).toEqual({ stringValue: 'generation' });
    expect(attr('langfuse.observation.model.name')).toEqual({ stringValue: 'm1' });
    expect(attr('langfuse.observation.usage_details')).toEqual({ stringValue: '{"input":1,"output":2,"total":3}' });
    expect(attr('langfuse.environment')).toEqual({ stringValue: 'test' });
    expect(toOtlpPayload([]).resourceSpans).toHaveLength(1);
  });
});
