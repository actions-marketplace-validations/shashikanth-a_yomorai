/**
 * The Tolerance Lens. Inside the lens: production. Outside: preview. In the
 * rim's inner band: the per-pixel difference, thresholded by the dial.
 * All numbers are computed in the browser from the stored screenshots and the
 * delta map exported with them. Every control is a real input.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

interface Props {
  textures: { production: string; preview: string; delta: string; width: number; height: number };
  threshold: number;
  masked: { selector: string; reason: string; box: { x: number; y: number; width: number; height: number } }[];
  shas: { production: string; preview: string };
  route: string;
  regions: { name: string; b: [number, number, number, number] }[];
}
type Mode = 'lens' | 'sbs' | 'swipe';
const R = 170; // lens radius in capture pixels
const BAND = 0.76; // inner edge of the heat-map band, as a fraction of the radius
const CELL = 8;

function loadPixels(src: string): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      resolve(g.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = reject;
    img.src = src;
  });
}

export default function Lens({ textures, threshold, masked, shas, route, regions }: Props) {
  const W = textures.width,
    H = textures.height;
  const [mode, setMode] = useState<Mode>('lens');
  const [x, setX] = useState(Math.round(W * 0.235));
  const [y, setY] = useState(Math.round(H * 0.625));
  const [tol, setTol] = useState(threshold);
  const [swipe, setSwipe] = useState(50);
  const [ready, setReady] = useState(false);
  const [stat, setStat] = useState<{ ratio: number; regions: number; above: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const lensCanvas = useRef<HTMLCanvasElement>(null);
  const heatCanvas = useRef<HTMLCanvasElement>(null);
  const overCanvas = useRef<HTMLCanvasElement>(null);
  const px = useRef<{ prod: ImageData; prev: ImageData; delta: Uint8Array } | null>(null);
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const mask = masked[0] ?? null;

  useEffect(() => {
    const m = window.matchMedia;
    if (m('(prefers-reduced-motion: reduce)').matches) setMode('sbs');
    else if (m('(max-width: 699px)').matches) setMode('swipe');
    let live = true;
    Promise.all([loadPixels('/' + textures.production), loadPixels('/' + textures.preview), loadPixels('/' + textures.delta)])
      .then(([prod, prev, d]) => {
        if (!live) return;
        const delta = new Uint8Array(W * H);
        for (let i = 0; i < delta.length; i++) delta[i] = d.data[i * 4]!;
        // Masked regions never count.
        for (const k of masked)
          for (let yy = Math.floor(k.box.y); yy < Math.ceil(k.box.y + k.box.height); yy++)
            for (let xx = Math.floor(k.box.x); xx < Math.ceil(k.box.x + k.box.width); xx++) if (xx >= 0 && yy >= 0 && xx < W && yy < H) delta[yy * W + xx] = 0;
        px.current = { prod, prev, delta };
        setReady(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Whole-frame statistics and the heat-map for the current tolerance.
  useEffect(() => {
    const p = px.current;
    const c = heatCanvas.current;
    if (!ready || !p || !c) return;
    const t = tol * 255;
    const gw = Math.ceil(W / CELL),
      gh = Math.ceil(H / CELL);
    const grid = new Uint8Array(gw * gh);
    let above = 0;
    c.width = W / 2;
    c.height = H / 2;
    const g = c.getContext('2d')!;
    const out = g.createImageData(c.width, c.height);
    for (let yy = 0; yy < H; yy++)
      for (let xx = 0; xx < W; xx++) {
        const v = p.delta[yy * W + xx]!;
        if (v > t) {
          above++;
          grid[(yy >> 3) * gw + (xx >> 3)] = 1;
          const o = ((yy >> 1) * c.width + (xx >> 1)) * 4;
          const a = Math.min(255, 110 + v);
          if (a > out.data[o + 3]!) {
            out.data[o] = 255;
            out.data[o + 1] = 74;
            out.data[o + 2] = 28;
            out.data[o + 3] = a;
          }
        }
      }
    g.putImageData(out, 0, 0);
    // Connected regions on an 8px grid (8-neighbour), with their bounding boxes.
    let n = 0;
    const stack: number[] = [];
    const boxes: number[][] = [];
    const cells = grid.slice();
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== 1) continue;
      n++;
      stack.push(i);
      grid[i] = 2;
      const bb = [gw, gh, 0, 0];
      boxes.push(bb);
      while (stack.length) {
        const k = stack.pop()!;
        const cx = k % gw,
          cy = (k / gw) | 0;
        bb[0] = Math.min(bb[0]!, cx);
        bb[1] = Math.min(bb[1]!, cy);
        bb[2] = Math.max(bb[2]!, cx);
        bb[3] = Math.max(bb[3]!, cy);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx,
              ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
            const j = ny * gw + nx;
            if (grid[j] === 1) {
              grid[j] = 2;
              stack.push(j);
            }
          }
      }
    }
    // Over the preview: each 8px cell above tolerance as a light tint, each region as a crisp outline.
    const oc = overCanvas.current;
    if (oc) {
      const k = 2;
      oc.width = W * k;
      oc.height = H * k;
      const og = oc.getContext('2d')!;
      og.fillStyle = 'rgba(255, 74, 28, .13)';
      for (let i = 0; i < cells.length; i++) if (cells[i] === 1) og.fillRect((i % gw) * CELL * k, ((i / gw) | 0) * CELL * k, CELL * k, CELL * k);
      og.strokeStyle = '#FF4A1C';
      og.lineWidth = 2.5;
      for (const [x0, y0, x1, y1] of boxes) og.strokeRect(x0! * CELL * k + 1.25, y0! * CELL * k + 1.25, (x1! - x0! + 1) * CELL * k - 2.5, (y1! - y0! + 1) * CELL * k - 2.5);
    }
    setStat((s) => ({ ratio: s?.ratio ?? 0, regions: n, above: above / (W * H) }));
  }, [ready, tol, mode]);

  // The lens itself and its readout.
  const local = useMemo(() => {
    const p = px.current;
    if (!ready || !p) return null;
    const t = tol * 255;
    let inside = 0,
      over = 0;
    const x0 = Math.max(0, x - R),
      x1 = Math.min(W - 1, x + R),
      y0 = Math.max(0, y - R),
      y1 = Math.min(H - 1, y + R);
    for (let yy = y0; yy <= y1; yy++)
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx - x,
          dy = yy - y;
        if (dx * dx + dy * dy > R * R) continue;
        inside++;
        if (p.delta[yy * W + xx]! > t) over++;
      }
    return inside ? over / inside : 0;
  }, [ready, x, y, tol]);

  useEffect(() => {
    const p = px.current;
    const c = lensCanvas.current;
    if (!ready || !p || !c || mode !== 'lens') return;
    const S = 2 * R;
    c.width = S;
    c.height = S;
    const g = c.getContext('2d')!;
    const out = g.createImageData(S, S);
    const t = tol * 255;
    const tap = (img: ImageData, sx: number, sy: number, ch: number) => {
      const ix = Math.max(0, Math.min(W - 1, Math.round(sx))),
        iy = Math.max(0, Math.min(H - 1, Math.round(sy)));
      return img.data[(iy * W + ix) * 4 + ch]!;
    };
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++) {
        const dx = i - R + 0.5,
          dy = j - R + 0.5;
        const r = Math.sqrt(dx * dx + dy * dy) / R;
        const o = (j * S + i) * 4;
        if (r > 1) continue;
        if (r < BAND) {
          // Refraction: a convex lens magnifies the middle and bends harder toward its rim, splitting colour there.
          const q = r / BAND;
          const m = 0.8 + 0.2 * q * q * q;
          const ca = 0.018 * Math.pow(q, 4);
          out.data[o] = tap(p.prod, x + dx * m * (1 + ca), y + dy * m * (1 + ca), 0);
          out.data[o + 1] = tap(p.prod, x + dx * m, y + dy * m, 1);
          out.data[o + 2] = tap(p.prod, x + dx * m * (1 - ca), y + dy * m * (1 - ca), 2);
          // A soft specular highlight, upper left, and a darkening at the glass edge.
          const spec = Math.max(0, 1 - Math.hypot(dx / R + 0.38, dy / R + 0.42) / 0.26) * 16;
          const edge = 1 - 0.28 * Math.pow(q, 6);
          for (let k = 0; k < 3; k++) out.data[o + k] = Math.min(255, out.data[o + k]! * edge + spec);
          out.data[o + 3] = 255;
        } else {
          const sx = Math.round(x + dx),
            sy = Math.round(y + dy);
          const inb = sx >= 0 && sy >= 0 && sx < W && sy < H;
          const v = inb ? p.delta[sy * W + sx]! : 0;
          if (v > t) {
            out.data[o] = 255;
            out.data[o + 1] = 84;
            out.data[o + 2] = 36;
            out.data[o + 3] = 255;
          } else if (v > 0) {
            const k = 18 + v * 0.6;
            out.data[o] = k;
            out.data[o + 1] = k + 4;
            out.data[o + 2] = k + 8;
            out.data[o + 3] = 255;
          } else {
            out.data[o] = 9;
            out.data[o + 1] = 12;
            out.data[o + 2] = 15;
            out.data[o + 3] = 255;
          }
        }
      }
    g.putImageData(out, 0, 0);
  }, [ready, x, y, tol, mode]);

  const here = useMemo(() => {
    let best: { name: string; area: number } | null = null;
    for (const r of regions) {
      const [bx, by, bw, bh] = r.b;
      if (x >= bx && x <= bx + bw && y >= by && y <= by + bh && (!best || bw * bh < best.area)) best = { name: r.name, area: bw * bh };
    }
    return best?.name ?? 'the page background';
  }, [x, y]);
  const ratioText = local === null ? '…' : (local * 100).toFixed(1) + '%';
  const valueText = `lens over ${here}, ${local === null ? 'measuring' : (local * 100).toFixed(1) + ' percent of pixels differ'}`;
  const readout = `x ${x} · y ${y} · Δ ${ratioText}`;

  const move = (cx: number, cy: number) => {
    setX(Math.max(0, Math.min(W, Math.round(cx))));
    setY(Math.max(0, Math.min(H, Math.round(cy))));
  };
  const toCapture = (e: PointerEvent) => {
    const b = frame.current!.getBoundingClientRect();
    return { cx: ((e.clientX - b.left) / b.width) * W, cy: ((e.clientY - b.top) / b.height) * H };
  };
  const onDown = (e: PointerEvent) => {
    const { cx, cy } = toCapture(e);
    if (mode === 'swipe') {
      drag.current = { id: e.pointerId, dx: 0, dy: 0 };
      setSwipe(Math.round((cx / W) * 100));
    } else {
      const onLens = Math.hypot(cx - x, cy - y) <= R * 1.05;
      drag.current = { id: e.pointerId, dx: onLens ? x - cx : 0, dy: onLens ? y - cy : 0 };
      if (!onLens && e.pointerType === 'mouse') move(cx, cy);
      if (!onLens && e.pointerType !== 'mouse') {
        drag.current = null;
        return;
      }
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent) => {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    const { cx, cy } = toCapture(e);
    if (mode === 'swipe') setSwipe(Math.max(0, Math.min(100, Math.round((cx / W) * 100))));
    else move(cx + drag.current.dx, cy + drag.current.dy);
  };
  const onUp = () => {
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 10;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    move(x + v[0], y + v[1]);
  };
  const pos = { left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` };
  const d = `${((2 * R) / W) * 100}cqw`;
  const ticks = Array.from({ length: 72 }, (_, i) => i);

  return (
    <>
      <div class="lens-main">
        <fieldset class="seg" style="border-width:1px">
          <legend class="vh">Comparison mode</legend>
          {(
            [
              ['lens', 'Lens'],
              ['sbs', 'Side-by-side'],
              ['swipe', 'Swipe'],
            ] as const
          ).map(([k, l]) => (
            <label>
              <input type="radio" name="lens-mode" value={k} checked={mode === k} onChange={() => setMode(k)} />
              <span>{l}</span>
            </label>
          ))}
        </fieldset>

        {mode === 'sbs' ? (
          <div class="sbs" style={`container-type:inline-size;--d:${((2 * R) / W) * 50}cqw`}>
            <figure>
              <figcaption>PRODUCTION · {shas.production}</figcaption>
              <img loading="lazy" decoding="async" src={'/' + textures.production} width={W} height={H} alt={`Production capture of ${route}`} />
              <i class="probe" style={pos}></i>
            </figure>
            <figure>
              <figcaption>PREVIEW · {shas.preview}</figcaption>
              <img loading="lazy" decoding="async" src={'/' + textures.preview} width={W} height={H} alt={`Preview capture of ${route}`} />
              <i class="probe" style={pos}></i>
            </figure>
          </div>
        ) : (
          <div
            class="lens-frame crop"
            ref={frame}
            style={`container-type:inline-size;--d:${d};overflow:visible`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          >
            <i class="mark tl" aria-hidden="true"></i>
            <i class="mark tr" aria-hidden="true"></i>
            <i class="mark bl" aria-hidden="true"></i>
            <i class="mark br" aria-hidden="true"></i>
            {mode === 'swipe' && <img loading="lazy" decoding="async" class="shot" src={'/' + textures.production} width={W} height={H} alt={`Production capture of ${route}`} />}
            <img
              loading="lazy"
              decoding="async"
              class={`shot ${mode === 'lens' ? 'dim' : ''}`}
              src={'/' + textures.preview}
              width={W}
              height={H}
              alt={`Preview capture of ${route}`}
              style={mode === 'swipe' ? `clip-path:inset(0 0 0 ${swipe}%)` : ''}
            />
            {mode === 'lens' && <canvas class="heatover" ref={overCanvas} aria-hidden="true"></canvas>}
            <span class="cap l">{mode === 'swipe' ? `PRODUCTION · ${shas.production}` : `PREVIEW · ${shas.preview}`}</span>
            {mode === 'swipe' && <span class="cap r">PREVIEW · {shas.preview}</span>}
            {mode === 'swipe' && <i class="swipe-div" style={`left:${swipe}%`}></i>}
            {mask && (
              <>
                <i class="mask-box" style={`left:${(mask.box.x / W) * 100}%;top:${(mask.box.y / H) * 100}%;width:${(mask.box.width / W) * 100}%;height:${(mask.box.height / H) * 100}%`}></i>
                <span class="mask-tag" style={`left:${((mask.box.x + mask.box.width) / W) * 100}%;top:${(mask.box.y / H) * 100}%`}>
                  masked: dynamic content
                </span>
              </>
            )}
            {mode === 'lens' && (
              <>
                <div class="lens-css" style={pos}>
                  <canvas ref={lensCanvas} aria-hidden="true"></canvas>
                </div>
                <button class="lens-ring" type="button" style={pos} onKeyDown={onKey} aria-label={`Lens showing production inside. Arrow keys move it. Currently ${valueText}.`}>
                  <svg viewBox="-100 -100 200 200" aria-hidden="true">
                    <circle r="99" fill="none" stroke="#05070A" stroke-width="2.4" />
                    <circle r="99" fill="none" stroke="#E6E9E4" stroke-width=".6" />
                    <circle r={BAND * 100} fill="none" stroke="#BFF4FF" stroke-width=".8" opacity=".9" />
                    {ticks.map((i) => (
                      <line x1="0" y1={-99} x2="0" y2={i % 6 === 0 ? -91 : -95} stroke="#E6E9E4" stroke-width={i % 6 === 0 ? 0.9 : 0.5} transform={`rotate(${i * 5})`} />
                    ))}
                    <path d="M-5 0h10M0-5v10" stroke="#BFF4FF" stroke-width=".7" opacity=".8" />
                    <text x="0" y={-BAND * 100 + 9} text-anchor="middle" font-family="Geist Mono, monospace" font-size="5.6" letter-spacing=".4" fill="#05070A" opacity=".85">
                      PRODUCTION
                    </text>
                  </svg>
                </button>
                <span class="lens-ro" style={pos} aria-hidden="true">
                  {readout}
                </span>
              </>
            )}
          </div>
        )}
      </div>

      <div class="lens-side">
        <div class="ctl">
          <span class="l">
            <span>Δ inside the lens</span>
          </span>
          <span class={`big ${local !== null && local > 0.01 ? 'hot' : ''}`}>{ratioText}</span>
          <p>
            {readout}. Lens over {here}.
          </p>
        </div>
        {mode === 'swipe' ? (
          <div class="ctl">
            <label for="lens-swipe">
              <span>Swipe</span>
              <output>{swipe}%</output>
            </label>
            <input
              id="lens-swipe"
              type="range"
              min="0"
              max="100"
              value={swipe}
              onInput={(e) => setSwipe(+(e.target as HTMLInputElement).value)}
              aria-valuetext={`production up to ${swipe} percent of the width`}
            />
          </div>
        ) : null}
        <div class="ctl">
          <label for="lens-x">
            <span>Lens x</span>
            <output>{x}</output>
          </label>
          <input id="lens-x" type="range" min="0" max={W} step="2" value={x} onInput={(e) => setX(+(e.target as HTMLInputElement).value)} aria-valuetext={valueText} />
          <label for="lens-y">
            <span>Lens y</span>
            <output>{y}</output>
          </label>
          <input id="lens-y" type="range" min="0" max={H} step="2" value={y} onInput={(e) => setY(+(e.target as HTMLInputElement).value)} aria-valuetext={valueText} />
        </div>
        <div class="ctl">
          <label for="lens-tol">
            <span>Tolerance</span>
            <output>
              {tol.toFixed(2)}
              {Math.abs(tol - threshold) < 0.005 ? ' · default' : ''}
            </output>
          </label>
          <input
            id="lens-tol"
            type="range"
            min="0.01"
            max="0.6"
            step="0.01"
            value={tol}
            onInput={(e) => setTol(+(e.target as HTMLInputElement).value)}
            aria-valuetext={`per-pixel threshold ${tol.toFixed(2)}, ${stat ? stat.regions : 'counting'} regions above tolerance`}
          />
          <span class="l">
            <span>Regions above tolerance</span>
            <span class="v">{stat ? stat.regions : '…'}</span>
          </span>
          <span class="l">
            <span>Pixels above tolerance</span>
            <span class="v">{stat ? (stat.above * 100).toFixed(2) + '%' : '…'}</span>
          </span>
          <div class="heat" role="img" aria-label={`Heat-map of the whole frame: ${stat ? stat.regions : 'counting'} regions above tolerance ${tol.toFixed(2)}`}>
            <img loading="lazy" decoding="async" src={'/' + textures.preview} width={W} height={H} alt="" />
            <canvas ref={heatCanvas}></canvas>
          </div>
        </div>
      </div>
    </>
  );
}
