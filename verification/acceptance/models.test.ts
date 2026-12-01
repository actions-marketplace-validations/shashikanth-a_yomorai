/**
 * Model configuration, availability, output validation and retention
 * (MODEL-001, MODEL-002, MODEL-003, MODEL-005), through the command-line
 * review path (`yomorai review`): configuration builds the providers, the
 * engine runs a real review in local Chromium, and the model host is an
 * OpenAI-compatible endpoint answered in-process over the CLI's `fetch`.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateConfig, type BrowserProvider } from '@yomorai/core';
import { localChromiumProvider } from '../../packages/adapters-node/src/browser.ts';
import type { LocalEngine } from '../../packages/adapters-node/src/local.ts';
import { runLocalReview, type LocalReviewResult } from '../../apps/cli/src/local.ts';

const MODEL_HOST = 'https://models.example.test';
const KEY = 'sk-test-model-key-0123456789';

/** Two renderings of one page that differ visibly: colour and padding of the call to action. */
const page = (variant: 'production' | 'preview') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title><style>body{margin:0;font:16px sans-serif} main{padding:40px} .cta{border:0;color:#fff;font-size:18px;${variant === 'production' ? 'background:#1f4fbf;padding:12px 24px' : 'background:#b3261e;padding:20px 48px'}}</style></head><body><main><h1>Spring sale</h1><p>Everything ships free this week.</p><button class="cta">Shop now</button></main></body></html>`;

let servers: { production: Server; preview: Server };
let urls: { production: string; preview: string };
let browser: BrowserProvider;

function serve(html: string): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if ((req.url ?? '/').split('?')[0] === '/') res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    else res.writeHead(404).end();
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

beforeAll(async () => {
  const [p, v] = await Promise.all([serve(page('production')), serve(page('preview'))]);
  servers = { production: p.server, preview: v.server };
  urls = { production: p.url, preview: v.url };
  browser = localChromiumProvider();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await Promise.all(Object.values(servers ?? {}).map((s) => new Promise((r) => s.close(r))));
});

/* ------------------------------------------------------------ model host */

interface Call {
  path: string;
  model: string;
  task: 'intent' | 'visual' | 'classify' | 'other';
  authorization: string;
}

type Answer = (call: Call, body: { messages: { role: string; content: unknown }[] }) => Response;

const intent = (JSON.parse(readFileSync(fileURLToPath(new URL('../../fixtures/variants/visual-regression/model.json', import.meta.url)), 'utf8')) as { intent: unknown }).intent;
const ok = (model: string, content: string) => Response.json({ model, choices: [{ message: { content } }], usage: { prompt_tokens: 1200, completion_tokens: 80 } });
const textOf = (body: { messages: { content: unknown }[] }) =>
  body.messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : (m.content as { type: string; text?: string }[]).map((c) => c.text ?? ''))).join('\n');
const observationsIn = (text: string) => {
  const m = /<untrusted-data kind="observed_differences" boundary="[0-9a-f]+">\n([\s\S]*?)\n<\/untrusted-data/.exec(text);
  return (m ? JSON.parse(m[1]!) : []) as { id: string; previewEvidence: string[] }[];
};

/** Answers intent with the fixture's stated intent and classifies every difference as `answer`. */
const honest =
  (answer: string): Answer =>
  (call, body) => {
    if (call.task === 'intent') return ok(call.model, JSON.stringify(intent));
    if (call.task === 'classify') {
      const proposals = observationsIn(textOf(body)).map((o) => ({
        observationId: o.id,
        classification: answer,
        severity: 'medium',
        confidence: 0.9,
        intentRef: null,
        explanation: 'The call to action changed colour and size.',
        recommendedAction: '',
        evidenceRefs: o.previewEvidence.slice(0, 1),
      }));
      return ok(call.model, JSON.stringify({ proposals }));
    }
    return ok(call.model, '{}');
  };

function modelHost(answer: Answer) {
  const calls: Call[] = [];
  const doFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== MODEL_HOST) return fetch(input, init);
    const body = init?.body ? (JSON.parse(String(init.body)) as { model: string; messages: { role: string; content: unknown }[] }) : { model: '', messages: [] };
    const system = String(body.messages.find((m) => m.role === 'system')?.content ?? '');
    const images = body.messages.some((m) => Array.isArray(m.content) && (m.content as { type: string }[]).some((c) => c.type === 'image_url'));
    const task = /state what this pull request intends/.test(system) ? 'intent' : images ? 'visual' : /propose how it relates to the stated intent/.test(system) ? 'classify' : 'other';
    const call: Call = { path: url.pathname, model: body.model, task, authorization: new Headers(init?.headers).get('authorization') ?? '' };
    calls.push(call);
    return answer(call, body);
  }) as typeof fetch;
  return { calls, fetch: doFetch };
}

