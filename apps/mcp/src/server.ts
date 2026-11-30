import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Category, Classification, Severity, type Finding, type Review } from '@yomorai/schemas';
import { createRedactor } from '@yomorai/security';
import { allowlistText, createLocalBackend, failingFindings, runLocal, type Backend, type BackendIo } from './backend.ts';
import { invalidInput, toolErrorBody } from './errors.ts';

/**
 * The MCP server (MCP-001..004): seven tools over a local or remote backend.
 * Every result has structured content and a text rendering; every failure is
 * `isError` with `{ code, message, retryable }`. Nothing here bypasses the
 * coordinator, the budget or the production guard: tools call the same entry
 * points as the CLI and the API.
 */

export const SERVER_NAME = 'yomorai';
export const SERVER_VERSION = '0.0.1';
export const MAX_IMAGE_BYTES = 1_000_000;
export const MAX_TEXT_CHARS = 6_000;

/* ----------------------------------------------------------------- schemas */

const ErrorShape = z.object({ code: z.string(), message: z.string(), retryable: z.boolean() }).describe('Present only when the call failed (isError).');
const ReviewId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/).describe('Review identifier, e.g. rev_01abc');
const HttpUrl = z.string().url().refine((v) => /^https?:\/\//i.test(v), 'must be an http or https URL');
const Routes = z.array(z.string().startsWith('/')).min(1).max(20);
const Categories = z.array(Category).min(1);

const FindingSummary = z.object({
  id: z.string(),
  category: z.string(),
  kind: z.string(),
  classification: z.string(),
  severity: z.string(),
  confidence: z.number(),
  route: z.string(),
  viewport: z.string(),
  component: z.string(),
  summary: z.string(),
  explanation: z.string(),
  recommendedAction: z.string(),
  evidenceCompleteness: z.number(),
});
type FindingSummary = z.infer<typeof FindingSummary>;

const Gap = z.object({ kind: z.string(), environment: z.string(), scenarioId: z.string(), checkpoint: z.string(), reason: z.string() });

/** Output fields are optional because a failed call carries only `error`. */
const output = <T extends z.ZodRawShape>(shape: T) => z.object({ ...shape, error: ErrorShape.optional() }).partial();

const TOOLS = {
  start_review: {
    title: 'Start a review',
    description: 'Starts a review comparing a preview deployment with production. Local backend: give productionUrl and previewUrl. Remote backend: give repository and prNumber. A pull request that needs approval returns status pending_approval and nothing is executed.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    input: z.object({
      repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).optional().describe('owner/name'),
      prNumber: z.number().int().positive().optional(),
      productionUrl: HttpUrl.optional(),
      previewUrl: HttpUrl.optional(),
      categories: Categories.optional(),
      routes: Routes.optional(),
      viewports: z.array(z.string().min(1)).min(1).max(10).optional(),
    }),
    output: output({ reviewId: z.string(), status: z.string(), started: z.boolean(), backend: z.enum(['local', 'remote']), message: z.string(), allowlistedOrigins: z.array(z.string()) }),
  },
  get_review_status: {
    title: 'Get review status',
    description: 'Returns the state of a review, its stages, its conclusion when finished, and finding counts by classification.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({ reviewId: ReviewId }),
    output: output({
      reviewId: z.string(), status: z.string(), terminal: z.boolean(), partial: z.boolean(), conclusion: z.string().nullable(), repository: z.string(), prNumber: z.number(), headSha: z.string(),
      failure: z.object({ code: z.string(), message: z.string(), stage: z.string().nullable() }).nullable(),
      stages: z.array(z.object({ stage: z.string(), status: z.string() })),
      findingCounts: z.record(z.string(), z.number()),
      categories: z.record(z.string(), z.string()),
    }),
  },
  list_findings: {
    title: 'List findings',
    description: 'Lists the findings of a review, optionally filtered by severity, classification or category.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({ reviewId: ReviewId, severity: z.array(Severity).optional(), classification: z.array(Classification).optional(), category: Categories.optional() }),
    output: output({ reviewId: z.string(), total: z.number(), findings: z.array(FindingSummary) }),
  },
  get_finding_evidence: {
    title: 'Get the evidence of a finding',
    description: 'Returns the evidence a finding rests on: metadata and verification status for each item. Screenshots are attached as images only when includeImages is true and the image is at most 1 MB. Text evidence is included only when includeText is true, and is truncated.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({ reviewId: ReviewId, findingId: z.string().min(1).max(64), includeImages: z.boolean().default(false), includeText: z.boolean().default(false) }),
    output: output({
      reviewId: z.string(),
      finding: FindingSummary,
      supported: z.boolean().describe('False when any evidence item failed verification, expired or is missing.'),
      evidence: z.array(z.object({
        id: z.string(), kind: z.string(), environment: z.string(), route: z.string(), viewport: z.string(), checkpoint: z.string(), capturedAt: z.string(), contentType: z.string(), bytes: z.number(), sha256: z.string(),
        status: z.enum(['verified', 'integrity_failed', 'expired', 'missing']),
        image: z.enum(['attached', 'not_requested', 'too_large', 'unavailable']).optional(),
        text: z.string().optional(),
        truncated: z.boolean().optional(),
      })),
      notes: z.array(z.string()),
    }),
  },
  get_affected_routes: {
    title: 'Get affected routes',
    description: 'Returns the routes a review considers affected by the change, with the reason for each, the uncertainty of the inferred intent, and the scenarios planned for them.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({ reviewId: ReviewId }),
    output: output({
      reviewId: z.string(),
      uncertainty: z.object({ level: z.string(), reasons: z.array(z.string()) }).nullable(),
      routes: z.array(z.object({ path: z.string(), impact: z.string(), source: z.string(), justification: z.array(z.string()) })),
      scenarios: z.array(z.object({ id: z.string(), name: z.string(), route: z.string(), viewport: z.string(), impact: z.string(), status: z.string() })),
    }),
  },
  generate_test_candidates: {
    title: 'Get generated test candidates',
    description: 'Returns the Playwright test candidates generated from the verified scenarios of a review, with their self-check result and approval state. Candidates are proposals; exporting them requires approval by a maintainer.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({ reviewId: ReviewId, includeCode: z.boolean().default(true) }),
    output: output({
      reviewId: z.string(),
      candidates: z.array(z.object({ id: z.string(), name: z.string(), route: z.string(), state: z.string(), selfCheck: z.object({ status: z.string(), message: z.string() }), expectedOutcome: z.string(), preservedBehaviour: z.string(), source: z.string().optional() })),
    }),
  },
  verify_change: {
    title: 'Verify a change against a baseline',
    description: 'Runs a local review of changedUrl against baselineUrl on the given routes and returns the findings and an overall status: clean, issues or incomplete. Both URLs must be http(s); their origins are added to the allowlists of this run only. The baseline is treated as production: requests that would change data are blocked there.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    input: z.object({ baselineUrl: HttpUrl, changedUrl: HttpUrl, routes: Routes, viewports: z.array(z.string().min(1)).min(1).max(10).optional(), categories: Categories.optional() }),
    output: output({
      status: z.enum(['clean', 'issues', 'incomplete']),
      reviewId: z.string().nullable(),
      findings: z.array(FindingSummary).describe('Differences attributed to the change. Differences that also occur without any change are counted in environmentalDifferences.'),
      blocking: z.number().describe('Findings at or above the failing threshold that are regressions or unintended changes.'),
      environmentalDifferences: z.number(),
      gaps: z.array(Gap),
      incompleteReason: z.string().nullable(),
      allowlistedOrigins: z.array(z.string()),
      notes: z.array(z.string()),
    }),
  },
} as const;

