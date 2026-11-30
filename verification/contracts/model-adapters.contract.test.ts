import { describe, expect, it } from 'vitest';
import { openAiCompatibleProvider, probeRole, providerForRole } from '@yomorai/ai';
import { RepoConfig } from '@yomorai/schemas';
import { sampleConfig } from '../../packages/schemas/src/testing.ts';

/**
 * Contract tests against the documented OpenAI-compatible chat-completions
 * shape that DeepSeek and Workers AI both expose (docs/research/providers.md).
 * Responses are recorded shapes served by a fake fetch; no network is used.
 */

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

function fakeApi(handlers: { models?: string[] | null; completion?: (body: Record<string, unknown>) => { status?: number; text?: string; body?: unknown } }) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null;
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body });
    if (url.endsWith('/models')) {
      if (handlers.models === null) return new Response('not found', { status: 404 });
      return Response.json({ object: 'list', data: (handlers.models ?? []).map((id) => ({ id, object: 'model' })) });
    }
    const r = handlers.completion?.(body!) ?? {};
    if (r.status && r.status >= 400) return new Response(r.text ?? '{"error":{"message":"failed"}}', { status: r.status });
    return Response.json(r.body ?? { model: body!.model, choices: [{ message: { role: 'assistant', content: r.text ?? '{"ok": true}' } }], usage: { prompt_tokens: 21, completion_tokens: 7 } });
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

const provider = (api: ReturnType<typeof fakeApi>, model = 'deepseek-flash') =>
  openAiCompatibleProvider({ provider: 'deepseek', model, baseUrl: 'https://api.deepseek.com/', apiKey: 'key-123', fetch: api.fetch });