/* ---------------------------------------------------------------- review */

interface Run {
  result: LocalReviewResult;
  modelIo: { task: string; model: string; outcome: string; attempts: number; usage: { inputTokens: number; outputTokens: number }; prompt?: unknown; response?: unknown }[];
  usage: { meter: string; subject: string; quantity: number }[];
  calls: Call[];
}

async function review(models: Record<string, unknown>, answer: Answer): Promise<Run> {
  const host = modelHost(answer);
  const loaded = await validateConfig({
    version: 1,
    environments: {
      production: { origins: [urls.production], discovery: [{ type: 'static', url: urls.production }] },
      preview: { origins: [urls.preview], discovery: [{ type: 'static', url: urls.preview }] },
    },
    routes: { include: [{ path: '/', critical: true }] },
    defaultViewports: ['desktop-1440'],
    models,
    budgets: {
      prices: {
        date: '2026-11-01',
        browserHourUsd: 0,
        perfRunnerHourUsd: 0,
        storageGbMonthUsd: 0,
        models: Object.fromEntries(['reasoner-a', 'reasoner-b', 'vision-gone'].map((m) => [m, { inputPerMTok: 2, outputPerMTok: 8 }])),
      },
    },
  });
  let modelIo: Run['modelIo'] = [];
  let usage: Run['usage'] = [];
  const io = { stdout: { write: () => true }, stderr: { write: () => true }, env: { MODEL_KEY_VAR: KEY }, cwd: process.cwd(), fetch: host.fetch };
  const result = await runLocalReview({
    io,
    productionUrl: urls.production,
    previewUrl: urls.preview,
    loaded,
    repository: 'acme/shop',
    browser,
    performance: null,
    withEngine: async (engine: LocalEngine, reviewId: string) => {
      const items = await engine.store.listEvidence(reviewId, { kind: 'model_io' });
      modelIo = await Promise.all(items.map(async (i) => JSON.parse(new TextDecoder().decode((await engine.deps.blobs.get(i.sha256))!)) as Run['modelIo'][number]));
      const month = new Date(engine.deps.clock.now()).toISOString().slice(0, 7);
      const summary = await engine.store.usageSummary('acme/shop', month);
      usage = summary.byMeter.map((m) => ({ meter: m.meter, subject: m.subject, quantity: m.quantity }));
    },
  });
  return { result, modelIo, usage, calls: host.calls };
}

const role = (model: string) => ({ provider: 'openai-compatible', model, endpoint: MODEL_HOST + '/v1', apiKeySecret: 'MODEL_KEY_VAR' });

/* ----------------------------------------------------------------- tests */

