import { collectMasks, compileSelector } from '@yomorai/analysis-visual';
import type { Box, DomNode, DomSnapshot, RepoConfig } from '@yomorai/schemas';
import { REDACTED, type Redactor } from '@yomorai/security';

/**
 * MODEL-008: the regions of a page image that must never reach a model: configured masks, elements
 * matching the redaction selectors, and every element whose text, accessible name or attribute values the
 * redactor finds a secret in (or a configured sensitive pattern matches). Returns null when they cannot
 * be determined (no DOM snapshot, a truncated one, an unsupported selector): such an image is not sent.
 */
export function sensitiveBoxes(dom: DomSnapshot | null, config: Pick<RepoConfig, 'analysis' | 'models'>, redactor: Redactor): Box[] | null {
  if (!dom || dom.truncated) return null;
  const masks = collectMasks(dom, { masks: config.analysis.visual.masks, dynamicDetectors: false });
  if (masks.unsupportedSelectors.length) return null;
  const selectors = config.models.redaction.selectors.map((s) => compileSelector(s));
  if (selectors.some((m) => m === null)) return null;
  const patterns: RegExp[] = [];
  for (const p of config.models.redaction.patterns) {
    try {
      patterns.push(new RegExp(p, 'i'));
    } catch {
      return null;
    }
  }
  // Stored DOM snapshots were already redacted (STORE-002), so the redaction marker itself marks a secret.
  const sensitive = (text: string | null | undefined) => {
    if (!text) return false;
    return text.includes(REDACTED) || redactor.containsSecret(text) || redactor.redact(text) !== text || patterns.some((re) => re.test(text));
  };
  const boxes: Box[] = masks.masked.map((m) => m.box);
  const byId = new Map(dom.nodes.map((n) => [n.id, n]));
  const flagged = new Set<number>();
  for (const n of dom.nodes) {
    const hit = selectors.some((m) => m!(n)) || sensitive(n.text) || sensitive(n.name) || Object.values(n.attrs).some((v) => sensitive(v));
    if (hit) flagged.add(n.id);
  }
  for (const id of flagged) {
    const n = byId.get(id)!;
    const box = visibleBox(n);
    // Text whose element has no box of its own is covered by the nearest ancestor that has one.
    if (box) boxes.push(box);
    else {
      let p = n.parent === null ? undefined : byId.get(n.parent);
      while (p && !visibleBox(p)) p = p.parent === null ? undefined : byId.get(p.parent);
      if (!p) return null;
      boxes.push(visibleBox(p)!);
    }
  }
  return boxes;
}

const visibleBox = (n: DomNode): Box | null => (n.box && n.box.width > 0 && n.box.height > 0 ? n.box : null);
