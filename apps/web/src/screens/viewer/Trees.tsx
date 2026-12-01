import { useEffect, useMemo, useRef, useState } from 'react';
import type { AxeResult, AxTree, DomNode, DomSnapshot, FocusOrder } from '@yomorai/schemas';
import type { Box } from '../../lib/evidence.ts';

type Mark = 'same' | 'added' | 'removed' | 'changed';
const MARK: Record<Mark, { g: string; label: string; cls: string }> = {
  same: { g: ' ', label: 'unchanged', cls: '' },
  added: { g: '+', label: 'added in preview', cls: 'row-added' },
  removed: { g: '−', label: 'removed in preview', cls: 'row-removed' },
  changed: { g: '~', label: 'changed', cls: 'row-changed' },
};

interface Row<T> {
  key: string;
  depth: number;
  prod: T | null;
  prev: T | null;
  mark: Mark;
  changes: string[];
}

/** Rows of two trees aligned by key: preview order, with production-only nodes placed under their parent. */
function align<T>(prod: T[], prev: T[], keyOf: (n: T) => string, parentKey: (k: string) => string | null, depthOf: (n: T) => number, diff: (a: T, b: T) => string[]): Row<T>[] {
  const pm = new Map(prod.map((n) => [keyOf(n), n]));
  const vm = new Map(prev.map((n) => [keyOf(n), n]));
  const rows: Row<T>[] = prev.map((n) => {
    const k = keyOf(n);
    const p = pm.get(k) ?? null;
    const changes = p ? diff(p, n) : [];
    return { key: k, depth: depthOf(n), prod: p, prev: n, mark: !p ? 'added' : changes.length ? 'changed' : 'same', changes };
  });
  for (const n of prod) {
    const k = keyOf(n);
    if (vm.has(k)) continue;
    let pk = parentKey(k);
    let at = -1;
    while (pk !== null && at < 0) {
      at = rows.findIndex((r) => r.key === pk);
      if (at < 0) pk = parentKey(pk);
    }
    let insert = rows.length;
    if (at >= 0) {
      insert = at + 1;
      while (insert < rows.length && rows[insert]!.key.startsWith(pk + '/')) insert++;
    }
    rows.splice(insert, 0, { key: k, depth: depthOf(n), prod: n, prev: null, mark: 'removed', changes: [] });
  }
  return rows;
}

/** Changed rows plus every ancestor, so a change is always shown in context. */
function onlyChanged<T>(rows: Row<T>[], always: string | null): Row<T>[] {
  const keep = new Set<string>();
  for (const r of rows) {
    if (r.mark === 'same' && r.key !== always) continue;
    const parts = r.key.split('/');
    for (let i = 1; i <= parts.length; i++) keep.add(parts.slice(0, i).join('/'));
  }
  return rows.filter((r) => keep.has(r.key));
}

const round = (b: Box | null) => (b ? [b.x, b.y, b.width, b.height].map((n) => Math.round(n)).join(',') : '');

function domDiff(a: DomNode, b: DomNode): string[] {
  const out: string[] = [];
  if (a.text !== b.text) out.push('text');
  if (a.name !== b.name) out.push('name');
  if (a.role !== b.role) out.push('role');
  if (a.visible !== b.visible) out.push('visibility');
  if (round(a.box) !== round(b.box)) out.push('box');
  const keys = new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)]);
  for (const k of keys) if (a.attrs[k] !== b.attrs[k]) out.push('@' + k);
  const sk = new Set([...Object.keys(a.styles), ...Object.keys(b.styles)]);
  for (const k of sk) if (a.styles[k] !== b.styles[k]) out.push(k);
  return out;
}

function domLabel(n: DomNode): string {
  const id = n.attrs.id ? '#' + n.attrs.id : '';
  const testid = n.attrs['data-testid'] ? '[data-testid=' + n.attrs['data-testid'] + ']' : '';
  return '<' + n.tag + id + testid + '>' + (n.role ? ' ' + n.role : '') + (n.name ? ' “' + n.name + '”' : '') + (n.text ? ' ' + JSON.stringify(n.text.slice(0, 60)) : '');
}

