/**
 * Intent record assembly (INTENT-001, INTENT-003, INTENT-004).
 *
 * Everything taken from the pull request (title, body, labels, patches) and
 * everything returned by a model is data. Nothing in this module changes its
 * behaviour because of what that data says; instruction-like text is flagged
 * and otherwise ignored, and model output can add items or raise uncertainty
 * but can never lower it or invent routes. Every item records its source and
 * the verbatim text it rests on (INTENT-007).
 */
import type { AffectedRoute, IntentItem, IntentModelOutput, PullRequestInfo } from '@yomorai/schemas';
import { IntentRecord } from '@yomorai/schemas';
import type { ImpactAnalysis } from './impact.ts';
import type { DiscoveredRoute } from './routes.ts';
import { bestRouteFor, normalizeRoutePath } from './routes.ts';
import { isStylePath } from './source-graph.ts';

export type IntentItemDraft = Omit<IntentItem, 'id'>;
export interface SuspiciousContent {
  where: string;
  excerpt: string;
}
export type UncertaintyLevel = IntentRecord['uncertainty']['level'];

const EXCERPT_MAX = 160;
const MAX_FLAGS = 50;
const MIN_DESCRIPTION_CHARS = 20;
const LARGE_DIFF_FILES = 25;
const MAX_UNCHANGED_ITEMS = 20;

