import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { Box, Region } from '../lib/evidence.ts';

export type StageMode = 'side' | 'swipe' | 'onion' | 'diff';
export const MODES: { id: StageMode; label: string; key: string }[] = [
  { id: 'side', label: 'Side by side', key: '1' },
  { id: 'swipe', label: 'Swipe', key: '2' },
  { id: 'onion', label: 'Onion skin', key: '3' },
  { id: 'diff', label: 'Diff overlay', key: '4' },
];

export interface Capture {
  url: string;
  label: string;
}
export interface MaskedBox {
  box: Box;
  reason: string;
}
export interface StageHandle {
  zoom: (factor: number) => void;
  fit: () => void;
  focusBox: (box: Box) => void;
  pan: (dx: number, dy: number) => void;
}

interface View {
  s: number;
  x: number;
  y: number;
}

const MIN = 0.05;
const MAX = 8;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function useSize(ref: React.RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function useImage(url: string | null): { w: number; h: number; img: HTMLImageElement | null } {
  const [state, set] = useState<{ w: number; h: number; img: HTMLImageElement | null }>({ w: 0, h: 0, img: null });
  useEffect(() => {
    if (!url) return;
    const img = new Image();
    img.onload = () => set({ w: img.naturalWidth, h: img.naturalHeight, img });
    img.src = url;
  }, [url]);
  return state;
}

/**
 * Re-thresholds the stored diff mask: a flagged pixel is shown only when the
 * two captures differ there by at least `tolerance` (0–1, largest channel
 * difference). At 0 the stored mask is shown exactly as the analysis made it.
 */
function useThresholdedMask(
  mask: HTMLImageElement | null,
  a: HTMLImageElement | null,
  b: HTMLImageElement | null,
  tolerance: number,
  colour: string,
): { url: string | null; shown: number; total: number } {
  const [data, setData] = useState<{ m: ImageData; a: ImageData | null; b: ImageData | null } | null>(null);
  const [out, setOut] = useState<{ url: string | null; shown: number; total: number }>({ url: null, shown: 0, total: 0 });
  useEffect(() => {
    if (!mask) return;
    const read = (img: HTMLImageElement | null, w: number, h: number) => {
      if (!img) return null;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, w, h);
    };
    const w = mask.naturalWidth;
    const h = mask.naturalHeight;
    setData({ m: read(mask, w, h)!, a: read(a, w, h), b: read(b, w, h) });
  }, [mask, a, b]);
  useEffect(() => {
    if (!data) return;
    const { m, a, b } = data;
    const probe = document.createElement('canvas').getContext('2d')!;
    probe.fillStyle = colour;
    const hex = probe.fillStyle as string;
    const rgb = /^#([0-9a-f]{6})$/i.test(hex) ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : [255, 74, 28];
    const img = new ImageData(m.width, m.height);
    let shown = 0;
    let total = 0;
    for (let p = 0; p < m.data.length; p += 4) {
      if (m.data[p + 3] === 0) continue;
      total++;
      let delta = 1;
      if (tolerance > 0 && a && b) {
        delta = Math.max(Math.abs(a.data[p]! - b.data[p]!), Math.abs(a.data[p + 1]! - b.data[p + 1]!), Math.abs(a.data[p + 2]! - b.data[p + 2]!)) / 255;
      }
      if (delta < tolerance) continue;
      shown++;
      img.data[p] = rgb[0]!;
      img.data[p + 1] = rgb[1]!;
      img.data[p + 2] = rgb[2]!;
      img.data[p + 3] = 235;
    }
    const c = document.createElement('canvas');
    c.width = m.width;
    c.height = m.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
    let cancelled = false;
    c.toBlob((blob) => {
      if (cancelled || !blob) return;
      const url = URL.createObjectURL(blob);
      setOut((prev) => {
        if (prev.url) URL.revokeObjectURL(prev.url);
        return { url, shown, total };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [data, tolerance, colour]);
  return out;
}

export function Stage({
  production,
  preview,
  mask,
  cssWidth,
  regions,
  activeRegion,
  masked,
  highlight,
  mode,
  swapped,
  handle,
  onZoomChange,
  narrow,
  initialBox,
}: {
  production: Capture;
  preview: Capture;
  mask: string | null;
  /** Width of the captured viewport in CSS pixels; image pixels per CSS pixel follow from it. */
  cssWidth: number | null;
  regions: Region[];
  activeRegion: number;
  masked: MaskedBox[];
  highlight: { box: Box; env: 'production' | 'preview' } | null;
  mode: StageMode;
  swapped: boolean;
  handle: Ref<StageHandle>;
  onZoomChange?: (s: number) => void;
  narrow: boolean;
  /** Where to look first, in CSS pixels. */
  initialBox: Box | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const size = useSize(wrap);
  const prod = useImage(production.url);
  const prev = useImage(preview.url);
  const maskImg = useImage(mask);
  const [view, setView] = useState<View>({ s: 0, x: 0, y: 0 });
  const [swipe, setSwipe] = useState(0.5);
  const [opacity, setOpacity] = useState(0.5);
  const [tolerance, setTolerance] = useState(0);
  const colour = getComputedStyle(document.documentElement).getPropertyValue('--signal').trim() || '#FF4A1C';
  const diff = useThresholdedMask(mode === 'diff' ? maskImg.img : null, prod.img, prev.img, tolerance, colour);

  const side = mode === 'side';
  const stacked = side && narrow;
  const paneW = side && !stacked ? (size.w - 1) / 2 : size.w;
  const paneH = stacked ? (size.h - 1) / 2 : size.h;
  const imgW = Math.max(prod.w, prev.w) || 1;
  const scale = cssWidth && prev.w ? prev.w / cssWidth : 1;

  const fitView = useCallback((): View => ({ s: paneW > 0 ? paneW / imgW : 1, x: 0, y: 0 }), [paneW, imgW]);
  const setClamped = useCallback((v: View) => setView({ s: clamp(v.s, MIN, MAX), x: v.x, y: v.y }), []);
  // First view: the finding's region, large; otherwise the whole capture.
  const initial = useRef(initialBox);
  useEffect(() => {
    if (view.s !== 0 || paneW <= 0 || prod.w === 0 || prev.w === 0) return;
    const box = initial.current;
    if (box) {
      const sc = cssWidth && prev.w ? prev.w / cssWidth : 1;
      const b = { x: box.x * sc, y: box.y * sc, w: box.width * sc, h: box.height * sc };
      const s = clamp(Math.min((paneW * 0.7) / Math.max(b.w, 1), (paneH * 0.5) / Math.max(b.h, 1), 1.5), paneW / imgW, MAX);
      setView({ s, x: Math.min(0, paneW / 2 - (b.x + b.w / 2) * s), y: Math.min(0, paneH / 2 - (b.y + b.h / 2) * s) });
    } else setView(fitView());
  }, [view.s, paneW, paneH, prod.w, prev.w, fitView, cssWidth, imgW]);
  // When the panes change size (a mode change, a resize), keep the same zoom and the same point at the centre.
  const lastPane = useRef({ w: 0, h: 0 });
  useEffect(() => {
    const old = lastPane.current;
    lastPane.current = { w: paneW, h: paneH };
    if (old.w <= 0 || paneW <= 0 || (old.w === paneW && old.h === paneH)) return;
    setView((v) => {
      if (v.s === 0) return v;
      const cx = (old.w / 2 - v.x) / v.s;
      const cy = (old.h / 2 - v.y) / v.s;
      return { s: v.s, x: paneW / 2 - cx * v.s, y: paneH / 2 - cy * v.s };
    });
  }, [paneW, paneH]);
  useEffect(() => {
    if (view.s > 0) onZoomChange?.(view.s);
  }, [view.s, onZoomChange]);

  const zoomAt = useCallback(
    (factor: number, cx = paneW / 2, cy = paneH / 2) => {
      setView((v) => {
        const s = clamp(v.s * factor, MIN, MAX);
        const k = s / v.s;
        return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      });
    },
    [paneW, paneH],
  );
  const focusBox = useCallback(
    (box: Box) => {
      const b = { x: box.x * scale, y: box.y * scale, w: box.width * scale, h: box.height * scale };
      const s = clamp(Math.min((paneW * 0.6) / Math.max(b.w, 1), (paneH * 0.6) / Math.max(b.h, 1), 4), MIN, MAX);
      setClamped({ s, x: paneW / 2 - (b.x + b.w / 2) * s, y: paneH / 2 - (b.y + b.h / 2) * s });
    },
    [scale, paneW, paneH, setClamped],
  );
  useImperativeHandle(handle, () => ({
    zoom: (f) => zoomAt(f),
    fit: () => setView(fitView()),
    focusBox,
    pan: (dx, dy) => setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy })),
  }));

  // Wheel: pan; with Ctrl or ⌘ (and trackpad pinch), zoom at the pointer.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const pane = (e.target as HTMLElement).closest('.pane') ?? el;
      const r = pane.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const drag = useRef<{ id: number; x: number; y: number; vx: number; vy: number; kind: 'pan' | 'swipe' } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const kind = (e.target as HTMLElement).closest('[data-swipe-handle]') ? 'swipe' : 'pan';
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, kind };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (d.kind === 'swipe') {
      const r = wrap.current!.getBoundingClientRect();
      setSwipe(clamp((e.clientX - r.left) / r.width, 0, 1));
    } else {
      setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  const transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.s + ')';
  const [first, second] = swapped ? [preview, production] : [production, preview];
  const firstEnv = swapped ? 'preview' : 'production';
  const secondEnv = swapped ? 'production' : 'preview';
  const sw = 1.5 / (view.s || 1);

  const overlay = (env: 'production' | 'preview' | 'both') => (
    <svg className="overlay" width={imgW} height={Math.max(prod.h, prev.h) || 1} aria-hidden="true">
      <defs>
        <pattern id={'hatch-' + env} width={8 / (view.s || 1)} height={8 / (view.s || 1)} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2={8 / (view.s || 1)} stroke="var(--ambient)" strokeWidth={2 / (view.s || 1)} />
        </pattern>
      </defs>
      {masked.map((m, i) => (
        <g key={'m' + i}>
          <rect x={m.box.x * scale} y={m.box.y * scale} width={m.box.width * scale} height={m.box.height * scale} fill={'url(#hatch-' + env + ')'} stroke="var(--ambient)" strokeWidth={sw} />
          <text x={(m.box.x + m.box.width) * scale} textAnchor="end" y={m.box.y * scale - 4 / (view.s || 1)} fontSize={11 / (view.s || 1)} fill="var(--ambient)" className="overlay-text">
            masked: {m.reason}
          </text>
        </g>
      ))}
      {regions.map((r, i) => {
        if (env !== 'both' && r.env !== 'both' && r.env !== env) return null;
        const active = i === activeRegion;
        const colourOf = r.kind === 'pixels' ? 'var(--caution)' : r.kind === 'control' ? 'var(--ambient)' : 'var(--signal)';
        return (
          <rect
            key={i}
            x={r.box.x * scale}
            y={r.box.y * scale}
            width={r.box.width * scale}
            height={r.box.height * scale}
            fill="none"
            stroke={colourOf}
            strokeWidth={(active ? 2.5 : 1.25) / (view.s || 1)}
            strokeDasharray={r.env === 'production' && env === 'both' ? 6 / (view.s || 1) + ' ' + 4 / (view.s || 1) : undefined}
            opacity={active ? 1 : 0.75}
          />
        );
      })}
      {highlight && (env === 'both' || highlight.env === env) && (
        <rect
          x={highlight.box.x * scale}
          y={highlight.box.y * scale}
          width={highlight.box.width * scale}
          height={highlight.box.height * scale}
          fill="color-mix(in srgb, var(--text) 12%, transparent)"
          stroke="var(--text)"
          strokeWidth={2 / (view.s || 1)}
          strokeDasharray={4 / (view.s || 1) + ' ' + 3 / (view.s || 1)}
        />
      )}
    </svg>
  );

  const layer = (c: Capture, extra?: React.CSSProperties, cls = '') => <img className={'layer ' + cls} src={c.url} alt="" draggable={false} style={extra} />;
  const loaded = prod.w > 0 && prev.w > 0;

  return (
    <div className="stage-wrap">
      <div
        ref={wrap}
        className={'stage mode-' + mode + (stacked ? ' stacked' : '')}
        data-testid="stage"
        data-mode={mode}
        data-zoom={view.s.toFixed(4)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setView(fitView())}
      >
        {!loaded && <div className="stage-loading skel" role="status" aria-label="Loading captures" />}
        {side ? (
          <>
            <div className="pane" data-testid="pane-left" data-env={firstEnv}>
              <div className="content" style={{ transform }} data-testid="content-left">
                {layer(first)}
                {overlay(firstEnv)}
              </div>
              <span className="pane-label">{first.label}</span>
            </div>
            <div className="pane" data-testid="pane-right" data-env={secondEnv}>
              <div className="content" style={{ transform }} data-testid="content-right">
                {layer(second)}
                {overlay(secondEnv)}
              </div>
              <span className="pane-label">{second.label}</span>
            </div>
          </>
        ) : (
          <div className="pane single">
            <div className="content" style={{ transform }} data-testid="content-single">
              {mode === 'diff' ? (
                <>
                  {layer(preview, undefined, 'dim')}
                  {diff.url && <img className="layer mask" src={diff.url} alt="" draggable={false} data-testid="diff-mask" />}
                </>
              ) : (
                <>
                  {layer(second)}
                  {mode === 'onion' && layer(first, { opacity: 1 - opacity })}
                </>
              )}
              {overlay('both')}
            </div>
            {mode === 'swipe' && (
              <div className="swipe-clip" style={{ clipPath: 'inset(0 ' + (1 - swipe) * 100 + '% 0 0)' }} aria-hidden="true">
                <div className="content" style={{ transform }}>
                  {layer(first)}
                  {overlay(firstEnv)}
                </div>
              </div>
            )}
            {mode === 'swipe' && (
              <div className="swipe-handle" data-swipe-handle style={{ left: swipe * 100 + '%' }} aria-hidden="true" data-testid="swipe-handle">
                <span className="swipe-grip">⟷</span>
              </div>
            )}
            {mode === 'swipe' && (
              <>
                <span className="pane-label">{first.label}</span>
                <span className="pane-label right">{second.label}</span>
              </>
            )}
            {mode === 'onion' && (
              <span className="pane-label">
                {first.label} at {Math.round((1 - opacity) * 100)}% over {second.label}
              </span>
            )}
            {mode === 'diff' && <span className="pane-label">Diff mask over {preview.label}</span>}
          </div>
        )}
      </div>
      <div className="stage-controls">
        {mode === 'swipe' && (
          <label className="range-field">
            <span className="label">Divider</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(swipe * 100)}
              onChange={(e) => setSwipe(Number(e.target.value) / 100)}
              aria-valuetext={Math.round(swipe * 100) + '% of the width shows ' + first.label}
              data-testid="swipe-range"
            />
            <span className="mono small">{Math.round(swipe * 100)}%</span>
          </label>
        )}
        {mode === 'onion' && (
          <label className="range-field">
            <span className="label">Preview opacity</span>
            <input type="range" min={0} max={100} value={Math.round(opacity * 100)} onChange={(e) => setOpacity(Number(e.target.value) / 100)} data-testid="onion-range" />
            <span className="mono small">{Math.round(opacity * 100)}%</span>
          </label>
        )}
        {mode === 'diff' && (
          <label className="range-field">
            <span className="label">Tolerance</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(tolerance * 100)}
              onChange={(e) => setTolerance(Number(e.target.value) / 100)}
              aria-valuetext={Math.round(tolerance * 100) + ' percent colour difference'}
              data-testid="tolerance-range"
              disabled={!mask}
            />
            <span className="mono small" data-testid="diff-count">
              {mask ? diff.shown.toLocaleString('en-US') + ' of ' + diff.total.toLocaleString('en-US') + ' flagged px' : 'no diff mask stored'}
            </span>
          </label>
        )}
      </div>
    </div>
  );
}
