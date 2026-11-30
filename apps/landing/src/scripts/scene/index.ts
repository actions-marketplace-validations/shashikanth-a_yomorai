/**
 * The 3D island. One renderer and one canvas for every scene, drawn into the
 * rectangle of whichever stages are on screen. Loaded after first paint, only
 * on the live path. Scroll stays native: the timeline is scrubbed by
 * ScrollTrigger, pinning is `position: sticky` in CSS.
 */
import { Vector2, Vector3, WebGLRenderer, type Camera } from 'three';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Boundary } from './boundary.ts';
import { HERO, Specimen, counts, type State } from './specimen.ts';

gsap.registerPlugin(ScrollTrigger);
const root = document.documentElement;
const studio = root.classList.contains('studio');
const $ = <T extends HTMLElement>(s: string, p: ParentNode = document) => p.querySelector<T>(s);
const $$ = <T extends HTMLElement>(s: string, p: ParentNode = document) => [...p.querySelectorAll<T>(s)];

/** Scroll positions of the timeline (0…1 through the pinned section). */
const AT = { pixels: 0.235, dom: 0.36, a11y: 0.47, perf: 0.575, disagree: 0.8 } as const;
type PlateName = keyof typeof AT;

interface Tag { el: HTMLElement; at: (out: Vector3) => Vector3; lead: number; show?: () => number; right: boolean }
function makeTags(host: HTMLElement, defs: { text: string; cls?: string; lead?: number; at: Tag['at']; show?: Tag['show'] }[]): Tag[] {
  return defs.map((d) => { const el = document.createElement('span'); el.className = 'tag3d ' + (d.cls ?? ''); el.textContent = d.text; host.append(el); return { el, at: d.at, lead: d.lead ?? 18, show: d.show, right: (d.cls ?? '').includes('right') }; });
}
const v = new Vector3();
function placeTags(tags: Tag[], camera: Camera, w: number, h: number) {
  for (const t of tags) {
    const o = t.show ? t.show() : 1;
    if (o < 0.02) { t.el.style.opacity = '0'; continue; }
    t.at(v).project(camera);
    const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
    t.el.style.opacity = String(Math.min(1, o));
    t.el.style.setProperty('--lead', t.lead + 'px');
    t.el.style.transform = `translate(${x.toFixed(1)}px, ${(y - t.lead).toFixed(1)}px) translate(${t.right ? '-100%' : '0'}, -100%)`;
  }
}