describe('OpenAI-compatible adapter', () => {
  it('[MODEL-001] sends the configured model, JSON mode and bearer key, and returns text with token usage', async () => {
    const api = fakeApi({});
    const r = await provider(api).complete({ system: 'sys', messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }], json: true, maxOutputTokens: 300 });
    expect(r).toEqual({ text: '{"ok": true}', model: 'deepseek-flash', usage: { inputTokens: 21, outputTokens: 7 } });
    const call = api.calls[0]!;
    expect(call.url).toBe('https://api.deepseek.com/chat/completions');
    expect(call.headers.authorization).toBe('Bearer key-123');
    expect(call.body).toMatchObject({ model: 'deepseek-flash', max_tokens: 300, temperature: 0, response_format: { type: 'json_object' } });
    expect(call.body!.messages).toEqual([{ role: 'system', content: 'sys' }, { role: 'user', content: 'hello' }]);
  });

  it('[MODEL-001] sends images as data-URI image_url parts', async () => {
    const api = fakeApi({});
    await provider(api).complete({
      system: 's',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) }] }],
      json: false,
      maxOutputTokens: 50,
    });
    const content = (api.calls[0]!.body!.messages as { content: unknown }[])[1]!.content as { type: string; image_url?: { url: string } }[];
    expect(content[0]).toEqual({ type: 'text', text: 'look' });
    expect(content[1]!.image_url!.url).toBe('data:image/png;base64,AQID');
    expect(api.calls[0]!.body).not.toHaveProperty('response_format');
  });

  it('[MODEL-001] changing the configured model id changes the model used, without code changes', async () => {
    const cfg = RepoConfig.parse(sampleConfig({ models: { reasoning: { provider: 'deepseek', model: 'deepseek-v4-pro' } } }));
    const api = fakeApi({});
    const p = await providerForRole(cfg.models.reasoning!, { secrets: { get: async (n) => (n === 'DEEPSEEK_API_KEY' ? 'k' : null) }, fetch: api.fetch });
    await p.complete({ system: 's', messages: [], json: true, maxOutputTokens: 10 });
    expect(api.calls[0]!.body!.model).toBe('deepseek-v4-pro');
    expect(p.model).toBe('deepseek-v4-pro');

    const visual = RepoConfig.parse(sampleConfig({ models: { visual: { provider: 'workers-ai', model: '@cf/google/gemma-4-26b-a4b-it' } } })).models.visual!;
    const w = await providerForRole(visual, { secrets: { get: async () => 'cf-token' }, fetch: api.fetch, cloudflareAccountId: 'acct1' });
    await w.complete({ system: 's', messages: [], json: false, maxOutputTokens: 10 });
    expect(api.calls[1]!.url).toBe('https://api.cloudflare.com/client/v4/accounts/acct1/ai/v1/chat/completions');
  });

  it('[MODEL-001] refuses to build a provider without its key or endpoint, naming the secret but never a value', async () => {
    const role = RepoConfig.parse(sampleConfig({ models: { reasoning: { provider: 'deepseek', model: 'm', apiKeySecret: 'MY_KEY' } } })).models.reasoning!;
    await expect(providerForRole(role, { secrets: { get: async () => null } })).rejects.toThrow('MY_KEY');
    const custom = RepoConfig.parse(sampleConfig({ models: { reasoning: { provider: 'openai-compatible', model: 'm' } } })).models.reasoning!;
    await expect(providerForRole(custom, { secrets: { get: async () => 'k' } })).rejects.toMatchObject({ code: 'invalid_config' });
  });

  it('[MODEL-002] a model the provider no longer has fails as model_unavailable; nothing is substituted', async () => {
    const api = fakeApi({ completion: () => ({ status: 404, text: '{"error":{"message":"Model Not Exist"}}' }) });
    await expect(provider(api, 'retired-model').complete({ system: 's', messages: [], json: true, maxOutputTokens: 10 })).rejects.toMatchObject({ code: 'model_unavailable', retryable: false });
    expect(api.calls).toHaveLength(1);
    const badRequest = fakeApi({ completion: () => ({ status: 400, text: '{"error":{"message":"The model `x` does not exist"}}' }) });
    await expect(provider(badRequest, 'x').complete({ system: 's', messages: [], json: true, maxOutputTokens: 10 })).rejects.toMatchObject({ code: 'model_unavailable' });
  });

  it('[MODEL-002] probe reports a model missing from the provider list', async () => {
    const api = fakeApi({ models: ['deepseek-flash', 'deepseek-v4-pro'] });
    const caps = await probeRole(provider(api, 'deepseek-chat'), 'reasoning');
    expect(caps).toMatchObject({ ok: false, reachable: true, modelFound: false });
    expect(caps.detail).toContain('deepseek-chat');
  });

  it('[MODEL-002] probe verifies JSON output for reasoning and image input for visual', async () => {
    const api = fakeApi({ models: ['m'] });
    expect(await probeRole(provider(api, 'm'), 'reasoning')).toMatchObject({ ok: true, jsonOutput: true });
    const visual = await probeRole(provider(api, 'm'), 'visual');
    expect(visual).toMatchObject({ ok: true, imageInput: true, jsonOutput: true });
    const sentImage = api.calls.some((c) => JSON.stringify(c.body ?? {}).includes('data:image/png;base64,'));
    expect(sentImage).toBe(true);

    const noImages = fakeApi({ models: ['m'], completion: (b) => (JSON.stringify(b).includes('image_url') ? { status: 400, text: '{"error":{"message":"image input is not supported"}}' } : {}) });
    expect(await probeRole(provider(noImages, 'm'), 'visual')).toMatchObject({ ok: false, imageInput: false });
    const proseOnly = fakeApi({ models: ['m'], completion: () => ({ text: 'Sure! Here you go.' }) });
    expect(await probeRole(provider(proseOnly, 'm'), 'reasoning')).toMatchObject({ ok: false, jsonOutput: false });
  });

  it('[LIFE-005] rate limits and server errors are retryable; rejected keys are not', async () => {
    for (const status of [429, 500, 503]) {
      const api = fakeApi({ completion: () => ({ status }) });
      await expect(provider(api).complete({ system: 's', messages: [], json: true, maxOutputTokens: 10 })).rejects.toMatchObject({ code: 'provider_unavailable', retryable: true });
    }
    const denied = fakeApi({ completion: () => ({ status: 401 }) });
    await expect(provider(denied).complete({ system: 's', messages: [], json: true, maxOutputTokens: 10 })).rejects.toMatchObject({ code: 'not_authorized', retryable: false });
  });

  it('[MODEL-004] an error never echoes the request or the key', async () => {
    const api = fakeApi({ completion: (b) => ({ status: 400, text: JSON.stringify({ error: { message: 'bad request', echoed: b } }) }) });
    const err = await provider(api).complete({ system: 'SECRET-SYSTEM', messages: [], json: true, maxOutputTokens: 10 }).catch((e: Error) => e);
    expect((err as Error).message).not.toContain('SECRET-SYSTEM');
    expect((err as Error).message).not.toContain('key-123');
  });

  it('[MODEL-003] an empty completion is returned as empty text for the caller to reject', async () => {
    const api = fakeApi({ completion: (b) => ({ body: { model: b.model, choices: [{ message: { content: null } }], usage: { prompt_tokens: 5, completion_tokens: 0 } } }) });
    expect((await provider(api).complete({ system: 's', messages: [], json: true, maxOutputTokens: 10 })).text).toBe('');
  });
});