export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { target: 'draft-7', io }) as Record<string, unknown>;
  return { type: 'object', ...rest };
}

/* ----------------------------------------------------------------- helpers */

const summarize = (f: Finding): FindingSummary => ({
  id: f.id, category: f.category, kind: f.observation.kind, classification: f.classification, severity: f.severity, confidence: f.confidence, route: f.route, viewport: f.viewport,
  component: f.component, summary: f.observation.summary, explanation: f.explanation, recommendedAction: f.recommendedAction, evidenceCompleteness: f.evidenceCompleteness,
});

const findingLine = (f: FindingSummary): string => '- [' + f.severity + '] ' + f.classification + ' · ' + f.category + '/' + f.kind + ' on ' + f.route + ' @ ' + f.viewport + ': ' + f.summary + ' (id ' + f.id + ')';
const counts = (findings: Finding[]): Record<string, number> => findings.reduce<Record<string, number>>((acc, f) => ((acc[f.classification] = (acc[f.classification] ?? 0) + 1), acc), {});
const TERMINAL: Review['state'][] = ['succeeded', 'failed', 'cancelled', 'superseded', 'budget_exhausted'];
const isText = (contentType: string): boolean => /^(application\/json|text\/)/.test(contentType);
const SECRET_ENV = /(TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY|PROFILE_KEY)$/;

