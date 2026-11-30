import type { ModelProvider, ModelRequest } from '@yomorai/core';
import { YomoraiError } from '@yomorai/schemas';
import type { Redactor } from '@yomorai/security';
import type { Span } from '@yomorai/telemetry';
import type { z } from 'zod';
import { guardRequest } from './privacy.ts';

/**
 * Structured model calls (MODEL-003, MODEL-005).
 *
 * The response must parse as JSON and validate against a versioned schema.
 * Invalid output is retried a bounded number of times and then reported as
 * `invalid_model_output`. No value is ever made up in its place.
 */

export type Retention = 'full' | 'metadata_only' | 'none';

/** Record of one model call, shaped by the retention policy (MODEL-005). */
export interface ModelIoRecord {
  task: string;
  promptVersion: string;
  provider: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  attempts: number;
  outcome: 'valid' | 'invalid_model_output';
  redactions: number;
  /** Present only when retention is `full`. */
  prompt?: { system: string; messages: { role: string; text: string; images: number }[] };
  /** Present only when retention is `full`. */
  response?: string;
}

export interface CallHooks {
  /** Reserve the estimated maximum cost before the call (BUDGET-002). Throwing prevents the call. */
  reserve?(estimate: { model: string; inputTokens: number; outputTokens: number }): Promise<string | void>;
  /** Report actual usage after the call, or zero usage when it failed (BUDGET-003). */
  settle?(reservation: string | void, usage: { model: string; inputTokens: number; outputTokens: number }): Promise<void>;
}

export interface CompleteJsonOptions<T> {
  task: string;
  promptVersion: string;
  provider: ModelProvider;
  request: ModelRequest;
  schema: z.ZodType<T>;
  /** Applied to the parsed JSON before validation, e.g. to drop fields a schema must never carry. */
  sanitize?: (raw: unknown) => unknown;
  redactor: Redactor;
  maxRetries: number;
  retention: Retention;
  hooks?: CallHooks;
  span?: Span;
}

export interface CompleteJsonResult<T> {
  value: T;
  io: ModelIoRecord;
}

/** Rough upper bound on prompt tokens: 3 characters per token, plus a flat cost per image. */
export function estimateInputTokens(request: ModelRequest): number {
  let chars = request.system.length;
  let images = 0;
  for (const m of request.messages) {
    for (const c of m.content) {
      if (c.type === 'text') chars += c.text.length;
      else images++;
    }
  }
  return Math.ceil(chars / 3) + images * 1500;
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('empty response');
  const fenced = /^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i.exec(trimmed);
  const body = fenced ? fenced[1]! : trimmed;
  try {
    return JSON.parse(body);
  } catch {
    // Some models wrap the object in prose; accept the outermost object only.
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(body.slice(start, end + 1));
    throw new Error('response is not JSON');
  }
}

export async function completeJson<T>(o: CompleteJsonOptions<T>): Promise<CompleteJsonResult<T>> {
  const guarded = guardRequest(o.request, o.redactor);
  const usage = { inputTokens: 0, outputTokens: 0 };
  let attempts = 0;
  let lastText = '';
  let lastError = '';
  let model = o.provider.model;
  let request = guarded.request;

  const record = (outcome: ModelIoRecord['outcome']): ModelIoRecord => ({
    task: o.task,
    promptVersion: o.promptVersion,
    provider: o.provider.provider,
    model,
    usage: { ...usage },
    attempts,
    outcome,
    redactions: guarded.redactions,
    ...(o.retention === 'full'
      ? {
          prompt: {
            system: guarded.request.system,
            messages: guarded.request.messages.map((m) => ({
              role: m.role,
              text: m.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('\n'),
              images: m.content.filter((c) => c.type === 'image').length,
            })),
          },
          response: o.redactor.redact(lastText),
        }
      : {}),
  });

  for (let attempt = 0; attempt <= o.maxRetries; attempt++) {
    attempts++;
    const estimate = { model: o.provider.model, inputTokens: estimateInputTokens(request), outputTokens: request.maxOutputTokens };
    const reservation = await o.hooks?.reserve?.(estimate);
    const generation = o.span?.child(o.task, {
      type: 'generation',
      model: o.provider.model,
      modelParameters: { maxOutputTokens: request.maxOutputTokens, json: request.json },
      metadata: { promptVersion: o.promptVersion, attempt: attempts },
      input: o.retention === 'full' ? request.messages.map((m) => ({ role: m.role, content: m.content.map((c) => (c.type === 'text' ? c.text : '[image]')) })) : undefined,
    });
    let callUsage = { inputTokens: 0, outputTokens: 0 };
    try {
      const res = await o.provider.complete(request);
      callUsage = res.usage;
      usage.inputTokens += res.usage.inputTokens;
      usage.outputTokens += res.usage.outputTokens;
      model = res.model;
      lastText = res.text;
      await o.hooks?.settle?.(reservation, { model: o.provider.model, ...callUsage });
      try {
        const raw = extractJson(res.text);
        const parsed = o.schema.safeParse(o.sanitize ? o.sanitize(raw) : raw);
        if (parsed.success) {
          generation?.end({ output: o.retention === 'full' ? parsed.data : { valid: true }, usage: { input: callUsage.inputTokens, output: callUsage.outputTokens, total: callUsage.inputTokens + callUsage.outputTokens } });
          return { value: parsed.data, io: record('valid') };
        }
        lastError = parsed.error.issues.slice(0, 5).map((i) => i.path.join('.') + ': ' + i.message).join('; ');
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      generation?.end({ level: 'WARNING', statusMessage: 'invalid output: ' + lastError, usage: { input: callUsage.inputTokens, output: callUsage.outputTokens } });
    } catch (error) {
      await o.hooks?.settle?.(reservation, { model: o.provider.model, inputTokens: 0, outputTokens: 0 });
      generation?.end({ level: 'ERROR', statusMessage: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    // Retry once more with the validation error, which is our own text, not model output.
    request = {
      ...guarded.request,
      messages: [
        ...guarded.request.messages,
        { role: 'user', content: [{ type: 'text', text: 'Your previous reply was not accepted (' + lastError.slice(0, 300) + '). Reply again with only a JSON object in the requested format.' }] },
      ],
    };
  }
  throw new YomoraiError('invalid_model_output', 'The ' + o.task + ' model did not return valid output after ' + attempts + ' attempt(s): ' + lastError.slice(0, 300), {
    details: { io: record('invalid_model_output') },
  });
}
