import { z } from 'zod';

export const Sha = z.string().regex(/^[0-9a-f]{40}$/, 'expected a full 40-character commit SHA');
export type Sha = z.infer<typeof Sha>;

export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'expected a SHA-256 hex digest');
export const IsoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, 'expected an ISO-8601 UTC timestamp');
export const Id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/);

/** An HTTPS origin (http only for localhost), with no path, query or fragment. */
export const Origin = z.string().refine((v) => {
  try {
    const u = new URL(v);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return (u.protocol === 'https:' || (u.protocol === 'http:' && local)) && u.origin === v;
  } catch {
    return false;
  }
}, 'expected an https origin such as https://app.example.com (http is allowed for localhost only)');

export const Environment = z.enum(['production', 'preview']);
export type Environment = z.infer<typeof Environment>;

export const Category = z.enum(['visual', 'dom', 'accessibility', 'functional', 'performance', 'runtime']);
export type Category = z.infer<typeof Category>;

export const Severity = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type Severity = z.infer<typeof Severity>;
export const SEVERITY_ORDER: Severity[] = ['info', 'low', 'medium', 'high', 'critical'];
export const severityAtLeast = (a: Severity, b: Severity) => SEVERITY_ORDER.indexOf(a) >= SEVERITY_ORDER.indexOf(b);

export const Classification = z.enum([
  'intended_change',
  'confirmed_regression',
  'unintended_change',
  'environmental_difference',
  'inconclusive',
]);
export type Classification = z.infer<typeof Classification>;

export const Permission = z.enum(['none', 'read', 'triage', 'write', 'maintain', 'admin']);
export type Permission = z.infer<typeof Permission>;
export const PERMISSION_ORDER: Permission[] = ['none', 'read', 'triage', 'write', 'maintain', 'admin'];
export const permissionAtLeast = (a: Permission, b: Permission) =>
  PERMISSION_ORDER.indexOf(a) >= PERMISSION_ORDER.indexOf(b);

/** Stable error codes shared by the API, CLI and MCP (MCP-003). */
export const ErrorCode = z.enum([
  'not_found',
  'not_authorized',
  'invalid_input',
  'invalid_config',
  'budget_exhausted',
  'preview_not_found_for_sha',
  'deployment_identity_mismatch',
  'deployment_not_ready',
  'origin_not_allowed',
  'provider_unavailable',
  'browser_unavailable',
  'model_unavailable',
  'invalid_model_output',
  'prompt_blocked',
  'auth_challenge_detected',
  'human_auth_timeout',
  'production_guard_failed',
  'stale_review',
  'cancelled',
  'duration_limit',
  'schema_out_of_date',
  'evidence_integrity_failed',
  /** BUDGET-007: the price table has no price for this operation, so it does not start. */
  'unpriced_operation',
  /** MODEL-009: the model refused, or its reply was withheld by a content filter. */
  'model_refused',
  /** MODEL-009: the reply was cut off by the output limit, also after the repair. */
  'model_output_truncated',
  /** MODEL-008: the sensitive regions of an image could not be determined, so it was not sent. */
  'image_not_redactable',
  /** CLASS-014: a deterministic failure cannot be remembered as accepted. */
  'deterministic_failure_not_acceptable',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiError = z.object({
  code: ErrorCode,
  message: z.string(),
  retryable: z.boolean(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** Error carrying a stable code; `retryable` drives stage retry (LIFE-005). */
export class YomoraiError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, opts: { retryable?: boolean; details?: Record<string, unknown>; cause?: unknown } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'YomoraiError';
    this.code = code;
    this.retryable = opts.retryable ?? false;
    this.details = opts.details;
  }
  toJSON(): ApiError {
    return { code: this.code, message: this.message, retryable: this.retryable, ...(this.details ? { details: this.details } : {}) };
  }
}
