/**
 * What the provider documentation says about the models Yomorai ships defaults for (MODEL-014, MODEL-015).
 * A setting is sent to a model only when its documentation lists it; anything else is a configuration
 * error, never a silently ignored parameter. Each entry records where and when it was read.
 */

export type StructuredMode = 'json_schema' | 'json_object' | 'none';

export interface ReasoningControl {
  /** The request parameter the effort maps to. */
  parameter: 'reasoning_effort' | 'chat_template_kwargs.enable_thinking';
  /** Effort values accepted, in increasing order of effort. `none` disables reasoning where allowed. */
  values: readonly string[];
  /** The model's own default when the parameter is not sent. */
  default: string;
}

export interface DocumentedModel {
  id: string;
  /** Model family, for the judge-independence rule (VERIFY-012). */
  family: string;
  contextTokens: number;
  /** null: the documentation does not say. */
  imageInput: boolean | null;
  structuredOutput: readonly StructuredMode[];
  reasoning: ReasoningControl | null;
  /** The provider requires paid billing for this model. */
  paidOnly: boolean;
  source: string;
  verifiedOn: string;
  /** Not yet checked against its documentation: it may not be configured (task 4.8). */
  unverified?: true;
}

const page = (name: string) => 'https://developers.cloudflare.com/workers-ai/models/' + name + '/';

export const DOCUMENTED_MODELS: Readonly<Record<string, DocumentedModel>> = {
  '@cf/google/gemma-4-26b-a4b-it': {
    id: '@cf/google/gemma-4-26b-a4b-it',
    family: 'gemma',
    contextTokens: 256_000,
    imageInput: true,
    structuredOutput: ['json_schema', 'json_object', 'none'],
    // On/off only: `none` sends enable_thinking: false, `on` sends true (the model's default).
    reasoning: { parameter: 'chat_template_kwargs.enable_thinking', values: ['none', 'on'], default: 'on' },
    paidOnly: false,
    source: page('gemma-4-26b-a4b-it'),
    verifiedOn: '2026-12-01',
  },
  '@cf/qwen/qwen3.8-27b': {
    id: '@cf/qwen/qwen3.8-27b',
    family: 'qwen',
    contextTokens: 262_144,
    imageInput: true,
    structuredOutput: ['json_schema', 'json_object', 'none'],
    reasoning: { parameter: 'reasoning_effort', values: ['low', 'medium', 'xhigh'], default: 'xhigh' },
    paidOnly: false,
    source: page('qwen3.8-27b'),
    verifiedOn: '2026-12-01',
  },
  '@cf/zai-org/glm-5.3': {
    id: '@cf/zai-org/glm-5.3',
    family: 'glm',
    contextTokens: 1_048_576,
    imageInput: null,
    structuredOutput: ['json_schema', 'json_object', 'none'],
    // Reasoning cannot be disabled.
    reasoning: { parameter: 'reasoning_effort', values: ['low', 'high', 'max'], default: 'max' },
    paidOnly: true,
    source: page('glm-5.3'),
    verifiedOn: '2026-12-01',
  },
  '@cf/deepseek-ai/deepseek-v4.1-flash-1017': {
    id: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
    family: 'deepseek',
    contextTokens: 1_048_576,
    imageInput: true,
    structuredOutput: ['json_schema', 'json_object', 'none'],
    reasoning: { parameter: 'reasoning_effort', values: ['none', 'low', 'high', 'max'], default: 'high' },
    paidOnly: true,
    source: page('deepseek-v4.1-flash-1017'),
    verifiedOn: '2026-12-01',
  },
  '@cf/thinkingmachines/inkling-2-small': {
    id: '@cf/thinkingmachines/inkling-2-small',
    family: 'inkling',
    contextTokens: 0,
    imageInput: null,
    structuredOutput: [],
    reasoning: null,
    paidOnly: true,
    source: page('inkling-2-small'),
    verifiedOn: '',
    unverified: true,
  },
};

/** Model families by name fragment, for models outside the table. */
const FAMILY_FRAGMENTS: [RegExp, string][] = [
  [/gemma|gemini/i, 'gemma'],
  [/qwen|qwq/i, 'qwen'],
  [/glm|zai-org/i, 'glm'],
  [/deepseek/i, 'deepseek'],
  [/llama|meta-llama/i, 'llama'],
  [/mistral|mixtral/i, 'mistral'],
  [/gpt|openai|o[134]-/i, 'openai'],
  [/inkling|thinkingmachines/i, 'inkling'],
];

/** The family a model belongs to: from the table, else from its name, else the id itself. */
export function modelFamily(id: string): string {
  const documented = DOCUMENTED_MODELS[id];
  if (documented) return documented.family;
  for (const [re, family] of FAMILY_FRAGMENTS) if (re.test(id)) return family;
  return id;
}

/** Efforts a model accepts. A model without documented reasoning control accepts only `none` (nothing is sent). */
export function effortsFor(id: string): readonly string[] {
  return DOCUMENTED_MODELS[id]?.reasoning?.values ?? ['none'];
}

/** Structured-output modes a model accepts. Undocumented models get JSON mode at most. */
export function structuredModesFor(id: string): readonly StructuredMode[] {
  return DOCUMENTED_MODELS[id]?.structuredOutput ?? ['json_object', 'none'];
}
