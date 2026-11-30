import type { ModelCapabilities, ModelContent, ModelProvider, ModelRequest, ModelResponse, SecretStore } from '@yomorai/core';
import { YomoraiError, type ModelRole } from '@yomorai/schemas';

/**
 * Model adapters (MODEL-001, MODEL-002). All three supported providers speak
 * the OpenAI-compatible chat-completions protocol, so one adapter serves them
 * with different endpoints. Plain `fetch`, so it runs in Workers and Node.
 *
 * Nothing here decides which model exists: the model id comes from
 * configuration and `probe` asks the provider.
 */

export interface OpenAiCompatibleOptions {
  provider: string;
  model: string;
  /** Base URL ending before `/chat/completions`, e.g. https://api.deepseek.com */
  baseUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Extra body fields some hosts need. */
  extraBody?: Record<string, unknown>;
}

const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

function toApiContent(content: ModelContent[]): unknown {
  if (content.every((c) => c.type === 'text')) return content.map((c) => (c as { text: string }).text).join('\n\n');
  return content.map((c) =>
    c.type === 'text' ? { type: 'text', text: c.text } : { type: 'image_url', image_url: { url: 'data:' + c.mediaType + ';base64,' + toBase64(c.data) } },
  );
}

// A 1x1 transparent PNG, used only to check that a model accepts image input.
const PROBE_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

export function openAiCompatibleProvider(o: OpenAiCompatibleOptions): ModelProvider {
  const doFetch = o.fetch ?? fetch;
  const base = o.baseUrl.replace(/\/+$/, '');
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + o.apiKey };

  async function call(path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 120_000);
    let res: Response;
    try {
      res = await doFetch(base + path, { ...init, headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      throw new YomoraiError('provider_unavailable', o.provider + ' request failed: ' + (error instanceof Error ? error.name : 'network error'), { retryable: true });
    }
    if (res.ok) return res;
    // The body may echo the request; never put it in the error.
    const text = (await res.text().catch(() => '')).slice(0, 2000);
    if (res.status === 404 || /model[^"]{0,40}(not found|does not exist|not exist|unknown)/i.test(text)) {
      throw new YomoraiError('model_unavailable', 'Model "' + o.model + '" is not available from ' + o.provider + ' (HTTP ' + res.status + ').');
    }
    if (res.status === 401 || res.status === 403) throw new YomoraiError('not_authorized', o.provider + ' rejected the API key (HTTP ' + res.status + ').');
    if (res.status === 429 || res.status >= 500) throw new YomoraiError('provider_unavailable', o.provider + ' is unavailable (HTTP ' + res.status + ').', { retryable: true });
    throw new YomoraiError('provider_unavailable', o.provider + ' refused the request (HTTP ' + res.status + ').');
  }

  async function complete(request: ModelRequest): Promise<ModelResponse> {
    const body = {
      model: o.model,
      messages: [{ role: 'system', content: request.system }, ...request.messages.map((m) => ({ role: m.role, content: toApiContent(m.content) }))],
      max_tokens: request.maxOutputTokens,
      temperature: request.temperature ?? 0,
      ...(request.json ? { response_format: { type: 'json_object' } } : {}),
      ...(o.extraBody ?? {}),
    };
    const res = await call('/chat/completions', { method: 'POST', body: JSON.stringify(body) }, request.signal);
    const data = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: data.choices?.[0]?.message?.content ?? '',
      model: data.model ?? o.model,
      usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
    };
  }

  async function probe(needs: { image?: boolean; json?: boolean } = {}): Promise<ModelCapabilities> {
    const out: ModelCapabilities = { reachable: false, modelFound: false, imageInput: false, jsonOutput: false, detail: '' };
    try {
      const res = await call('/models', { method: 'GET' });
      out.reachable = true;
      const data = (await res.json()) as { data?: { id?: string }[] };
      const ids = (data.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === 'string');
      // Some hosts do not list models; an empty list is not evidence of absence.
      out.modelFound = ids.length === 0 ? true : ids.includes(o.model);
      if (!out.modelFound) {
        out.detail = 'model "' + o.model + '" is not in the provider\'s model list';
        return out;
      }
    } catch (error) {
      if (error instanceof YomoraiError && error.code === 'model_unavailable') {
        // No /models endpoint; fall through to a direct call.
        out.reachable = true;
        out.modelFound = true;
      } else {
        out.detail = error instanceof Error ? error.message : String(error);
        return out;
      }
    }
    try {
      if (needs.json) {
        const r = await complete({ system: 'Reply with JSON only.', messages: [{ role: 'user', content: [{ type: 'text', text: 'Return the JSON object {"ok": true}.' }] }], json: true, maxOutputTokens: 200 });
        out.jsonOutput = /"ok"\s*:\s*true/.test(r.text);
        if (!out.jsonOutput) out.detail = 'the model did not return the requested JSON object';
      }
      if (needs.image) {
        await complete({
          system: 'Answer in one word.',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Is an image attached? Answer yes or no.' }, { type: 'image', mediaType: 'image/png', data: PROBE_PNG }] }],
          json: false,
          maxOutputTokens: 200,
        });
        out.imageInput = true;
      }
    } catch (error) {
      if (error instanceof YomoraiError && error.code === 'model_unavailable') out.modelFound = false;
      out.detail = error instanceof Error ? error.message : String(error);
    }
    return out;
  }

  const provider: ProbingProvider = { provider: o.provider, model: o.model, complete, probe: () => probe(), probeFor: probe };
  return provider;
}

