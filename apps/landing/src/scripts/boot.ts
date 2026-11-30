/**
 * First-load script: everything that is not 3D. Small, dependency-free, and
 * safe to lose — the page is complete HTML without it.
 */
const root = document.documentElement;
const $ = <T extends Element = HTMLElement>(s: string, p: ParentNode = document) => p.querySelector<T>(s);
const $$ = <T extends Element = HTMLElement>(s: string, p: ParentNode = document) => [...p.querySelectorAll<T>(s)];
const live = () => root.dataset.mode === 'live';
const motion = root.classList.contains('motion');

// ---- Stills painted into canvases (keeps the H1 the largest contentful paint).
async function paintStill(c: HTMLCanvasElement) {
  const sources = [c.dataset.stillAvif, c.dataset.still].filter(Boolean) as string[];
  for (const src of sources) {
    try {
      // Decoded off the main thread; drawing a decoded bitmap is cheap.
      const bmp = await createImageBitmap(await (await fetch(src)).blob());
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d')?.drawImage(bmp, 0, 0);
      bmp.close();
      return;
    } catch { /* try the next format */ }
  }
}
for (const c of $$<HTMLCanvasElement>('canvas[data-still]')) void paintStill(c);

// ---- Header: progress strip and current chapter.
const head = $('.site-head')!;
const ticks = $('.ticks i');
const chapters = $$('[data-chapter]');
const links = $$<HTMLAnchorElement>('.ticker a[data-ch]');
const mini = $('[data-ch-name]');
let queued = false;
function onScroll() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
    head.style.setProperty('--p', p.toFixed(4));
    ticks?.style.setProperty('--p', p.toFixed(4));
    let current: HTMLElement | null = null;
    for (const c of chapters) if (c.getBoundingClientRect().top <= innerHeight * 0.4) current = c;
    for (const a of links) a.setAttribute('aria-current', String(a.dataset.ch === current?.id));
    if (mini) mini.textContent = current ? current.id : 'overview';
  });
}
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);
onScroll();

// ---- Navigation sheet (below 900px).
const sheet = $<HTMLDialogElement>('#sheet');
$('[data-menu-open]')?.addEventListener('click', () => sheet?.showModal());
$('[data-menu-close]')?.addEventListener('click', () => sheet?.close());
for (const a of $$('a', sheet ?? undefined)) a.addEventListener('click', () => sheet?.close());

// ---- Copy buttons.
for (const b of $$<HTMLButtonElement>('[data-copy]')) {
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy ?? ''); b.textContent = 'Copied'; b.dataset.done = ''; } catch { b.textContent = 'Select'; }
    setTimeout(() => { b.textContent = 'Copy'; delete b.dataset.done; }, 1600);
  });
}

// ---- Line reveals.
if (motion && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -12% 0px' });
  for (const el of $$('.reveal')) io.observe(el);
} else for (const el of $$('.reveal')) el.classList.add('in');

// ---- Intent threads: a hairline from each underlined phrase to the item it became.
const intent = $('[data-intent]');
const svg = $<SVGSVGElement>('.threads', intent ?? undefined);
function drawThreads() {
  if (!intent || !svg) return;
  const box = intent.getBoundingClientRect();
  if (getComputedStyle(svg).display === 'none') return;
  svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  let html = '';
  $$('mark[data-ref]', intent).forEach((m, i) => {
    const li = $(`li[data-item="${m.dataset.ref}"]`, intent);
    if (!li) return;
    const rects = m.getClientRects(); const last = rects[rects.length - 1]; const to = li.getBoundingClientRect();
    if (!last) return;
    const x1 = last.right - box.left + 4, y1 = last.bottom - box.top - 6, x2 = to.left - box.left - 14, y2 = to.top - box.top + to.height / 2;
    const mid = Math.max(x1 + 24, x2 - 60 - i * 14);
    html += `<path pathLength="1" style="--i:${i}" d="M${x1} ${y1} H${mid} V${y2} H${x2}"/><circle cx="${x2}" cy="${y2}" r="2.5" style="--i:${i}"/>`;
  });
  svg.innerHTML = html;
}
if (intent && svg) {
  const style = document.createElement('style');
  style.textContent = `html.motion .threads path{stroke-dasharray:1;stroke-dashoffset:1;transition:stroke-dashoffset 900ms cubic-bezier(.2,.8,.2,1);transition-delay:calc(var(--i)*140ms)}html.motion .threads circle{opacity:0;transition:opacity 200ms linear;transition-delay:calc(800ms + var(--i)*140ms)}html.motion .intent.drawn .threads path{stroke-dashoffset:0}html.motion .intent.drawn .threads circle{opacity:1}`;
  document.head.append(style);
  // Measured only when the chapter approaches, so the first load does no layout for it.
  new IntersectionObserver((es, io) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); drawThreads(); document.fonts?.ready.then(drawThreads); } }, { rootMargin: '600px 0px' }).observe(intent);
  addEventListener('resize', drawThreads);
  new IntersectionObserver((es, io) => { if (es.some((e) => e.isIntersecting)) { intent.classList.add('drawn'); io.disconnect(); } }, { threshold: 0.35 }).observe(intent);
}