describe('models', () => {
  it('[MODEL-001] changing the configured reasoning model id changes the model every later review calls and records, with no code change', async () => {
    const a = await review({ reasoning: role('reasoner-a') }, honest('unintended_change'));
    const b = await review({ reasoning: role('reasoner-b') }, honest('unintended_change'));
    for (const [run, id] of [
      [a, 'reasoner-a'],
      [b, 'reasoner-b'],
    ] as const) {
      expect(run.result.status).toBe('succeeded');
      expect(run.calls.length).toBeGreaterThan(0);
      // The configured endpoint, model and key: nothing hard-coded.
      expect(new Set(run.calls.map((c) => c.model))).toEqual(new Set([id]));
      for (const c of run.calls) expect(c.authorization).toBe('Bearer ' + KEY);
      expect(run.result.report!.intent!.inferredBy.model).toBe(id);
      expect(run.modelIo.length).toBeGreaterThan(0);
      for (const r of run.modelIo) expect(r.model).toBe(id);
      expect(run.result.findings.length).toBeGreaterThan(0);
      const assessed = run.result.findings.filter((f) => f.assessment !== null);
      expect(assessed.length).toBeGreaterThan(0);
      for (const f of assessed) expect(f.assessment!.model).toBe(id);
    }
  }, 120_000);

  it('[MODEL-002, VISUAL-008] a visual model the provider no longer has fails as model_unavailable, nothing is substituted, and the deterministic visual results are still reported', async () => {
    const run = await review({ visual: role('vision-gone'), reasoning: role('reasoner-a') }, (call, body) =>
      call.task === 'visual' ? Response.json({ error: { message: 'model not found: vision-gone' } }, { status: 404 }) : honest('unintended_change')(call, body),
    );
    expect(run.result.status).toBe('succeeded');
    const visualCalls = run.calls.filter((c) => c.task === 'visual');
    expect(visualCalls.length).toBeGreaterThan(0);
    expect(new Set(visualCalls.map((c) => c.model))).toEqual(new Set(['vision-gone']));
    // The report says why. VISUAL-008: descriptions only enrich the findings, so their absence is a note and
    // does not change the verdict (the partial flag included).
    expect(run.result.review!.stages.find((s) => s.stage === 'describe_visual')?.status).toBe('succeeded');
    expect((run.result.report!.notes ?? []).join(' ')).toContain('visual differences were not described by a model: model_unavailable');
    expect(run.result.report!.partialReasons.join(' ')).not.toContain('not described');
    const visual = run.result.findings.filter((f) => f.category === 'visual');
    expect(visual.length).toBeGreaterThan(0);
    for (const f of visual) {
      expect(f.assessment?.visualDescription ?? null).toBeNull();
      expect(f.previewEvidence.length).toBeGreaterThan(0);
    }
  }, 120_000);

  it('[MODEL-003] malformed JSON twice with one retry allowed is recorded as invalid_model_output and the findings become inconclusive; nothing is fabricated', async () => {
    const valid = await review({ reasoning: role('reasoner-a'), maxRetries: 1 }, honest('unintended_change'));
    const broken = await review({ reasoning: role('reasoner-a'), maxRetries: 1 }, (call, body) =>
      call.task === 'classify' ? ok(call.model, '{"proposals": [ {"observationId": "O-1", "classification": ') : honest('unintended_change')(call, body),
    );
    // With a usable answer the gate accepts the proposal, so the difference is assessed.
    expect(valid.result.findings.length).toBeGreaterThan(0);
    expect(valid.result.findings.some((f) => f.classification === 'unintended_change')).toBe(true);

    // The same review with malformed output: one call and one retry per batch, then no more.
    const classifyCalls = broken.calls.filter((c) => c.task === 'classify');
    const batches = Math.ceil(broken.result.findings.length / 12);
    expect(classifyCalls).toHaveLength(2 * batches);
    const record = broken.modelIo.find((r) => r.task === 'classify findings');
    expect(record).toMatchObject({ outcome: 'invalid_model_output', attempts: 2, model: 'reasoner-a' });
    expect(broken.result.findings.length).toBe(valid.result.findings.length);
    for (const f of broken.result.findings) {
      expect(f.classification).toBe('inconclusive');
      expect(f.gate.proposed).toBeNull();
    }
    expect(broken.result.report!.partial).toBe(true);
  }, 180_000);

  it('[MODEL-005] under metadata_only no prompt or response text is stored, but model id, token counts, cost and schema result are', async () => {
    const meta = await review({ reasoning: role('reasoner-a'), retention: 'metadata_only' }, honest('unintended_change'));
    expect(meta.modelIo.length).toBeGreaterThan(0);
    for (const r of meta.modelIo) {
      expect(r).not.toHaveProperty('prompt');
      expect(r).not.toHaveProperty('response');
      expect(r.model).toBe('reasoner-a');
      expect(r.outcome).toBe('valid');
      // 1200 input and 80 output tokens per attempt (an intent reply whose quotes this pull request does not
      // contain gets one repair attempt, INTENT-008).
      expect(r.usage).toEqual({ inputTokens: 1200 * r.attempts, outputTokens: 80 * r.attempts });
    }
    const stored = JSON.stringify(meta.modelIo);
    expect(stored).not.toContain('Spring sale');
    expect(stored).not.toContain('propose how it relates');
    // Cost of the model calls at the configured prices: 1200 input and 80 output tokens per call.
    const perCall = (1200 * 2 + 80 * 8) / 1e6;
    expect(meta.result.report!.costUsd).toBeGreaterThanOrEqual(perCall * meta.calls.length - 1e-9);

    const full = await review({ reasoning: role('reasoner-a'), retention: 'full' }, honest('unintended_change'));
    expect(full.modelIo.some((r) => r.prompt !== undefined && r.response !== undefined)).toBe(true);

    const none = await review({ reasoning: role('reasoner-a'), retention: 'none' }, honest('unintended_change'));
    expect(none.calls.length).toBeGreaterThan(0);
    expect(none.modelIo).toEqual([]);
    // Token usage is recorded whatever the policy.
    for (const run of [meta, full, none]) {
      const tokens = run.usage.filter((u) => u.meter === 'model_input_tokens');
      expect(tokens.reduce((s, u) => s + u.quantity, 0)).toBeGreaterThan(0);
    }
  }, 240_000);
});
