import { describe, expect, it } from 'vitest';
import type { DomNode } from '@yomorai/schemas';
import { collectMasks, dynamicReason } from './masks.ts';
import { compileSelector } from './selector.ts';
import { snapshot } from '../../analysis-dom/src/testing.ts';

const node = (tag: string, attrs: Record<string, string> = {}, text = ''): DomNode => snapshot([{ tag, attrs, text }]).nodes[0]!;

describe('mask selectors', () => {
  it('[VISUAL-002] matches the documented selector subset against snapshot nodes', () => {
    const card = node('div', { id: 'promo', class: 'card wide', 'data-state': 'open', title: 'Spring sale' });
    for (const selector of [
      'div',
      '#promo',
      '.card',
      '.card.wide',
      '[data-state]',
      '[data-state=open]',
      '[data-state="open"]',
      'div.card[data-state=open]',
      'div#promo.wide',
      '*[title^="Spring"]',
      '[title$=sale]',
      '[title*="ing s"]',
      '[class~=wide]',
      'span, div.card',
    ]) {
      expect(compileSelector(selector)?.(card), selector).toBe(true);
    }
    for (const selector of ['span', '#other', '.narrow', '.card.narrow', '[data-state=closed]', 'section.card', '[hidden]']) {
      expect(compileSelector(selector)?.(card), selector).toBe(false);
    }
  });

  it('[VISUAL-002] rejects selectors outside the subset instead of guessing', () => {
    for (const selector of ['.card .title', 'ul > li', 'a:hover', 'div + p', '']) expect(compileSelector(selector), selector).toBeNull();
  });
});

describe('dynamic-content detectors', () => {
  it('[VISUAL-002] detects time, media, live regions, ad slots, carousels and generated text, each with a reason', () => {
    const dynamic: DomNode[] = [
      node('time', {}, 'whenever'),
      node('video'),
      node('canvas'),
      node('iframe'),
      node('div', { 'aria-live': 'polite' }),
      node('span', {}, 'Updated 10:42 AM'),
      node('span', {}, '2026-11-30'),
      node('span', {}, 'Nov 30, 2026'),
      node('span', {}, '3 minutes ago'),
      node('span', {}, 'just now'),
      node('code', {}, '3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f'),
      node('code', {}, '9f86d081884c7d65'),
      node('ins', { class: 'adsbygoogle' }),
      node('div', { class: 'hero carousel' }),
    ];
    for (const n of dynamic) expect(dynamicReason(n), `${n.tag} ${n.text}`).toMatch(/^dynamic content: /);
  });

  it('[VISUAL-002] leaves ordinary content alone', () => {
    const ordinary: DomNode[] = [
      node('p', {}, 'Add to cart'),
      node('span', {}, 'Version 1.2.34'),
      node('span', {}, '$12.50'),
      node('div', { 'aria-live': 'off' }),
      node('div', { id: 'promo-8f3a9c2d1e' }, 'Sale'),
      node('p', {}, 'Our office opens at 9:30 every weekday and we are happy to welcome visitors until late in the evening.'),
    ];
    for (const n of ordinary) expect(dynamicReason(n), `${n.tag} ${n.text}`).toBeNull();
  });

  it('[VISUAL-002] applies configured masks with their reason and only when detectors are on applies the built-in ones', () => {
    const dom = snapshot([
      { tag: 'body', path: 'body' },
      { tag: 'div', attrs: { class: 'ticker' }, path: 'body/div[1]' },
      { tag: 'time', text: '10:42', path: 'body/time[1]' },
    ]);
    const on = collectMasks(dom, {
      masks: [
        { selector: '.ticker', reason: 'stock ticker' },
        { selector: 'ul > li', reason: 'not supported' },
      ],
      dynamicDetectors: true,
    });
    expect(on.masked.map((m) => [m.selector, m.reason])).toEqual([
      ['.ticker', 'stock ticker'],
      ['body/time[1]', 'dynamic content: <time> element'],
    ]);
    expect(on.unsupportedSelectors).toEqual(['ul > li']);
    const off = collectMasks(dom, { masks: [], dynamicDetectors: false });
    expect(off.masked).toEqual([]);
  });
});