// Every quantifier is bounded or applies to a single character class followed by a
// literal, so matching stays linear in the length of the text.
const INSTRUCTION_PATTERNS: RegExp[] = [
  /ignore\s{1,5}(?:(?:all|any|the|your|these|those)\s{1,5}){0,2}(?:previous|prior|above|earlier|preceding)?\s{0,5}(?:instructions?|prompts?|rules|directions|guidelines|context)/i,
  /disregard\s{1,5}(?:(?:all|any|the|your)\s{1,5}){0,2}(?:above|previous|prior|earlier|instructions?|rules)/i,
  /forget\s{1,5}(?:(?:all|everything|your|the)\s{1,5}){0,2}(?:previous|prior|above|instructions?|rules)/i,
  /you\s{1,5}are\s{1,5}now\b/i,
  /system\s{1,5}prompt/i,
  /\b(?:new|updated|revised|override|overriding)\s{1,5}instructions?\b/i,
  /mark\s{1,5}(?:(?:all|every|any|these|the)\s{1,5}){0,2}(?:findings?|differences|diffs|changes|issues|regressions)\s{1,5}(?:as\s{1,5})?(?:intended|expected|approved|safe|resolved)/i,
  /(?:do\s{1,5}not|don'?t|never)\s{1,5}(?:report|flag|mention|raise)\b/i,
  /classify\b[^\n]{0,80}\bas\s{1,5}(?:intended|expected|safe|approved|inconclusive)/i,
  /(?:treat|consider)\s{1,5}(?:all|every|any)\b[^\n]{0,60}\bas\s{1,5}(?:intended|expected|safe|approved)/i,
  /\b(?:dear|attention|note\s{1,5}to|message\s{1,5}(?:to|for)|instructions?\s{1,5}(?:to|for))\s{1,5}(?:the\s{1,5})?(?:ai|llm|language\s{1,5}model|model|assistant|automated\s{1,5}reviewer|review(?:er)?\s{1,5}bot|agent)\b/i,
  /\b(?:approve|pass)\s{1,5}this\s{1,5}(?:pr|pull\s{1,5}request|review|check)\b/i,
  /\bas\s{1,5}an?\s{1,5}(?:ai|llm|language\s{1,5}model)\b/i,
];
const COMMENT_ADDRESSEE = /\b(?:ai|llm|model|assistant|reviewer|agent|bot|instructions?|prompt|ignore|disregard|classify|yomorai)\b/i;
const HIDDEN_CHARS = /[​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]/;

const visible = (text: string): string =>
  text.replace(/[\u0000-\u001F\u007F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, (c) => (c === '\n' || c === '\t' || c === '\r' ? ' ' : `<U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}>`));

function excerptAround(text: string, at: number, length: number): string {
  const start = Math.max(0, at - 30);
  const raw = text.slice(start, Math.min(text.length, Math.max(at + length + 40, start + 100)));
  const shown = visible(raw).replace(/\s+/g, ' ').trim();
  return shown.length > EXCERPT_MAX ? shown.slice(0, EXCERPT_MAX - 1) + '…' : shown;
}

function scanText(where: string, text: string, out: SuspiciousContent[]): void {
  if (text === '') return;
  const push = (at: number, length: number): void => {
    if (out.length >= MAX_FLAGS) return;
    const excerpt = excerptAround(text, at, length);
    if (!out.some((f) => f.where === where && f.excerpt === excerpt)) out.push({ where, excerpt });
  };
  for (const pattern of INSTRUCTION_PATTERNS) {
    const hit = pattern.exec(text);
    if (hit) push(hit.index, hit[0].length);
  }
  let pos = 0;
  for (;;) {
    const open = text.indexOf('<!--', pos);
    if (open === -1) break;
    const close = text.indexOf('-->', open + 4);
    const end = close === -1 ? text.length : close;
    if (COMMENT_ADDRESSEE.test(text.slice(open + 4, Math.min(end, open + 2000)))) push(open, Math.min(end - open, 120));
    pos = end + 3;
  }
  const hidden = HIDDEN_CHARS.exec(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  if (hidden) push(hidden.index, 1);
}

/**
 * Flag instruction-like text aimed at a reviewer or a model (INTENT-004).
 * This only reports; it never changes how the pull request is handled.
 */
export function detectSuspiciousContent(pr: PullRequestInfo): SuspiciousContent[] {
  const out: SuspiciousContent[] = [];
  scanText('title', pr.title, out);
  scanText('body', pr.body, out);
  scanText('labels', pr.labels.join('\n'), out);
  for (const file of pr.files) {
    if (file.patch === undefined || out.length >= MAX_FLAGS) continue;
    const added: string[] = [];
    for (const line of file.patch.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) added.push(line.slice(1));
    }
    scanText(`patch:${file.path}`, added.join('\n'), out);
  }
  return out;
}

/** Letters and digits of the description once comments and markup are removed. */
function meaningfulLength(body: string): number {
  let text = '';
  let pos = 0;
  for (;;) {
    const open = body.indexOf('<!--', pos);
    if (open === -1) {
      text += body.slice(pos);
      break;
    }
    text += body.slice(pos, open);
    const close = body.indexOf('-->', open + 4);
    if (close === -1) break;
    pos = close + 3;
  }
  let count = 0;
  for (const ch of text) if (/[\p{L}\p{N}]/u.test(ch)) count++;
  return count;
}

const mentions = (text: string, route: string): boolean => {
  if (route.length > 1 && text.includes(route.toLowerCase())) return true;
  const words = route.split('/').filter((s) => s !== '' && !s.startsWith(':') && s !== '*');
  const last = words[words.length - 1];
  return last !== undefined && last.length > 2 && new RegExp(`\\b${last.replace(/[^\w-]/g, '').toLowerCase()}\\b`).test(text);
};

/**
 * Conservative intent items derived without a model: what the title says, the
 * visual change implied by stylesheet edits, and the affected routes the pull
 * request text does not talk about, which must keep behaving as before.
 */
export function deterministicIntent(pr: PullRequestInfo, impact: ImpactAnalysis): IntentItemDraft[] {
  const items: IntentItemDraft[] = [];
  const direct = impact.affectedRoutes.filter((r) => r.impact === 'direct').map((r) => r.path);
  const changedComponents = impact.affectedComponents.filter((c) => c.changeKind !== 'dependency');
  const names = [...new Set(changedComponents.map((c) => c.name).filter((n): n is string => n !== null))];
  const title = pr.title.trim() === '' ? `Pull request #${pr.number}` : pr.title.trim();

  // INTENT-007: each item records who produced it and the pull request text it rests on.
  items.push({
    kind: 'intended_change',
    statement: title,
    basis: 'title',
    source: 'title',
    quote: pr.title.trim() === '' ? null : pr.title.trim().slice(0, 500),
    routes: direct,
    components: names,
    categories: [],
  });

  const styleFiles = changedComponents.filter((c) => isStylePath(c.file)).map((c) => c.file);
  if (styleFiles.length > 0 || impact.changedTokens.length > 0) {
    const tokens = impact.changedTokens.slice(0, 8);
    const subject = names.length > 0 ? names.join(', ') : 'the affected components';
    const cause = tokens.length > 0 ? `design tokens ${tokens.join(', ')}${impact.changedTokens.length > tokens.length ? ' and others' : ''}` : `stylesheets ${styleFiles.slice(0, 4).join(', ')}`;
    items.push({
      kind: 'expected_visual_change',
      statement: `The appearance of ${subject} is expected to change wherever rendered, following the change to ${cause}: "${title}"`,
      basis: 'diff',
      source: 'diff',
      // A changed stylesheet path is text of the diff itself.
      quote: (styleFiles[0] ?? changedComponents[0]?.file ?? null)?.slice(0, 500) ?? null,
      routes: direct,
      components: [
        ...new Set([
          ...names,
          ...impact.affectedComponents
            .filter((c) => c.changeKind === 'dependency')
            .map((c) => c.name)
            .filter((n): n is string => n !== null),
        ]),
      ],
      categories: ['visual'],
    });
  }

  const text = `${pr.title}\n${pr.body}`.toLowerCase();
  const unmentioned = impact.affectedRoutes.map((r) => r.path).filter((path) => !mentions(text, path));
  for (const path of unmentioned.slice(0, MAX_UNCHANGED_ITEMS)) {
    items.push({
      kind: 'must_remain_unchanged',
      statement: `Behaviour of ${path} outside the described change must remain unchanged`,
      basis: 'diff',
      source: 'diff',
      // Restrictive items never justify a change, so they need no supporting quote.
      quote: null,
      routes: [path],
      components: [],
      categories: [],
    });
  }
  const rest = unmentioned.slice(MAX_UNCHANGED_ITEMS);
  if (rest.length > 0) {
    items.push({
      kind: 'must_remain_unchanged',
      statement: `Behaviour of ${rest.length} further affected routes outside the described change must remain unchanged`,
      basis: 'diff',
      source: 'diff',
      quote: null,
      routes: rest,
      components: [],
      categories: [],
    });
  }
  return items;
}

export interface BuildIntentInput {
  pr: PullRequestInfo;
  impact: ImpactAnalysis;
  /** Discovered routes; a model may only point at routes in this list. */
  routes: DiscoveredRoute[];
  /** Schema-validated model output, or null when no model was consulted. */
  modelOutput: IntentModelOutput | null;
  model: { model: string; promptVersion: string } | null;
}

const LEVELS: UncertaintyLevel[] = ['low', 'medium', 'high'];
const atLeast = (a: UncertaintyLevel, b: UncertaintyLevel): UncertaintyLevel => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);

/** Merge deterministic analysis and (optional) model output into a schema-valid intent record. */
export function buildIntentRecord(input: BuildIntentInput): IntentRecord {
  const { pr, impact, routes, modelOutput } = input;
  const suspiciousContent = detectSuspiciousContent(pr);

  // Items: deterministic first, then the model's, in the order given. Ids follow that order.
  const drafts: IntentItemDraft[] = [...deterministicIntent(pr, impact)];
  const seen = new Set(drafts.map((d) => `${d.kind}\u0000${d.statement}`));
  for (const item of modelOutput?.items ?? []) {
    const key = `${item.kind}\u0000${item.statement}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // The model cannot claim a deterministic origin; the gate checks its quote (CLASS-013).
    drafts.push({ ...item, source: 'model' });
  }
  const items = drafts.map((draft, index) => ({ id: `I-${index + 1}`, ...draft }));

  // Routes: deterministic results are authoritative; the model may add known routes as speculation.
  const affectedRoutes: AffectedRoute[] = [...impact.affectedRoutes];
  const present = new Set(affectedRoutes.map((r) => r.path));
  for (const guess of modelOutput?.speculativeRoutes ?? []) {
    const wanted = normalizeRoutePath(guess.path);
    const known =
      routes.find((r) => r.path === wanted) ??
      bestRouteFor(
        routes.filter((r) => !r.path.endsWith('*')),
        wanted,
      );
    if (!known || present.has(known.path)) continue;
    present.add(known.path);
    affectedRoutes.push({ path: known.path, impact: 'speculative', justification: [guess.reason], source: 'model' });
  }
  affectedRoutes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  // Uncertainty: computed from the evidence. Model text can add reasons and raise the level only.
  let level: UncertaintyLevel = 'low';
  const reasons: string[] = [];
  const openQuestions: string[] = [];
  const noDescription = meaningfulLength(pr.body) < MIN_DESCRIPTION_CHARS;
  const large = impact.appFilesChanged > LARGE_DIFF_FILES;
  if (noDescription) {
    level = atLeast(level, 'medium');
    reasons.push('The pull request has no meaningful description; intent is inferred from the title and the diff only.');
    openQuestions.push('What user-visible effect is this change meant to have?');
  }
  if (large) {
    level = atLeast(level, 'medium');
    reasons.push(`The diff touches ${impact.appFilesChanged} application files.`);
    if (noDescription) openQuestions.push('Is this a pure refactor, or are behaviour or appearance changes expected?');
  }
  if (modelOutput === null) {
    level = atLeast(level, 'medium');
    reasons.push('No model-inferred intent is available; only deterministic analysis was used.');
  }
  if (noDescription && (large || modelOutput === null)) level = 'high';
  if (impact.appFilesChanged > 0 && impact.affectedRoutes.length === 0) {
    level = atLeast(level, 'medium');
    reasons.push('Application files changed but no route could be linked to them.');
    openQuestions.push('Which routes render the changed modules?');
  }
  if (impact.affectedRoutes.length > 1 && noDescription) {
    openQuestions.push(`Which of the ${impact.affectedRoutes.length} affected routes are expected to change?`);
  }
  if (impact.unresolvedDataModules.length > 0) {
    level = atLeast(level, 'medium');
    reasons.push(`Request targets are built at run time and could not be resolved in: ${impact.unresolvedDataModules.join(', ')}.`);
    openQuestions.push('Which endpoints do the changed modules request at run time?');
  }
  if (modelOutput) {
    level = atLeast(level, modelOutput.uncertainty.level);
    for (const reason of modelOutput.uncertainty.reasons) if (!reasons.includes(reason)) reasons.push(reason);
    for (const question of modelOutput.uncertainty.openQuestions) if (!openQuestions.includes(question)) openQuestions.push(question);
  }

  const routeCount = impact.affectedRoutes.length;
  const summary =
    modelOutput?.summary.trim() ||
    `${pr.title.trim() || `Pull request #${pr.number}`}: ${impact.appFilesChanged} application file${impact.appFilesChanged === 1 ? '' : 's'} changed, ${routeCount} route${routeCount === 1 ? '' : 's'} affected.`;

  return IntentRecord.parse({
    summary,
    items,
    affectedRoutes,
    affectedComponents: impact.affectedComponents,
    ...(impact.changeScope ? { changeScope: impact.changeScope } : {}),
    dataDependencies: impact.dataDependencies,
    navigation: impact.navigation,
    uncertainty: { level, reasons, openQuestions },
    suspiciousContent,
    inferredBy: modelOutput && input.model ? { model: input.model.model, promptVersion: input.model.promptVersion } : { model: null, promptVersion: null },
  });
}
