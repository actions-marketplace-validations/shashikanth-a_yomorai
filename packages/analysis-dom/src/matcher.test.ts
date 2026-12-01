import { describe, expect, it } from 'vitest';
import { isDataOnlyTextChange, looksRandom, matchNodes, selectorFor } from './matcher.ts';
import { snapshot } from './testing.ts';

describe('matchNodes', () => {
  it('[DOM-001] matches by test id, then id, then role and name, before position', () => {
    const production = snapshot([
      { tag: 'body' },
      { tag: 'button', attrs: { 'data-testid': 'pay' }, path: 'body/button[1]' },
      { tag: 'div', attrs: { id: 'summary' }, path: 'body/div[1]' },
      { tag: 'a', role: 'link', name: 'Help', path: 'body/a[1]' },
      { tag: 'p', path: 'body/p[1]' },
    ]);
    // Same elements in a different order and at different paths, plus one new element.
    const preview = snapshot([
      { tag: 'body' },
      { tag: 'a', role: 'link', name: 'Help', path: 'body/div[1]/a[1]' },
      { tag: 'div', attrs: { id: 'summary' }, path: 'body/div[2]' },
      { tag: 'button', attrs: { 'data-testid': 'pay' }, path: 'body/div[2]/button[1]' },
      { tag: 'p', path: 'body/p[1]' },
      { tag: 'span', path: 'body/span[1]' },
    ]);
    const m = matchNodes(production, preview);
    expect(m.pairs).toEqual([
      [0, 0],
      [1, 3],
      [2, 2],
      [3, 1],
      [4, 4],
    ]);
    expect(m.onlyProduction).toEqual([]);
    expect(m.onlyPreview).toEqual([5]);
  });

  it('[DOM-001] never matches a node twice and gives the same answer every time', () => {
    const item = (path: string) => ({ tag: 'button', role: 'button', name: 'Add to cart', path });
    const production = snapshot([{ tag: 'body' }, item('body/li[1]/button[1]'), item('body/li[2]/button[1]'), item('body/li[3]/button[1]')]);
    const preview = snapshot([{ tag: 'body' }, item('body/li[1]/button[1]'), item('body/li[3]/button[1]')]);
    const m = matchNodes(production, preview);
    // The like-named button that kept its path stays paired with itself.
    expect(m.pairs).toEqual([
      [0, 0],
      [1, 1],
      [3, 2],
    ]);
    expect(m.onlyProduction).toEqual([2]);
    expect(new Set(m.pairs.map((p) => p[1])).size).toBe(m.pairs.length);
    expect(matchNodes(production, preview)).toEqual(m);
  });

  it('[DOM-001] does not use generated ids as match keys', () => {
    expect(looksRandom('radix-8f3a9c2d1e')).toBe(true);
    expect(looksRandom('3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f')).toBe(true);
    expect(looksRandom('checkout-summary')).toBe(false);
    expect(looksRandom('section-2024')).toBe(false);
    const production = snapshot([{ tag: 'body' }, { tag: 'div', attrs: { id: 'x-8f3a9c2d1e' }, path: 'body/div[1]' }]);
    const preview = snapshot([{ tag: 'body' }, { tag: 'div', attrs: { id: 'x-77aa01bc9d' }, path: 'body/div[1]' }]);
    expect(matchNodes(production, preview).pairs).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(selectorFor(preview.nodes[1]!)).toBe('body/div[1]');
  });

  it('[CLASS-009] recognises a text-only difference under identical structure', () => {
    const a = snapshot([{ tag: 'span', attrs: { class: 'user' }, text: 'Alice' }]).nodes[0]!;
    const same = { ...a, text: 'Bob' };
    expect(isDataOnlyTextChange(a, same)).toBe(true);
    expect(isDataOnlyTextChange(a, { ...same, attrs: { class: 'user admin' } })).toBe(false);
    expect(isDataOnlyTextChange(a, { ...same, box: { x: 0, y: 0, width: 260, height: 40 } })).toBe(false);
    expect(isDataOnlyTextChange(a, { ...a })).toBe(false);
  });
});
