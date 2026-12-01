import type { Box, DomNode, DomSnapshot, RepoConfig } from '@yomorai/schemas';
import { looksRandom, selectorFor } from '@yomorai/analysis-dom';
import { compileSelector } from './selector.ts';

type VisualConfig = RepoConfig['analysis']['visual'];

export interface MaskedRegion {
  selector: string;
  reason: string;
  /** CSS pixels. */
  box: Box;
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const TIME_PATTERNS: [RegExp, string][] = [
  [/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?m\.?)?(?!\d)/i, 'clock time'],
  [/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?/, 'date'],
  [/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{1,2}\.\d{1,2}\.\d{4}\b/, 'date'],
  [new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, 'i'), 'date'],
  [new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}(?:\\s+\\d{4})?\\b`, 'i'), 'date'],
  [/\b(?:\d+|an?|a few|few)\s+(?:second|sec|minute|min|hour|hr|day|week|month|year)s?\s+ago\b/i, 'relative time'],
  [/\bin\s+(?:\d+|an?)\s+(?:second|minute|hour|day|week|month|year)s?\b/i, 'relative time'],
  [/\b(?:just now|moments? ago|yesterday at|today at)\b/i, 'relative time'],
];
/** Longer text is prose that happens to mention a time; masking it would hide real changes. */
const MAX_DYNAMIC_TEXT = 64;
const CAROUSEL_CLASSES = new Set(['carousel', 'swiper', 'slick-slider', 'splide', 'glide', 'embla']);

/** The built-in detectors' verdict for one node: the reason it is dynamic, or null. */
export function dynamicReason(node: DomNode): string | null {
  const tag = node.tag.toLowerCase();
  if (tag === 'time') return 'dynamic content: <time> element';
  if (tag === 'video') return 'dynamic content: video';
  if (tag === 'canvas') return 'dynamic content: canvas';
  if (tag === 'iframe') return 'dynamic content: embedded frame';
  const live = node.attrs['aria-live'];
  if (live !== undefined && live !== 'off') return 'dynamic content: live region (aria-live)';
  const id = node.attrs['id'] ?? '';
  const classes = (node.attrs['class'] ?? '').split(/\s+/);
  if (
    node.attrs['data-ad-slot'] !== undefined ||
    node.attrs['data-ad'] !== undefined ||
    (tag === 'ins' && classes.includes('adsbygoogle')) ||
    id.startsWith('google_ads') ||
    id.startsWith('div-gpt-ad')
  )
    return 'dynamic content: ad slot';
  if (node.attrs['aria-roledescription'] === 'carousel' || classes.some((c) => CAROUSEL_CLASSES.has(c))) return 'dynamic content: carousel';
  const text = node.text.trim();
  if (text !== '' && text.length <= MAX_DYNAMIC_TEXT) {
    for (const [pattern, what] of TIME_PATTERNS) if (pattern.test(text)) return `dynamic content: text looks like a ${what}`;
    if (!/\s/.test(text) && looksRandom(text)) return 'dynamic content: text looks like a generated identifier';
  }
  return null;
}

export interface MaskCollection {
  masked: MaskedRegion[];
  /** Masked nodes and all their descendants. */
  maskedNodeIds: Set<number>;
  unsupportedSelectors: string[];
}

/** VISUAL-002: the regions of one snapshot to leave out of the comparison, with reasons. */
export function collectMasks(dom: DomSnapshot, config: Pick<VisualConfig, 'masks' | 'dynamicDetectors'>): MaskCollection {
  const unsupportedSelectors: string[] = [];
  const rules: { matches: (n: DomNode) => boolean; selector: string; reason: string }[] = [];
  for (const mask of config.masks) {
    const matches = compileSelector(mask.selector);
    if (matches) rules.push({ matches, selector: mask.selector, reason: mask.reason });
    else unsupportedSelectors.push(mask.selector);
  }

  const masked: MaskedRegion[] = [];
  const own = new Set<number>();
  for (const node of dom.nodes) {
    const rule = rules.find((r) => r.matches(node));
    const reason = rule ? rule.reason : config.dynamicDetectors ? dynamicReason(node) : null;
    if (reason === null) continue;
    own.add(node.id);
    if (node.box && node.visible && node.box.width > 0 && node.box.height > 0) {
      masked.push({ selector: rule ? rule.selector : selectorFor(node), reason, box: node.box });
    }
  }

  const byId = new Map(dom.nodes.map((n) => [n.id, n]));
  const maskedNodeIds = new Set<number>();
  for (const node of dom.nodes) {
    let current: DomNode | undefined = node;
    let guard = 0;
    while (current && guard++ < 10_000) {
      if (own.has(current.id) || maskedNodeIds.has(current.id)) {
        maskedNodeIds.add(node.id);
        break;
      }
      current = current.parent === null ? undefined : byId.get(current.parent);
    }
  }
  return { masked, maskedNodeIds, unsupportedSelectors };
}
