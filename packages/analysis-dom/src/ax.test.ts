import { describe, expect, it } from 'vitest';
import { Observation } from '@yomorai/schemas';
import type { AxeResult } from '@yomorai/schemas';
import { compareAxTree, compareFocusOrder } from './ax.ts';
import { compareAxe } from './axe.ts';
import { CONTEXT, EVIDENCE, axTree, focusOrder } from './testing.ts';

const common = { context: CONTEXT, evidence: EVIDENCE, idPrefix: 'ax' };

describe('compareAxTree', () => {
  it('[DOM-002] reports a lost accessible name with both tree nodes', () => {
    const production = axTree([
      { id: '1', role: 'RootWebArea', name: 'Shop' },
      { id: '2', role: 'button', name: 'Close dialog', focusable: true },
    ]);
    const preview = axTree([
      { id: 'a', role: 'RootWebArea', name: 'Shop' },
      { id: 'b', role: 'button', name: '', focusable: true },
    ]);
    const r = compareAxTree({ production, preview, ...common });
    expect(r.observations.map((o) => o.kind)).toEqual(['broken_accessible_name']);
    const o = r.observations[0]!;
    expect(o.deterministicFailure).toBe(true);
    expect(o.category).toBe('accessibility');
    expect(o.facts.production).toMatchObject({ id: '2', name: 'Close dialog' });
    expect(o.facts.preview).toMatchObject({ id: 'b', name: '' });
    expect(Observation.parse(o)).toEqual(o);
  });

  it('[DOM-002] pairs nodes through matched DOM elements when the pairing is given', () => {
    const production = axTree([
      { id: '1', role: 'main' },
      { id: '2', role: 'button', name: 'Save', domId: 7 },
      { id: '3', role: 'button', name: 'Cancel', domId: 8 },
    ]);
    // Preview lists the buttons in the other order and renames one.
    const preview = axTree([
      { id: '1', role: 'main' },
      { id: '2', role: 'button', name: 'Cancel', domId: 21 },
      { id: '3', role: 'button', name: 'Store', domId: 20 },
    ]);
    const r = compareAxTree({
      production,
      preview,
      domPairs: [
        [7, 20],
        [8, 21],
      ],
      ...common,
    });
    expect(r.observations.map((o) => [o.kind, o.facts.name])).toEqual([['accessible_name_change', { production: 'Save', preview: 'Store' }]]);
    expect(r.observations[0]!.deterministicFailure).toBe(false);
  });

  it('[DOM-002] reports a form control that lost its label', () => {
    const production = axTree([
      { id: '1', role: 'form' },
      { id: '2', role: 'textbox', name: 'Email' },
    ]);
    const preview = axTree([
      { id: '1', role: 'form' },
      { id: '2', role: 'textbox', name: '' },
    ]);
    expect(compareAxTree({ production, preview, ...common }).observations.map((o) => o.kind)).toEqual(['missing_label']);
  });

  it('[DOM-002] reports role, focusability and state changes', () => {
    const production = axTree([
      { id: '1', role: 'main' },
      { id: '2', role: 'button', name: 'Menu', focusable: true, states: ['expanded'] },
    ]);
    const preview = axTree([
      { id: '1', role: 'main' },
      { id: '2', role: 'link', name: 'Menu', focusable: false, states: ['disabled'] },
    ]);
    const r = compareAxTree({ production, preview, domPairs: [], ...common });
    // Role and name differ, so only the tree position can pair these; the role is part of that position.
    expect(r.observations).toEqual([]);
    const paired = compareAxTree({
      production: { nodes: production.nodes.map((n) => ({ ...n, domId: n.id === '2' ? 5 : null })) },
      preview: { nodes: preview.nodes.map((n) => ({ ...n, domId: n.id === '2' ? 9 : null })) },
      domPairs: [[5, 9]],
      ...common,
    });
    expect(paired.observations.map((o) => o.kind)).toEqual(['focusability_change', 'role_change', 'state_change']);
    expect(paired.observations[2]!.facts).toMatchObject({ removedStates: ['expanded'], addedStates: ['disabled'] });
  });

  it('[CLASS-004] returns a gap and no observation when a tree is missing', () => {
    const r = compareAxTree({ production: null, preview: axTree([{ id: '1', role: 'main' }]), ...common });
    expect(r).toEqual({ observations: [], gaps: [{ kind: 'ax_tree', environment: 'production', reason: expect.any(String) }] });
  });
});

