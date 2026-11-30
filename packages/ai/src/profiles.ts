import {
  DOCUMENTED_MODELS, effortsFor, modelFamily, structuredModesFor, type CallProfileRecord, type CallSite, type ModelRole, type RepoConfig,
} from '@yomorai/schemas';

/**
 * Per-call model profiles (MODEL-014) and the default Workers AI models per plan (MODEL-015).
 *
 * Defaults favour speed: the lowest reasoning effort the model documents, temperature 0, and output
 * limits of about 1.5 × the 95th percentile of measured outputs per call site, rounded up to 64 tokens.
 */

/**
 * Output tokens measured per call site (MODEL-014) on the golden variants' replies, captured by
 * verification/evals/capture-replay.ts on 2026-12-01 (8 variants; 95th percentile of the reported output
 * tokens), and the limits set from them: 1.5 × p95, rounded up to a multiple of 64. The replies measured
 * are the recorded fixture replies; live replies, including any reasoning tokens a model counts in its
 * output, are measured by the bake-off (VERIFY-015) and change these only with its report. A reply cut
 * off by a limit is repaired once with double the limit (MODEL-009). Call sites with no measurement yet
 * keep a conservative limit.
 */
export const MEASURED_OUTPUT_TOKENS: Record<CallSite, { p95: number | null; limit: number }> = {
  intent: { p95: 159, limit: 256 },
  classify: { p95: 709, limit: 1088 },
  // A repair is a second answer to an intent or classification request: the larger of the two.
  repair: { p95: 709, limit: 1088 },
  fallback: { p95: 709, limit: 1088 },
  // Not exercised by the golden variants (no vision model there): not measured yet.
  visual: { p95: null, limit: 2000 },
  draft: { p95: null, limit: 2000 },
  judge: { p95: null, limit: 1024 },
};

/** Generous per-call timeouts: a call that hangs is cut off, a slow one is not. */
const TIMEOUT_MS: Record<CallSite, number> = { intent: 90_000, visual: 120_000, classify: 120_000, draft: 90_000, judge: 120_000, repair: 120_000, fallback: 120_000 };

/** The role whose model a call site uses. */
export function roleFor(site: CallSite): 'visual' | 'reasoning' | 'judge' {
  return site === 'visual' ? 'visual' : site === 'judge' ? 'judge' : 'reasoning';
}

/** The resolved profile of a call site for a model (MODEL-014). */
export function resolveProfile(models: RepoConfig['models'], site: CallSite, model: string, role?: Pick<ModelRole, 'maxOutputTokens'> | null): CallProfileRecord {
  const own = models.profiles[site] ?? {};
  const efforts = effortsFor(model);
  const modes = structuredModesFor(model);
  return {
    callSite: site,
    effort: own.effort ?? efforts[0]!,
    maxOutputTokens: own.maxOutputTokens ?? role?.maxOutputTokens ?? MEASURED_OUTPUT_TOKENS[site].limit,
    temperature: own.temperature ?? 0,
    structuredOutput: own.structuredOutput ?? (modes.includes('json_schema') ? 'json_schema' : 'json_object'),
    timeoutMs: own.timeoutMs ?? TIMEOUT_MS[site],
    retries: own.retries ?? models.maxRetries,
  };
}

/* ------------------------------------------------------------ plan defaults */

export type AccountPlan = 'free' | 'paid';

const role = (model: string): ModelRole => ({ provider: 'workers-ai', model });

/**
 * MODEL-015: the Workers AI models used when a repository configures none. To be confirmed or replaced by
 * the bake-off (VERIFY-015); `confirmedBy` names the bake-off report that confirmed them, null until then.
 */
export const PLAN_DEFAULTS: Record<AccountPlan, { visual: ModelRole; reasoning: ModelRole; judge: { provider: 'workers-ai'; model: string }; confirmedBy: string | null }> = {
  free: {
    visual: role('@cf/google/gemma-4-26b-a4b-it'),
    reasoning: role('@cf/qwen/qwen3.8-27b'),
    // Temporary: shares the describer's family, so its scores on visual descriptions are advisory (VERIFY-012).
    judge: { provider: 'workers-ai', model: '@cf/google/gemma-4-26b-a4b-it' },
    confirmedBy: null,
  },
  paid: {
    visual: role('@cf/qwen/qwen3.8-27b'),
    reasoning: role('@cf/zai-org/glm-5.3'),
    judge: { provider: 'workers-ai', model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017' },
    confirmedBy: null,
  },
};

/** The configuration's models, or the plan's defaults where the repository configured none (MODEL-015). */
export function withPlanDefaults(models: RepoConfig['models'], plan: AccountPlan | null): RepoConfig['models'] {
  if (!plan || models.visual || models.reasoning) return models;
  const d = PLAN_DEFAULTS[plan];
  return { ...models, visual: d.visual, reasoning: d.reasoning, judge: models.judge ?? d.judge };
}

/** Facts the defaults rely on, for `doctor` and the documentation. */
export function documentedFacts(model: string) {
  const d = DOCUMENTED_MODELS[model];
  return d ? { family: d.family, imageInput: d.imageInput, structuredOutput: d.structuredOutput, reasoning: d.reasoning, paidOnly: d.paidOnly, source: d.source, verifiedOn: d.verifiedOn } : { family: modelFamily(model), imageInput: null, structuredOutput: structuredModesFor(model), reasoning: null, paidOnly: false, source: null, verifiedOn: null };
}