export async function start(): Promise<void> {
  const canvas = $<HTMLCanvasElement>('#gl');
  if (!canvas) return;
  const mobile = matchMedia('(max-width: 699px)').matches;
  if (!canvas.getContext('webgl2', { antialias: true, alpha: true })) throw new Error('WebGL2 is not available');
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); root.dataset.mode = 'stills'; root.dataset.gl = 'off'; });

  await document.fonts?.load('12px "Geist Mono"').catch(() => undefined);
  const specimen = new Specimen();
  const boundary = new Boundary();
  const state: State = { ...HERO };
  const orbit = new Vector2(), orbitTo = new Vector2(), heroDrift = new Vector2(), heroTo = new Vector2();

  const heroEl = $('[data-stage="hero"]'), explodedEl = $('[data-stage="exploded"]'), boundaryEl = $('[data-stage="boundary"]');
  const visible = new Set<Element>();
  const io = new IntersectionObserver((es) => { for (const e of es) e.isIntersecting ? visible.add(e.target) : visible.delete(e.target); kick(); }, { rootMargin: '10% 0px' });
  for (const el of [heroEl, explodedEl, boundaryEl]) if (el) io.observe(el);

  // ---- Labels that live in the scene: real text, positioned from the camera each frame.
  const A = (env: 'production' | 'preview', plate: number, x: number, y: number) => (out: Vector3) => specimen.anchor(env, plate, x, y, out);
  const heroTags = heroEl ? makeTags($('.tags', heroEl)!, [
    { text: `PRODUCTION · ${counts.shas.production}`, at: A('production', 0, -1, 1), lead: 20 },
    { text: `PREVIEW · ${counts.shas.preview}`, cls: 'right', at: A('preview', 0, 1, -1), lead: -40 },
  ]) : [];
  const plateShow = (k: number) => () => Math.min(1, state.explode * 2) * (1 - state.end) * (1 - state.focusAmt * (1 - Math.max(0, 1 - Math.abs(k - state.focus) * 1.6)));
  const explodedTags = explodedEl ? makeTags($('.tags', explodedEl)!, [
    { text: 'PIXELS', at: A('production', 0, -1, 1), show: plateShow(0), lead: 14 },
    { text: `DOM · ${counts.dom} ELEMENTS`, at: A('production', 1, -1, 1), show: plateShow(1), lead: 30 },
    { text: `ACCESSIBILITY · ${counts.ax} NODES`, at: A('production', 2, -1, 1), show: plateShow(2), lead: 46 },
    { text: `PERFORMANCE · ${counts.requests} REQUESTS`, at: A('production', 3, -1, 1), show: plateShow(3), lead: 62 },
    { text: `PRODUCTION · ${counts.shas.production}`, cls: 'dim', lead: -30, at: (o: Vector3) => specimen.anchor('production', Math.round(state.focus * Math.min(1, state.focusAmt * 2)), -1, -1, o), show: () => (1 - state.over) * (1 - state.end) },
    { text: `PREVIEW · ${counts.shas.preview}`, cls: 'dim right', lead: -30, at: (o: Vector3) => specimen.anchor('preview', Math.round(state.focus * Math.min(1, state.focusAmt * 2)), 0.9, -1, o), show: () => 1 - state.over },
  ]) : [];
  const boundaryTags = boundaryEl ? makeTags($('.tags', boundaryEl)!, boundary.anchors.map((a) => ({ text: a.id === 'key' ? `approve ${counts.shas.preview}` : a.label.toUpperCase(), cls: a.cls, lead: a.cls === 'title' ? 12 : a.cls === 'key' ? 26 : -22, at: (out: Vector3) => out.copy(a.at) }))) : [];

  // ---- The scrubbed timeline: linear scroll in, eased keyframes out, 0.12s of smoothing.
  const rail = $$('.rail-item');
  const railBtns = $$<HTMLButtonElement>('.rail-btn');
  let active: string | null = null;
  const setActive = (name: string) => {
    if (name === active) return; active = name;
    for (const li of rail) li.dataset.on = String(li.dataset.plate === name);
    for (const b of railBtns) b.setAttribute('aria-expanded', String(b.dataset.jump === name));
  };
  const mm = gsap.matchMedia();
  let trigger: ScrollTrigger | null = null;
  mm.add('(min-width: 700px) and (prefers-reduced-motion: no-preference)', () => {
    const pin = $('[data-pin]'); if (!pin) return;
    const tl = gsap.timeline({ defaults: { ease: 'power2.inOut' }, paused: true });
    tl.to(state, { mix: 1, duration: 0.12 }, 0)
      .to(state, { explode: 1, duration: 0.1 }, 0.1)
      .to(state, { focusAmt: 1, duration: 0.08 }, 0.15)
      .to(state, { focus: 1, duration: 0.07 }, 0.29)
      .to(state, { focus: 2, duration: 0.07 }, 0.41)
      .to(state, { focus: 3, duration: 0.07 }, 0.51)
      .to(state, { focusAmt: 0, over: 1, duration: 0.1 }, 0.63)
      .to(state, { threads: 1, duration: 0.16, ease: 'none' }, 0.67)
      .to(state, { explode: 0, over: 0, end: 1, duration: 0.11 }, 0.885)
      .to(state, { threads: 0, duration: 0.05, ease: 'none' }, 0.88)
      .to(state, { pins: 1, duration: 0.07, ease: 'none' }, 0.93)
      .to({}, { duration: 0.001 }, 0.999);
    trigger = ScrollTrigger.create({
      trigger: pin, start: 'top top+=56', end: 'bottom bottom', scrub: studio ? true : 0.12, animation: tl,
      onUpdate: (self) => {
        const p = self.progress;
        setActive(p < 0.3 ? 'pixels' : p < 0.42 ? 'dom' : p < 0.52 ? 'a11y' : p < 0.63 ? 'perf' : 'disagree');
        kick();
      },
    });

    return () => { trigger = null; };
  });
  document.addEventListener('yo:diff', (e) => { specimen.hot = (e as CustomEvent<{ id: string }>).detail.id; kick(); });
  explodedEl?.closest('.pin-inner')?.addEventListener('focusout', (e) => { if (!(e as FocusEvent).relatedTarget || !((e as FocusEvent).relatedTarget as HTMLElement).dataset?.diff) { specimen.hot = null; kick(); } });

  // ---- Pointer: drag to orbit within ±25° / ±10°, springing back; hover a thread to read it.
  const tip = explodedEl ? $('.tip', explodedEl) : null;
  const readout = $('#readout');
  if (explodedEl && !studio) {
    let drag: { id: number; x: number; y: number; ox: number; oy: number } | null = null;
    const ndc = new Vector2();
    explodedEl.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') return; drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: orbitTo.x, oy: orbitTo.y }; explodedEl.setPointerCapture(e.pointerId); explodedEl.classList.add('dragging'); });
    explodedEl.addEventListener('pointermove', (e) => {
      const r = explodedEl.getBoundingClientRect();
      if (drag && drag.id === e.pointerId) {
        orbitTo.x = Math.max(-0.436, Math.min(0.436, drag.ox - ((e.clientX - drag.x) / r.width) * 1.4));
        orbitTo.y = Math.max(-0.175, Math.min(0.175, drag.oy + ((e.clientY - drag.y) / r.height) * 0.7));
        kick(); return;
      }
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const hit = specimen.pick(ndc);
      if (tip) { tip.classList.toggle('on', !!hit); if (hit) { tip.textContent = hit; tip.style.transform = `translate(${Math.min(r.width - 330, e.clientX - r.left + 14)}px, ${e.clientY - r.top + 16}px)`; } }
      if (hit && readout) readout.textContent = hit;
    });
    const release = () => { drag = null; orbitTo.set(0, 0); explodedEl.classList.remove('dragging'); kick(); };
    explodedEl.addEventListener('pointerup', release); explodedEl.addEventListener('pointercancel', release);
    explodedEl.addEventListener('pointerleave', () => tip?.classList.remove('on'));
  }
  if (heroEl && !studio && matchMedia('(hover: hover)').matches) {
    addEventListener('pointermove', (e) => { if (!visible.has(heroEl)) return; heroTo.set((e.clientX / innerWidth - 0.5) * 0.105, (e.clientY / innerHeight - 0.5) * 0.06); }, { passive: true });
  }

  // ---- Boundary: scroll walks the packet; the step buttons move the same value.
  let u = 0, uTo = 0, userHold = -1;
  const walkEl = $('[data-walk]');
  document.addEventListener('yo:step', (e) => { const i = (e as CustomEvent<{ i: number }>).detail.i; uTo = Math.min(5.999, i + 0.999); userHold = scrollY; kick(); });
  const walkFromScroll = () => {
    if (!boundaryEl || !visible.has(boundaryEl)) return;
    if (userHold >= 0) { if (Math.abs(scrollY - userHold) < 80) return; userHold = -1; }
    const r = boundaryEl.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (innerHeight * 0.92 - r.top) / (r.height + innerHeight * 0.35)));
    uTo = Math.min(5.999, p * 6.4);
  };
  addEventListener('scroll', () => { walkFromScroll(); kick(); }, { passive: true });
  let lastStep = -1;

  // ---- Render loop: runs only while a stage is on screen and the tab is visible.
  let raf = 0, last = performance.now(), size = { w: 0, h: 0 };
  const resize = () => {
    const w = innerWidth, h = innerHeight;
    if (w === size.w && h === size.h) return;
    size = { w, h }; canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; renderer.setSize(w, h, false);
  };
  addEventListener('resize', () => { resize(); ScrollTrigger.refresh(); kick(); });
  resize();
  function draw(el: HTMLElement | null, render: (aspect: number, w: number, h: number) => void) {
    if (!el || !visible.has(el)) return;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > size.h) return;
    renderer.setViewport(r.left, size.h - r.bottom, r.width, r.height);
    renderer.setScissor(r.left, size.h - r.bottom, r.width, r.height);
    render(r.width / r.height, r.width, r.height);
  }
  const frame = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const k = 1 - Math.exp(-dt * 7);
    orbit.lerp(orbitTo, k); heroDrift.lerp(heroTo, 1 - Math.exp(-dt * 3));
    u += (uTo - u) * (1 - Math.exp(-dt * 5));
    const breathe = studio ? 0 : Math.sin((now / 9000) * Math.PI * 2) * 0.026;
    renderer.setScissorTest(false); renderer.clear(); renderer.setScissorTest(true);
    draw(heroEl, (aspect, w, h) => {
      specimen.apply(HERO, aspect, 'paper', heroDrift, breathe);
      renderer.render(specimen.scene, specimen.camera); placeTags(heroTags, specimen.camera, w, h);
    });
    draw(explodedEl, (aspect, w, h) => {
      specimen.apply(state, aspect, 'night', orbit, 0);
      renderer.render(specimen.scene, specimen.camera); placeTags(explodedTags, specimen.camera, w, h);
    });
    draw(boundaryEl, (aspect, w, h) => {
      boundary.set(u); boundary.frame(aspect);
      renderer.render(boundary.scene, boundary.camera); placeTags(boundaryTags, boundary.camera, w, h);
      const step = Math.min(5, Math.floor(u + 0.02));
      if (step !== lastStep && userHold < 0) { lastStep = step; document.dispatchEvent(new CustomEvent('yo:step-scroll', { detail: { i: step } })); }
    });
    const moving = orbit.distanceTo(orbitTo) > 0.0005 || Math.abs(uTo - u) > 0.002 || heroDrift.distanceTo(heroTo) > 0.0005;
    if (visible.size && !document.hidden && ((heroEl && visible.has(heroEl) && !studio) || moving || (trigger && Math.abs(trigger.getVelocity()) > 1))) kick();
  };
  function kick() { if (!raf && visible.size && !document.hidden) { last = Math.min(last, performance.now()); raf = requestAnimationFrame((t) => { if (t - last > 200) last = t - 16; frame(t); }); } }
  document.addEventListener('visibilitychange', kick);
  let sig = '';
  gsap.ticker.add(() => { const now = `${state.mix}|${state.explode}|${state.focus}|${state.focusAmt}|${state.over}|${state.threads}|${state.end}|${state.pins}`; if (now !== sig) { sig = now; kick(); } });
  void walkEl;

  await specimen.ready;
  walkFromScroll(); ScrollTrigger.refresh();
  frame(performance.now());
  root.dataset.gl = 'on';
  kick();
  // For the stills renderer and the tests.
  (window as unknown as { __yomorai: unknown }).__yomorai = { state, renderer, specimen, frames: () => renderer.info.render.frame, setWalk: (x: number) => { uTo = u = x; userHold = scrollY; kick(); }, redraw: () => frame(performance.now()) };
}