// ---- Capture: table view, and the plate buttons when no scene is running.
const capture = $('#capture');
for (const b of $$<HTMLButtonElement>('[data-view-toggle]')) {
  b.addEventListener('click', () => {
    if (!capture) return;
    const table = capture.dataset.view !== 'table';
    const y = capture.getBoundingClientRect().top + scrollY;
    if (table) capture.dataset.view = 'table'; else delete capture.dataset.view;
    for (const o of $$('[data-view-toggle]')) o.setAttribute('aria-pressed', String(table));
    scrollTo({ top: y + ($('.ch-head', capture)?.offsetHeight ?? 0), behavior: 'auto' });
    dispatchEvent(new Event('resize'));
    (table ? $<HTMLElement>('.capture-table [data-view-toggle]') : $<HTMLElement>('.rail [data-view-toggle]'))?.focus({ preventScroll: true });
  });
}
const readout = $('#readout');
for (const b of $$<HTMLButtonElement>('[data-diff]')) {
  const show = () => { if (readout) readout.textContent = b.dataset.text ?? ''; document.dispatchEvent(new CustomEvent('yo:diff', { detail: { id: b.dataset.diff, plate: b.dataset.plate } })); };
  b.addEventListener('focus', show); b.addEventListener('mouseenter', show);
  b.addEventListener('click', () => { for (const o of $$('[data-diff]')) o.setAttribute('aria-pressed', String(o === b)); show(); });
}
// Each plate button scrolls the pinned sequence to that plate (native scroll; the scene follows the scroll).
for (const b of $$<HTMLButtonElement>('[data-jump]')) {
  b.addEventListener('click', () => {
    for (const li of $$('.rail-item')) li.dataset.on = String(li.dataset.plate === b.dataset.jump);
    for (const o of $$('.rail-btn')) o.setAttribute('aria-expanded', String(o === b));
    const pin = $('[data-pin]');
    if (!pin || getComputedStyle($('.pin-inner', pin)!).position !== 'sticky') return;
    const top = pin.getBoundingClientRect().top + scrollY - head.offsetHeight;
    const span = pin.offsetHeight - (innerHeight - head.offsetHeight);
    scrollTo({ top: top + span * Number(b.dataset.at ?? 0), behavior: 'auto' });
  });
}

// ---- Trays and the report: selecting a finding marks where it is on the preview.
function wireFindings(scope: HTMLElement | null, buttons: HTMLElement[], idOf: (b: HTMLElement) => string, detail?: HTMLElement | null) {
  if (!scope) return;
  const mark = (id: string | null, sticky = false) => {
    for (const h of $$('[data-hl]', scope)) h.classList.toggle('on', h.dataset.hl === id);
    if (sticky) for (const b of buttons) b.setAttribute('aria-pressed', String(idOf(b) === id));
  };
  let pinned: string | null = null;
  for (const b of buttons) {
    const id = idOf(b);
    const say = () => { if (detail) detail.innerHTML = `<b>${id}</b> · ${escape(b.dataset.text ?? '')} <span>${escape(b.dataset.why ?? '')}</span>`; };
    b.addEventListener('mouseenter', () => { mark(id); say(); });
    b.addEventListener('focus', () => { mark(id); say(); });
    b.addEventListener('mouseleave', () => mark(pinned));
    b.addEventListener('blur', () => mark(pinned));
    b.addEventListener('click', () => { pinned = pinned === id ? null : id; mark(pinned, true); say(); });
  }
}
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const trays = $('[data-trays]');
wireFindings(trays, $$('[data-pin-id]', trays ?? undefined), (b) => b.dataset.pinId!, $('[data-pin-detail]'));
const report = $('[data-report]');
wireFindings(report, $$('[data-f-btn]', report ?? undefined), (b) => b.dataset.fBtn!);

// Pins lift off the slab and settle into their trays: one spring, one overshoot. Already sorted without motion.
if (trays && motion) {
  const slab = $('[data-slab]', trays)!;
  const pins = $$('[data-pin-id]', trays);
  const from = (b: HTMLElement) => {
    const s = slab.getBoundingClientRect(), r = b.getBoundingClientRect();
    return { x: s.left + s.width * +b.dataset.x! - (r.left + r.width / 2), y: s.top + s.height * +b.dataset.y! - (r.top + r.height / 2) };
  };
  let done = false;
  const park = () => { if (!done) for (const b of pins) { b.style.transform = ''; const e = from(b); b.style.transform = `translate(${e.x}px,${e.y}px) scale(.62)`; } };
  new IntersectionObserver((es, io) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); park(); addEventListener('resize', park); } }, { rootMargin: '900px 0px' }).observe(slab);
  new IntersectionObserver((es, io) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect(); done = true;
    pins.forEach((b, i) => {
      const start = b.style.transform; b.style.transform = '';
      b.animate([{ transform: start }, { transform: 'none' }], { duration: 700, delay: 250 + i * 70, easing: 'cubic-bezier(.3,1.45,.45,1)', fill: 'backwards' });
    });
  }, { threshold: 0.2 }).observe(slab);
}