/** A provider that can be probed for specific capabilities. */
export interface ProbingProvider extends ModelProvider {
  probeFor(needs: { image?: boolean; json?: boolean }): Promise<ModelCapabilities>;
}

export const DEFAULT_ENDPOINTS = {
  deepseek: 'https://api.deepseek.com',
} as const;

export interface ProviderEnvironment {
  secrets: SecretStore;
  fetch?: typeof fetch;
  /** Needed for the `workers-ai` provider outside a Worker binding. */
  cloudflareAccountId?: string;
}

/**
 * Build the provider for a configured role (MODEL-001). The role's model id,
 * endpoint and key name all come from configuration.
 */
export async function providerForRole(role: ModelRole, env: ProviderEnvironment): Promise<ModelProvider> {
  const keyName = role.apiKeySecret ?? (role.provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : role.provider === 'workers-ai' ? 'CLOUDFLARE_API_TOKEN' : 'MODEL_API_KEY');
  const apiKey = await env.secrets.get(keyName);
  if (!apiKey) throw new YomoraiError('invalid_config', 'Secret ' + keyName + ' is not set; it is needed for the ' + role.provider + ' model "' + role.model + '".');
  let baseUrl = role.endpoint;
  if (!baseUrl) {
    if (role.provider === 'deepseek') baseUrl = DEFAULT_ENDPOINTS.deepseek;
    else if (role.provider === 'workers-ai') {
      if (!env.cloudflareAccountId) throw new YomoraiError('invalid_config', 'The workers-ai provider needs a Cloudflare account id or an explicit endpoint.');
      baseUrl = 'https://api.cloudflare.com/client/v4/accounts/' + env.cloudflareAccountId + '/ai/v1';
    } else throw new YomoraiError('invalid_config', 'The openai-compatible provider needs an endpoint.');
  }
  return openAiCompatibleProvider({ provider: role.provider, model: role.model, baseUrl, apiKey, fetch: env.fetch });
}

/** What each role must be able to do (MODEL-002). */
export const ROLE_NEEDS = { visual: { image: true, json: true }, reasoning: { json: true } } as const;

export async function probeRole(provider: ModelProvider, role: keyof typeof ROLE_NEEDS): Promise<ModelCapabilities & { ok: boolean }> {
  const withNeeds = provider as Partial<ProbingProvider> & ModelProvider;
  const caps = withNeeds.probeFor ? await withNeeds.probeFor(ROLE_NEEDS[role]) : await provider.probe();
  const needs: { image?: boolean; json?: boolean } = ROLE_NEEDS[role];
  const ok = caps.reachable && caps.modelFound && (!needs.image || caps.imageInput) && (!needs.json || caps.jsonOutput);
  return { ...caps, ok };
}