type Ok = { structured: Record<string, unknown>; text: string; images?: { data: string; mimeType: string }[] };

export interface McpServerOptions {
  backend: Backend;
  io: BackendIo;
  /** Where `verify_change` keeps its reviews when the backend is remote. */
  dataDir?: string;
  /** Receives unexpected errors; defaults to nothing. Never the tool result. */
  onError?: (tool: string, error: unknown) => void;
}

export function createMcpServer(o: McpServerOptions): Server {
  const { backend, io } = o;
  // Local reviews started by verify_change live in the local data directory whatever the backend is.
  const local = backend.mode === 'local' ? (backend as ReturnType<typeof createLocalBackend>) : createLocalBackend(io, o.dataDir ? { dataDir: o.dataDir } : {});
  const redactor = createRedactor(Object.entries(io.env).filter(([k, v]) => v && v.length >= 6 && SECRET_ENV.test(k)).map(([, v]) => v as string));
  /** MCP-004: every string that leaves the server passes the redactor. Keys are never rewritten, so codes and ids stay intact. */
  const clean = <T>(value: T): T => {
    if (typeof value === 'string') return redactor.redact(value) as T;
    if (Array.isArray(value)) return value.map(clean) as T;
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)])) as T;
    return value;
  };

  const handlers: { [K in ToolName]: (args: z.infer<(typeof TOOLS)[K]['input']>, progress: (message: string) => void) => Promise<Ok> } = {
    async start_review(args) {
      for (const [name, value] of [['productionUrl', args.productionUrl], ['previewUrl', args.previewUrl]] as const) {
        if (value && !/^https?:\/\//i.test(value)) throw invalidInput(name + ' must be an http or https URL.');
      }
      const r = await backend.startReview(args);
      const structured = { reviewId: r.reviewId, status: r.status, started: r.started, backend: backend.mode, message: r.message, allowlistedOrigins: r.allowlisted };
      return { structured, text: 'Review ' + r.reviewId + ': ' + r.status + '. ' + r.message + (r.allowlisted.length ? ' Origins added to the allowlists for this run: ' + r.allowlisted.join(', ') + '.' : '') };
    },
    async get_review_status({ reviewId }) {
      const { review, report, findings } = await backend.status(reviewId);
      const structured = {
        reviewId: review.id, status: review.state, terminal: TERMINAL.includes(review.state), partial: review.partial, conclusion: report?.conclusion ?? null, repository: review.target.repository,
        prNumber: review.target.prNumber, headSha: review.target.headSha, failure: review.failure, stages: review.stages.map((s) => ({ stage: s.stage, status: s.status })), findingCounts: counts(findings),
        categories: Object.fromEntries(Object.entries(report?.categories ?? {}).map(([c, s]) => [c, s.status])),
      };
      const countText = Object.entries(structured.findingCounts).map(([k, n]) => n + ' ' + k).join(', ') || 'none';
      return { structured, text: 'Review ' + review.id + ' is ' + review.state + (review.partial ? ' (partial)' : '') + (report ? '; conclusion ' + report.conclusion : '') + (review.failure ? '; failed' + (review.failure.stage ? ' at ' + review.failure.stage : '') + ': ' + review.failure.code + ' - ' + review.failure.message : '') + '. Findings: ' + countText + '.' };
    },
    async list_findings(args) {
      const all = await backend.findings(args.reviewId);
      const findings = all.filter((f) => (!args.severity || args.severity.includes(f.severity)) && (!args.classification || args.classification.includes(f.classification)) && (!args.category || args.category.includes(f.category))).map(summarize);
      return { structured: { reviewId: args.reviewId, total: all.length, findings }, text: findings.length ? findings.length + ' of ' + all.length + ' finding(s):\n' + findings.map(findingLine).join('\n') : 'No findings match (' + all.length + ' in the review).' };
    },
    async get_finding_evidence(args) {
      const { finding, evidence, supported } = await backend.findingEvidence(args.reviewId, args.findingId);
      const notes: string[] = [];
      const images: { data: string; mimeType: string }[] = [];
      const items = [];
      for (const e of evidence) {
        const { item } = e;
        const out: Record<string, unknown> = {
          id: item.id, kind: item.kind, environment: item.metadata.environment, route: item.metadata.route, viewport: item.metadata.viewport, checkpoint: item.metadata.checkpoint, capturedAt: item.metadata.timestamp,
          contentType: item.contentType, bytes: item.bytes, sha256: item.sha256, status: e.status,
        };
        const image = item.contentType.startsWith('image/');
        // Model input and output is never returned: it is retained for audit, not for callers.
        if (item.kind === 'model_io') {
          items.push(out);
          continue;
        }
        if (image) {
          if (!args.includeImages) out.image = 'not_requested';
          else if (e.status !== 'verified') out.image = 'unavailable';
          else if (item.bytes > MAX_IMAGE_BYTES) {
            out.image = 'too_large';
            notes.push('Image ' + item.id + ' is ' + item.bytes + ' bytes, over the 1 MB limit, and was not attached.');
          } else {
            const bytes = await e.read();
            if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) out.image = 'unavailable';
            else {
              images.push({ data: Buffer.from(bytes).toString('base64'), mimeType: item.contentType.split(';')[0]! });
              out.image = 'attached';
            }
          }
        } else if (args.includeText && e.status === 'verified' && isText(item.contentType)) {
          const text = redactor.redact(new TextDecoder().decode(await e.read()));
          out.truncated = text.length > MAX_TEXT_CHARS;
          out.text = out.truncated ? text.slice(0, MAX_TEXT_CHARS) : text;
          if (out.truncated) notes.push('Text of ' + item.id + ' was truncated to ' + MAX_TEXT_CHARS + ' of ' + text.length + ' characters.');
        }
        items.push(out);
      }
      if (!supported) notes.push('Some evidence failed verification, expired or is missing; the finding is not fully supported.');
      const structured = { reviewId: args.reviewId, finding: summarize(finding), supported, evidence: items, notes };
      const lines = items.map((i) => '- ' + i.id + ' ' + i.kind + ' ' + i.environment + ' ' + i.route + ' @ ' + i.viewport + ' [' + i.status + '] ' + i.bytes + ' bytes' + (i.image ? ' image: ' + i.image : ''));
      return { structured, text: findingLine(summarize(finding)) + '\nEvidence (' + items.length + ', ' + (supported ? 'all verified' : 'NOT fully verified') + '):\n' + lines.join('\n') + (notes.length ? '\n' + notes.join('\n') : ''), images };
    },
    async get_affected_routes({ reviewId }) {
      const { intent, scenarios } = await backend.affected(reviewId);
      const routes = (intent?.affectedRoutes ?? []).map((r) => ({ path: r.path, impact: r.impact, source: r.source, justification: r.justification }));
      const structured = {
        reviewId,
        uncertainty: intent ? { level: intent.uncertainty.level, reasons: intent.uncertainty.reasons } : null,
        routes,
        scenarios: scenarios.map((s) => ({ id: s.id, name: s.name, route: s.route, viewport: s.viewport, impact: s.impact, status: s.status })),
      };
      return { structured, text: (routes.length ? routes.length + ' affected route(s):\n' + routes.map((r) => '- ' + r.path + ' (' + r.impact + ', ' + r.source + ')').join('\n') : 'No route is known to be affected by the change.') + '\nIntent uncertainty: ' + (intent?.uncertainty.level ?? 'unknown') + '. Scenarios: ' + scenarios.length + '.' };
    },
    async generate_test_candidates({ reviewId, includeCode }) {
      const candidates = (await backend.testCandidates(reviewId)).map((c) => ({
        id: c.id, name: c.name, route: c.route, state: c.state, selfCheck: { status: c.selfCheck.status, message: c.selfCheck.message }, expectedOutcome: c.expectedOutcome, preservedBehaviour: c.preservedBehaviour,
        ...(includeCode ? { source: c.code } : {}),
      }));
      return { structured: { reviewId, candidates }, text: candidates.length ? candidates.length + ' test candidate(s):\n' + candidates.map((c) => '- ' + c.id + ' [' + c.state + ', self-check ' + c.selfCheck.status + '] ' + c.name + ' (' + c.route + ')').join('\n') : 'No test candidates were generated for review ' + reviewId + '.' };
    },
    async verify_change(args, progress) {
      const r = await runLocal(io, local.dataDir, { productionUrl: args.baselineUrl, previewUrl: args.changedUrl, scope: { routes: args.routes, ...(args.viewports ? { viewports: args.viewports } : {}), ...(args.categories ? { categories: args.categories } : {}) }, onStage: (stage, status) => progress(stage + ' ' + status) });
      const complete = r.status === 'succeeded' && r.report !== null;
      const attributed = r.findings.filter((f) => f.classification !== 'environmental_difference' && f.classification !== 'intended_change');
      const issues = attributed.filter((f) => f.classification === 'confirmed_regression' || f.classification === 'unintended_change' || f.classification === 'inconclusive');
      const status: 'clean' | 'issues' | 'incomplete' = !complete ? 'incomplete' : issues.length ? 'issues' : r.report!.partial ? 'incomplete' : 'clean';
      const structured = {
        status,
        reviewId: r.reviewId,
        findings: attributed.map(summarize),
        blocking: failingFindings(r.findings, 'high').length,
        environmentalDifferences: r.findings.length - attributed.length,
        gaps: r.report?.evidenceGaps ?? [],
        incompleteReason: status !== 'incomplete' ? null : !complete ? (r.failedStage ? 'stage ' + r.failedStage + ': ' : '') + (r.reason ?? r.status) : r.report!.partialReasons.join('; ') || 'the review covers only part of what was planned',
        allowlistedOrigins: allowlistText(r),
        notes: r.notes,
      };
      const head = status === 'clean' ? 'Clean: no difference attributed to the change on ' + args.routes.join(', ') + '.' : status === 'issues' ? issues.length + ' issue(s) found:' : 'Incomplete: ' + structured.incompleteReason;
      return { structured, text: [head, ...structured.findings.map(findingLine), structured.allowlistedOrigins.length ? 'Origins added to the allowlists for this run only: ' + structured.allowlistedOrigins.join(', ') + '.' : '', 'Review ' + (r.reviewId ?? '(not created)') + '.'].filter(Boolean).join('\n') };
    },
  };

  const server = new Server({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_NAMES.map((name) => {
      const t = TOOLS[name];
      return { name, title: t.title, description: t.description, inputSchema: jsonSchema(t.input, 'input') as { type: 'object' }, outputSchema: jsonSchema(t.output, 'output') as { type: 'object' }, annotations: { title: t.title, ...t.annotations } };
    }),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
    const name = request.params.name as ToolName;
    const fail = (error: unknown): CallToolResult => {
      const body = clean(toolErrorBody(error));
      if (body.code === 'internal') o.onError?.(name, error);
      return { isError: true, structuredContent: { error: body }, content: [{ type: 'text', text: 'Error ' + body.code + (body.retryable ? ' (retryable)' : ' (not retryable)') + ': ' + body.message }] };
    };
    if (!Object.hasOwn(TOOLS, name)) return fail(invalidInput('Unknown tool "' + String(request.params.name) + '".'));
    const parsed = TOOLS[name].input.safeParse(request.params.arguments ?? {});
    if (!parsed.success) return fail(invalidInput('Invalid arguments: ' + parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') + ': ' : '') + i.message).join('; ')));
    const token = request.params._meta?.progressToken;
    let n = 0;
    const progress = (message: string) => {
      if (token === undefined) return;
      void extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: ++n, message } }).catch(() => {});
    };
    try {
      const ok = await (handlers[name] as (args: unknown, progress: (m: string) => void) => Promise<Ok>)(parsed.data, progress);
      return {
        structuredContent: clean(ok.structured),
        content: [{ type: 'text', text: clean(ok.text) }, ...(ok.images ?? []).map((i) => ({ type: 'image' as const, data: i.data, mimeType: i.mimeType }))],
      };
    } catch (error) {
      return fail(error);
    }
  });
  const close = server.close.bind(server);
  server.close = async () => {
    await close();
    await Promise.allSettled([backend.close(), local.close()]);
  };
  return server;
}