// ---- Boundary walk: the step buttons are the keyboard path; scroll moves the same index.
const walk = $('[data-walk]');
if (walk) {
  const steps = JSON.parse($('#steps-data')!.textContent || '[]') as { t: string; d: string }[];
  const buttons = $$<HTMLButtonElement>('[data-step]', walk);
  const note = $('[data-step-note]', walk)!;
  let at = 0;
  const set = (i: number, from: 'user' | 'scroll') => {
    if (i === at && from === 'scroll') return;
    at = i;
    buttons.forEach((b, k) => b.setAttribute('aria-current', k === i ? 'step' : 'false'));
    note.innerHTML = `<b>${steps[i]!.t}.</b> ${steps[i]!.d}`;
    if (from === 'user') document.dispatchEvent(new CustomEvent('yo:step', { detail: { i } }));
  };
  buttons.forEach((b, i) => b.addEventListener('click', () => set(i, 'user')));
  document.addEventListener('yo:step-scroll', (e) => set((e as CustomEvent<{ i: number }>).detail.i, 'scroll'));
}

// ---- Evidence Mode: only present when a real review of this site was supplied at build.
const evToggle = $<HTMLButtonElement>('[data-evidence-toggle]');
const evData = $('#self-review');
if (evToggle && evData) {
  const data = JSON.parse(evData.textContent || '{}') as { pr: { number: number }; findings: { id: string; classification: string; category: string; summary: string; anchor?: string; url?: string }[] };
  let layer: HTMLElement | null = null;
  evToggle.addEventListener('click', () => {
    const on = evToggle.getAttribute('aria-pressed') !== 'true';
    evToggle.setAttribute('aria-pressed', String(on));
    root.dataset.evidence = on ? 'on' : 'off';
    layer?.remove(); layer = null;
    const prLabel = $('.ticker .pr');
    if (prLabel) prLabel.textContent = on ? `PR #${data.pr.number} · this site` : prLabel.dataset.own ?? prLabel.textContent;
    if (!on) return;
    layer = document.createElement('div');
    const list = document.createElement('aside'); list.className = 'ev-sheet'; list.setAttribute('aria-label', 'Findings from the review of this site');
    list.innerHTML = `<p class="label">Findings · PR #${data.pr.number}</p><ul>${data.findings.map((f) => `<li><span class="mono">${escape(f.id)} · ${escape(f.classification.replace(/_/g, ' '))} · ${escape(f.category)}</span><br>${escape(f.summary)}</li>`).join('')}</ul>`;
    layer.append(list);
    for (const f of data.findings) {
      const target = f.anchor ? $(f.anchor) : null; if (!target) continue;
      const r = target.getBoundingClientRect(); const o = document.createElement('div'); o.className = 'ev-outline';
      o.style.cssText = `left:${r.left + scrollX}px;top:${r.top + scrollY}px;width:${r.width}px;height:${r.height}px`;
      o.innerHTML = `<a href="${escape(f.url ?? '#')}">${escape(f.id)} · ${escape(f.classification.replace(/_/g, ' '))} · ${escape(f.category)}</a>`;
      layer.append(o);
    }
    document.body.append(layer);
  });
  const prLabel = $('.ticker .pr'); if (prLabel) prLabel.dataset.own = prLabel.textContent ?? '';
}

// ---- The scenes: loaded after first paint, when idle, only on the live path and only once a stage is near.
function startScenes() {
  if (!live()) return;
  const stages = $$('[data-stage]');
  const io = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect();
    const idle = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    idle(() => { import('./scene/index.ts').then((m) => m.start()).catch((err) => { console.warn('[yomorai] scenes unavailable, using stills', err); root.dataset.mode = 'stills'; dispatchEvent(new Event('resize')); }); }, { timeout: 1500 });
  }, { rootMargin: '100% 0px' });
  for (const s of stages) io.observe(s);
}
// On narrow screens only the hero is a live scene; it waits for the reader's first gesture so the
// first load stays light (the still is already there).
function whenReady() {
  if (!matchMedia('(max-width: 699px)').matches) { startScenes(); return; }
  const go = () => { for (const e of ['scroll', 'pointerdown', 'touchstart', 'keydown'] as const) removeEventListener(e, go); startScenes(); };
  for (const e of ['scroll', 'pointerdown', 'touchstart', 'keydown'] as const) addEventListener(e, go, { passive: true, once: true });
}
if (document.readyState === 'complete') whenReady(); else addEventListener('load', whenReady, { once: true });
