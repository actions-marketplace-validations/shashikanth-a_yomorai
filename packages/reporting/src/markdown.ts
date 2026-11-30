/**
 * GH-003: the only way untrusted text reaches Markdown output. Everything that
 * comes from the pull request, the pages or a model goes through `md` (inline
 * text) or `code` (identifiers, selectors, paths).
 */
import { codeSpan, escapeMarkdown } from '@yomorai/security';

const ZERO_WIDTH = '\u200b';

/** Inline text. Tags, emphasis, links, mentions and auto-links are made inert. */
export function md(input: unknown, maxLength = 500): string {
  return escapeMarkdown(String(input ?? ''), maxLength).replace(/\b(ftp|mailto|xmpp|tel):/gi, '$1' + ZERO_WIDTH + ':');
}

/** A code span that cannot be closed from inside. Not for table cells: use `md` there. */
export function code(input: unknown, maxLength = 200): string {
  return codeSpan(String(input ?? ''), maxLength);
}

/** Model ids made of plain id characters are shown as they are; anything else is escaped. */
export function modelName(input: unknown): string {
  const s = String(input ?? '');
  return /^[A-Za-z0-9][A-Za-z0-9.:/-]{0,99}$/.test(s) && !s.includes('://') && !/www\./i.test(s) ? s : md(s, 100);
}

/** An http(s) URL safe to place inside `[text](url)`, or null. */
export function safeUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  try {
    const u = new URL(input);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    return u.href.replace(/[()[\]\\<>"'`\s]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  } catch {
    return null;
  }
}

/** A link whose text is ours and whose target was validated. */
export function link(text: string, url: string | null): string {
  return url ? `[${text}](${url})` : text;
}

export interface LinkOptions {
  /** Base URL of the dashboard, e.g. https://yomorai.example.com */
  dashboardUrl?: string | null;
  /** Direct URL of this review in the dashboard; derived from `dashboardUrl` when absent. */
  reviewUrl?: string | null;
}

/** URL of the review in the dashboard, or null when no URL was configured. */
export function reviewLink(reviewId: string, opts: LinkOptions): string | null {
  const direct = safeUrl(opts.reviewUrl);
  if (direct) return direct;
  const base = safeUrl(opts.dashboardUrl);
  if (!base) return null;
  return safeUrl(base.replace(/\/+$/, '') + '/reviews/' + encodeURIComponent(reviewId));
}

export function findingLink(reviewId: string, findingId: string, opts: LinkOptions): string | null {
  const review = reviewLink(reviewId, opts);
  return review ? safeUrl(review.split('#')[0] + '#finding-' + encodeURIComponent(findingId)) : null;
}