describe('compareFocusOrder', () => {
  const production = focusOrder([
    ['link', 'Home'],
    ['link', 'Products'],
    ['button', 'Search'],
    ['link', 'Cart'],
  ]);

  it('[DOM-002] reports nothing when the order is unchanged', () => {
    expect(compareFocusOrder({ production, preview: production, ...common }).observations).toEqual([]);
  });

  it('[DOM-002] reports the first divergence of a changed focus order', () => {
    const preview = focusOrder([
      ['link', 'Home'],
      ['button', 'Search'],
      ['link', 'Products'],
      ['link', 'Cart'],
    ]);
    const r = compareFocusOrder({ production, preview, ...common });
    expect(r.observations.map((o) => o.kind)).toEqual(['focus_order_change']);
    expect(r.observations[0]!.facts).toMatchObject({
      firstDivergence: 1,
      before: ['link "Products"', 'button "Search"', 'link "Cart"'],
      after: ['button "Search"', 'link "Products"', 'link "Cart"'],
    });
  });

  it('[DOM-002] reports a removed focus stop without calling the rest reordered', () => {
    const preview = focusOrder([
      ['link', 'Home'],
      ['button', 'Search'],
      ['link', 'Cart'],
    ]);
    const r = compareFocusOrder({ production, preview, ...common });
    expect(r.observations.map((o) => o.kind)).toEqual(['focus_stop_removed']);
    expect(r.observations[0]!.facts.stop).toMatchObject({ name: 'Products' });
  });

  it('[CLASS-004] does not claim removed stops when the preview walk was truncated', () => {
    const r = compareFocusOrder({ production, preview: focusOrder([['link', 'Home']], true), ...common });
    expect(r.observations).toEqual([]);
    expect(r.gaps).toHaveLength(1);
  });
});

describe('compareAxe', () => {
  const violation = (id: string, impact: 'minor' | 'moderate' | 'serious' | 'critical', targets: string[]) => ({
    id,
    impact,
    help: `${id} help`,
    helpUrl: `https://example.com/rules/${id}`,
    nodes: targets.map((target) => ({ target, html: '<x>', failureSummary: '' })),
  });
  const result = (violations: AxeResult['violations']): AxeResult => ({ engine: 'axe-core 4.14.1', violations, incomplete: 0, passes: 10 });

  it('[DOM-003] separates new, resolved and persisting violations by rule and target', () => {
    const production = result([violation('image-alt', 'critical', ['img.hero']), violation('label', 'serious', ['#email'])]);
    const preview = result([violation('label', 'serious', ['#email']), violation('color-contrast', 'serious', ['.price', '.note']), violation('region', 'moderate', ['main'])]);
    const r = compareAxe({ production, preview, ...common });
    expect(r.newViolations.map((v) => `${v.ruleId} ${v.target}`)).toEqual(['color-contrast .note', 'color-contrast .price', 'region main']);
    expect(r.resolvedViolations.map((v) => v.ruleId)).toEqual(['image-alt']);
    expect(r.persistingViolations.map((v) => v.ruleId)).toEqual(['label']);
    expect(r.observations.map((o) => [o.kind, o.severityHint, o.deterministicFailure])).toEqual([
      ['axe_violation', 'high', true],
      ['axe_violation', 'high', true],
      ['axe_violation', 'medium', true],
      ['axe_violation_resolved', 'info', false],
    ]);
    expect(r.observations[0]!.facts).toMatchObject({
      ruleId: 'color-contrast',
      impact: 'serious',
      target: '.note',
      help: 'color-contrast help',
      helpUrl: 'https://example.com/rules/color-contrast',
    });
    for (const o of r.observations) expect(Observation.parse(o)).toEqual(o);
  });

  it('[CLASS-004] returns a gap and no observation when an audit is missing', () => {
    const r = compareAxe({ production: result([violation('label', 'serious', ['#email'])]), preview: null, ...common });
    expect(r.observations).toEqual([]);
    expect(r.resolvedViolations).toEqual([]);
    expect(r.gaps).toEqual([{ kind: 'axe', environment: 'preview', reason: expect.any(String) }]);
  });
});
