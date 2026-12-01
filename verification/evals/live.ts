/**
 * The live model of an evaluation run, pluggable (VERIFY-011). Workers AI is used when
 * CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are set; another OpenAI-compatible provider when
 * YOMORAI_EVAL_BASE_URL, YOMORAI_EVAL_API_KEY and YOMORAI_EVAL_MODEL are. Without credentials the live
 * part is skipped, and reported as skipped, never as passed.
 */
import { openAiCompatibleProvider } from '@yomorai/ai';
import type { ModelProvider } from '@yomorai/core';

export type Live = { provider: ModelProvider; label: string } | { skipped: string };

export function liveProviderFromEnv(env: Record<string, string | undefined>, model?: string): Live {
  if (env.YOMORAI_EVAL_BASE_URL && env.YOMORAI_EVAL_API_KEY && env.YOMORAI_EVAL_MODEL) {
    const m = model ?? env.YOMORAI_EVAL_MODEL;
    return { provider: openAiCompatibleProvider({ provider: 'openai-compatible', model: m, baseUrl: env.YOMORAI_EVAL_BASE_URL, apiKey: env.YOMORAI_EVAL_API_KEY }), label: 'openai-compatible ' + m };
  }
  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
    const m = model ?? env.YOMORAI_EVAL_MODEL ?? '@cf/qwen/qwen3.8-27b';
    return {
      provider: openAiCompatibleProvider({
        provider: 'workers-ai',
        model: m,
        baseUrl: 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/ai/v1',
        apiKey: env.CLOUDFLARE_API_TOKEN,
      }),
      label: 'workers-ai ' + m,
    };
  }
  return { skipped: 'skipped: no model credentials (set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for Workers AI, or YOMORAI_EVAL_BASE_URL, YOMORAI_EVAL_API_KEY and YOMORAI_EVAL_MODEL)' };
}