function TreeTable<T>({
  rows,
  label,
  render,
  selected,
  onSelect,
  focusKey,
}: {
  rows: Row<T>[];
  label: string;
  render: (n: T) => string;
  selected: string | null;
  onSelect: (r: Row<T>) => void;
  focusKey: string | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusKey) return;
    const box = list.current;
    const el = box?.querySelector<HTMLElement>('[data-key="' + CSS.escape(focusKey) + '"]');
    // Scroll the tree only; the page stays where it is.
    if (box && el) box.scrollTop = el.offsetTop - box.offsetTop - box.clientHeight / 2;
  }, [focusKey, rows.length]);
  return (
    <div className="tree" role="group" aria-label={label}>
      <div className="tree-head" aria-hidden="true">
        <span />
        <span className="label">Production</span>
        <span className="label">Preview</span>
      </div>
      <div className="tree-body" ref={list}>
        {rows.map((r) => (
          <button
            key={r.key + r.mark}
            type="button"
            data-key={r.key}
            className={'tree-row ' + MARK[r.mark].cls + (selected === r.key ? ' selected' : '') + (focusKey === r.key ? ' focus-node' : '')}
            aria-pressed={selected === r.key}
            onClick={() => onSelect(r)}
          >
            <span className="tree-mark">
              <span aria-hidden="true">{MARK[r.mark].g}</span>
              <span className="sr-only">{MARK[r.mark].label}: </span>
            </span>
            <span className="tree-cell" style={{ paddingLeft: Math.min(r.depth, 24) * 10 }}>
              <span className="sr-only">production </span>
              {r.prod ? render(r.prod) : ''}
            </span>
            <span className="tree-cell" style={{ paddingLeft: Math.min(r.depth, 24) * 10 }}>
              <span className="sr-only">; preview </span>
              {r.prev ? render(r.prev) : ''}
              {r.changes.length > 0 && <span className="tree-changes">{r.changes.slice(0, 4).join(' ') + (r.changes.length > 4 ? ' …' : '')}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Legend({ rows }: { rows: Row<unknown>[] }) {
  const n = (m: Mark) => rows.filter((r) => r.mark === m).length;
  return (
    <p className="tree-legend small">
      <span className="row-added-text">+ added {n('added')}</span>
      <span className="row-removed-text">− removed {n('removed')}</span>
      <span className="row-changed-text">~ changed {n('changed')}</span>
    </p>
  );
}

export function DomTab({
  prod,
  prev,
  selector,
  onHighlight,
}: {
  prod: DomSnapshot | undefined;
  prev: DomSnapshot | undefined;
  selector: string | null;
  onHighlight: (h: { box: Box; env: 'production' | 'preview' } | null) => void;
}) {
  const [changesOnly, setChangesOnly] = useState(true);
  const [selected, setSelected] = useState<string | null>(selector);
  const rows = useMemo(() => {
    if (!prod || !prev) return [];
    const parent = (k: string) => (k.includes('/') ? k.slice(0, k.lastIndexOf('/')) : null);
    return align(
      prod.nodes,
      prev.nodes,
      (n) => n.path,
      parent,
      (n) => n.depth,
      domDiff,
    );
  }, [prod, prev]);
  if (!prod || !prev) return <p className="muted">DOM snapshots for this checkpoint are not available.</p>;
  const shown = changesOnly ? onlyChanged(rows, selector) : rows;
  const sel = rows.find((r) => r.key === selected) ?? null;
  return (
    <div className="stack" data-testid="dom-tab">
      <div className="tab-tools">
        <Legend rows={rows as Row<unknown>[]} />
        <label className="check">
          <input type="checkbox" checked={changesOnly} onChange={(e) => setChangesOnly(e.target.checked)} />
          <span>Changes only</span>
        </label>
      </div>
      {(prod.truncated || prev.truncated) && <p className="small tone-caution">A snapshot was truncated at capture; nodes past the limit are not shown.</p>}
      <TreeTable
        rows={shown}
        label="DOM tree, production and preview"
        render={domLabel}
        selected={selected}
        focusKey={selector}
        onSelect={(r) => {
          setSelected(r.key);
          const env = r.prev?.box ? 'preview' : 'production';
          const box = (r.prev?.box ?? r.prod?.box) || null;
          onHighlight(box ? { box, env } : null);
        }}
      />
      {sel && (
        <div className="node-detail">
          <p className="mono small break">{sel.key}</p>
          {sel.changes.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Property</th>
                  <th scope="col">Production</th>
                  <th scope="col">Preview</th>
                </tr>
              </thead>
              <tbody>
                {sel.changes.map((c) => {
                  const get = (n: DomNode | null) =>
                    !n
                      ? '—'
                      : c === 'box'
                        ? round(n.box)
                        : c.startsWith('@')
                          ? (n.attrs[c.slice(1)] ?? '—')
                          : c in n.styles
                            ? n.styles[c]
                            : String((n as unknown as Record<string, unknown>)[c === 'visibility' ? 'visible' : c] ?? '—');
                  return (
                    <tr key={c}>
                      <td className="mono">{c}</td>
                      <td className="mono break">{get(sel.prod)}</td>
                      <td className="mono break">{get(sel.prev)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

interface AxRowNode {
  key: string;
  depth: number;
  role: string;
  name: string;
  states: string[];
  focusable: boolean;
  domId: number | null;
}

function axRows(tree: AxTree): AxRowNode[] {
  const children = new Map<string | null, AxTree['nodes']>();
  for (const n of tree.nodes) {
    const list = children.get(n.parent) ?? [];
    list.push(n);
    children.set(n.parent, list);
  }
  const ids = new Set(tree.nodes.map((n) => n.id));
  const out: AxRowNode[] = [];
  const walk = (parent: string | null, prefix: string, depth: number) => {
    const counts = new Map<string, number>();
    for (const n of children.get(parent) ?? []) {
      const base = n.role + ':' + n.name;
      const i = counts.get(base) ?? 0;
      counts.set(base, i + 1);
      const key = prefix + '/' + base.replace(/\//g, '∕') + '#' + i;
      out.push({ key, depth, role: n.role, name: n.name, states: n.states, focusable: n.focusable, domId: n.domId });
      walk(n.id, key, depth + 1);
    }
  };
  walk(null, '', 0);
  // Orphans whose parent is not in the tree.
  for (const n of tree.nodes) if (n.parent !== null && !ids.has(n.parent)) walk(n.parent, '/?', 0);
  return out;
}

export function AccessibilityTab({
  prodAx,
  prevAx,
  prodAxe,
  prevAxe,
  prodFocus,
  prevFocus,
  domPrev,
  onHighlight,
}: {
  prodAx: AxTree | undefined;
  prevAx: AxTree | undefined;
  prodAxe: AxeResult | undefined;
  prevAxe: AxeResult | undefined;
  prodFocus: FocusOrder | undefined;
  prevFocus: FocusOrder | undefined;
  domPrev: DomSnapshot | undefined;
  onHighlight: (h: { box: Box; env: 'production' | 'preview' } | null) => void;
}) {
  const [changesOnly, setChangesOnly] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const rows = useMemo(() => {
    if (!prodAx || !prevAx) return [];
    const parent = (k: string) => (k.lastIndexOf('/') > 0 ? k.slice(0, k.lastIndexOf('/')) : null);
    return align(
      axRows(prodAx),
      axRows(prevAx),
      (n) => n.key,
      parent,
      (n) => n.depth,
      (a, b) => [...(a.states.join() !== b.states.join() ? ['states'] : []), ...(a.focusable !== b.focusable ? ['focusable'] : [])],
    );
  }, [prodAx, prevAx]);
  const violations = useMemo(() => {
    const key = (id: string, target: string) => id + ' ' + target;
    const flat = (r: AxeResult | undefined) => (r ? r.violations.flatMap((v) => v.nodes.map((n) => ({ id: v.id, impact: v.impact, help: v.help, target: n.target, summary: n.failureSummary }))) : []);
    const p = flat(prodAxe);
    const v = flat(prevAxe);
    const pk = new Set(p.map((x) => key(x.id, x.target)));
    const vk = new Set(v.map((x) => key(x.id, x.target)));
    return [...v.map((x) => ({ ...x, state: pk.has(key(x.id, x.target)) ? 'both' : 'introduced' })), ...p.filter((x) => !vk.has(key(x.id, x.target))).map((x) => ({ ...x, state: 'resolved' }))];
  }, [prodAxe, prevAxe]);
  const shown = changesOnly ? onlyChanged(rows, null) : rows;
  return (
    <div className="stack-lg" data-testid="a11y-tab">
      <section className="stack">
        <h3 className="section-title">
          <span>axe-core</span>
          <span className="mono" style={{ textTransform: 'none', letterSpacing: 0 }}>
            {prevAxe ? prevAxe.engine + ' · ' + prevAxe.passes + ' passes in preview' : 'not captured'}
          </span>
        </h3>
        {violations.length === 0 ? (
          <p className="muted small">No violations in either environment{prodAxe && prevAxe ? '' : ' that were captured'}.</p>
        ) : (
          <ul className="violation-list">
            {violations.map((v, i) => (
              <li key={i} className="violation">
                <div className="violation-top">
                  <span>
                    <code>{v.id}</code> <span className={'mono small ' + (v.impact === 'serious' || v.impact === 'critical' ? 'tone-signal' : 'muted')}>{v.impact ?? 'impact unknown'}</span>
                  </span>
                  <span className={'tag' + (v.state === 'introduced' ? ' signal' : v.state === 'resolved' ? ' intended' : '')}>
                    {v.state === 'introduced' ? 'new in preview' : v.state === 'resolved' ? 'resolved in preview' : 'in both'}
                  </span>
                </div>
                <span className="mono small break">{v.target}</span>
                <span className="muted small">{v.help}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="stack">
        <h3 className="section-title">
          <span>Accessibility tree</span>
        </h3>
        {!prodAx || !prevAx ? (
          <p className="muted small">Accessibility trees for this checkpoint are not available.</p>
        ) : (
          <>
            <div className="tab-tools">
              <Legend rows={rows as Row<unknown>[]} />
              <label className="check">
                <input type="checkbox" checked={changesOnly} onChange={(e) => setChangesOnly(e.target.checked)} />
                <span>Changes only</span>
              </label>
            </div>
            <TreeTable
              rows={shown}
              label="Accessibility tree, production and preview"
              render={(n) => n.role + (n.name ? ' “' + n.name + '”' : n.focusable ? ' (no name)' : '') + (n.states.length ? ' [' + n.states.join(', ') + ']' : '')}
              selected={selected}
              focusKey={null}
              onSelect={(r) => {
                setSelected(r.key);
                const domId = (r.prev ?? r.prod)?.domId ?? null;
                const node = domId !== null ? domPrev?.nodes.find((n) => n.id === domId) : null;
                onHighlight(node?.box ? { box: node.box, env: 'preview' } : null);
              }}
            />
          </>
        )}
      </section>
      <section className="stack">
        <h3 className="section-title">
          <span>Focus order</span>
        </h3>
        {!prodFocus || !prevFocus ? (
          <p className="muted small">Focus order was not captured at this checkpoint.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Production</th>
                <th scope="col">Preview</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: Math.max(prodFocus.stops.length, prevFocus.stops.length) }, (_, i) => {
                const a = prodFocus.stops[i];
                const b = prevFocus.stops[i];
                const differs = (a?.path ?? '') !== (b?.path ?? '') || (a?.name ?? '') !== (b?.name ?? '');
                return (
                  <tr key={i} className={differs ? 'row-changed' : ''}>
                    <td className="mono">{i + 1}</td>
                    <td className="small">{a ? a.role + ' “' + a.name + '”' : '—'}</td>
                    <td className="small">{b ? b.role + ' “' + b.name + '”' : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
