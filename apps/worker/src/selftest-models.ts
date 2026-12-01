import { workersAiProvider, type WorkersAiBindingLike } from '@yomorai/adapters-cloudflare';
import { PLAN_DEFAULTS } from '@yomorai/ai';
import type { ModelRequest, ModelResponse } from '@yomorai/core';
import { DOCUMENTED_MODELS, effortsFor, YomoraiError } from '@yomorai/schemas';

/**
 * Live per-model parameter check (MODEL-015, task 4.8), run from inside the deployment through its
 * Workers AI binding: every documented reasoning effort, first-try `json_schema` validity, image input
 * and whether the output limit is honoured. Behind SELFTEST_TOKEN (POST /healthz/models). Each request is
 * tiny; the whole check costs a fraction of a cent per model.
 */

export interface CallResult {
  ok: boolean;
  ms: number;
  finishReason?: ModelResponse['finishReason'];
  tokens?: ModelResponse['usage'];
  detail: string;
}

export interface ModelCheck {
  model: string;
  efforts: Record<string, CallResult & { validJson: boolean }>;
  imageInput: (CallResult & { answered: boolean }) | { skipped: string };
  maxTokens: CallResult & { limit: number; honoured: boolean };
}

/** A 64 × 64 solid red PNG. */
const RED_PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAeUlEQVR4nO3PQQkAMAzAwIqof2UTMxF7HINABFzm7H7dcEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFj12qxUDxeFqrFAAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

const SCHEMA = { name: 'sum', schema: { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false } };

/** The models of every plan's defaults. */
export const DEFAULT_CHECK_MODELS: string[] = [...new Set(Object.values(PLAN_DEFAULTS).flatMap((d) => [d.visual.model, d.reasoning.model, d.judge.model]))];

/** One call, timed; `failed` holds the check's values when the call itself fails. */
async function timed<T extends object>(call: () => Promise<ModelResponse>, judge: (r: ModelResponse) => T & { detail: string }, failed: T): Promise<CallResult & T> {
  const t0 = Date.now();
  try {
    const r = await call();
    return { ok: true, ms: Date.now() - t0, finishReason: r.finishReason, tokens: r.usage, ...judge(r) };
  } catch (error) {
    return {
      ...failed,
      ok: false,
      ms: Date.now() - t0,
      detail: error instanceof YomoraiError ? error.code + ': ' + error.message : error instanceof Error ? error.name + ': ' + error.message.slice(0, 200) : 'error',
    };
  }
}

export async function checkModel(binding: WorkersAiBindingLike, model: string): Promise<ModelCheck> {
  const provider = workersAiProvider(binding, model);
  const ask = (over: Partial<ModelRequest> & Pick<ModelRequest, 'messages'>): Promise<ModelResponse> =>
    provider.complete({ system: 'You answer briefly.', json: false, maxOutputTokens: 1024, temperature: 0, ...over });
  const efforts: ModelCheck['efforts'] = {};
  for (const effort of effortsFor(model)) {
    efforts[effort] = await timed(
      () =>
        ask({
          messages: [{ role: 'user', content: [{ type: 'text', text: 'What is 17 + 25? Answer as JSON {"answer": <integer>}.' }] }],
          json: true,
          structuredOutput: 'json_schema',
          jsonSchema: SCHEMA,
          effort,
        }),
      (r) => {
        let validJson = false;
        try {
          validJson = (JSON.parse(r.text) as { answer?: unknown }).answer === 42;
        } catch {
          validJson = false;
        }
        return { validJson, detail: r.text.slice(0, 80) };
      },
      { validJson: false as boolean },
    );
  }
  const lowest = effortsFor(model)[0];
  const imageInput: ModelCheck['imageInput'] =
    DOCUMENTED_MODELS[model]?.imageInput === false
      ? { skipped: 'the model documents no image input' }
      : await timed(
          () =>
            ask({
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: 'What colour fills this image? Answer with one word.' },
                    { type: 'image', mediaType: 'image/png', data: RED_PNG },
                  ],
                },
              ],
              ...(lowest ? { effort: lowest } : {}),
            }),
          (r) => ({ answered: /red/i.test(r.text), detail: r.text.slice(0, 80) }),
          { answered: false as boolean },
        );
  const limit = 32;
  const maxTokens = await timed(
    () =>
      ask({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Write the numbers from 1 to 300 separated by spaces.' }] }], maxOutputTokens: limit, ...(lowest ? { effort: lowest } : {}) }),
    (r) => ({
      honoured: r.usage.outputTokens <= limit && r.finishReason === 'length',
      detail: 'output ' + r.usage.outputTokens + ' tokens (reasoning ' + r.usage.reasoningTokens + '), finish ' + r.finishReason,
    }),
    { honoured: false as boolean },
  );
  return { model, efforts, imageInput, maxTokens: { ...maxTokens, limit } };
}
