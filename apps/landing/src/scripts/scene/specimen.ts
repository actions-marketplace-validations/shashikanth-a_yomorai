/**
 * The specimen scene, compiled from the evidence export (src/data/specimen.json).
 * Every box is a captured DOM element, every texture a stored screenshot, every
 * bar a recorded request. Nothing here is modelled by hand.
 *
 * Units: 1 = 100 CSS pixels of the captured page.
 */
import {
  BoxGeometry, BufferGeometry, CanvasTexture, CircleGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight,
  InstancedMesh, LineBasicMaterial, LineSegments, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PerspectiveCamera, PlaneGeometry,
  Quaternion, Raycaster, SRGBColorSpace, Scene, ShaderMaterial, TextureLoader, Vector2, Vector3, type Material, type Texture,
} from 'three';
import data from '../../data/specimen.json';

type Cls = 'intended_change' | 'unintended_change' | 'confirmed_regression' | 'inconclusive' | 'environmental_difference';
interface DomBox { id: number; d: number; t: string; r: string | null; n: string | null; b: number[]; l: number; i: number }
interface AxBox { id: string; role: string; name: string; d: number; b: number[] | null; f: number }
interface Bar { path: string; type: string; start: number; duration: number; bytes: number }
interface Side { sha: string; dom: DomBox[]; ax: { total: number; nodes: AxBox[] }; waterfall: Bar[] }
const spec = data as unknown as {
  viewport: { width: number; height: number }; textures: { production: string; preview: string };
  production: Side; preview: Side;
  match: { moved: { p: number; q: number; f: string | null; c: Cls | null }[] };
  differences: { id: string; classification: Cls; summary: string; selector: string | null; region: { x: number; y: number; width: number; height: number } | null; productionBox: { x: number; y: number; width: number; height: number } | null; category: string }[];
};

export const PW = spec.viewport.width / 100;
export const PH = spec.viewport.height / 100;
const BONE = 0xe6e9e4, INK = 0x0f1412, SIGNAL = 0xff4a1c;
export const TONE: Record<Cls, number> = { unintended_change: SIGNAL, confirmed_regression: SIGNAL, intended_change: 0x5fd0a0, environmental_difference: 0x9db0c2, inconclusive: 0xf2b33d };
const G = 3.3; // distance between plate pairs when exploded
const LIFT = 0.085; // z per level of tree depth
const KEYS = ['pixels', 'dom', 'a11y', 'perf'] as const;
export type PlateKey = (typeof KEYS)[number];

/** Everything the scroll timeline drives. */
export interface State { mix: number; explode: number; focus: number; focusAmt: number; over: number; threads: number; end: number; pins: number }
export const HERO: State = { mix: 0, explode: 0, focus: 0, focusAmt: 0, over: 0, threads: 0, end: 0, pins: 0 };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const cx = (b: number[]) => (b[0]! + b[2]! / 2) / 100 - PW / 2;
const cy = (b: number[]) => PH / 2 - (b[1]! + b[3]! / 2) / 100;

function rects(boxes: { b: number[]; z: number; inset?: number }[]): BufferGeometry {
  const v: number[] = [];
  for (const { b, z, inset = 0 } of boxes) {
    const x0 = b[0]! / 100 - PW / 2 + inset, x1 = (b[0]! + b[2]!) / 100 - PW / 2 - inset, y0 = PH / 2 - b[1]! / 100 - inset, y1 = PH / 2 - (b[1]! + b[3]!) / 100 + inset;
    v.push(x0, y0, z, x1, y0, z, x1, y0, z, x1, y1, z, x1, y1, z, x0, y1, z, x0, y1, z, x0, y0, z);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(v, 3));
  return g;
}

function textPlane(draw: (g: CanvasRenderingContext2D, s: number) => void): Mesh {
  const s = 1.6;
  const c = document.createElement('canvas');
  c.width = Math.round(spec.viewport.width * s); c.height = Math.round(spec.viewport.height * s);
  const g = c.getContext('2d')!;
  g.scale(s, s);
  draw(g, s);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace; tex.minFilter = LinearFilter; tex.generateMipmaps = false; tex.anisotropy = 4;
  return new Mesh(new PlaneGeometry(PW, PH), new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: DoubleSide }));
}

interface Plate { group: Group; mats: { m: Material & { opacity: number }; base: number }[]; key: PlateKey }

export class Specimen {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(28, 1, 0.5, 400);
  private env: Record<'production' | 'preview', { root: Group; plates: Plate[] }>;
  private threads: InstancedMesh;
  private threadData: { from: Vector3; to: Vector3; plate: 0 | 1; f: string | null; c: Cls | null; text: string }[] = [];
  private pins = new Group();
  private floor: Mesh;
  private shadow: Mesh;
  private grid: ShaderMaterial;
  private ray = new Raycaster();
  private tmp = { m: new Matrix4(), q: new Quaternion(), p: new Vector3(), s: new Vector3(), a: new Vector3(), b: new Vector3(), z: new Vector3(0, 0, 1), c: new Color() };
  hot: string | null = null;
  ready: Promise<void>;
  private lensMeta = { domZ: new Map<number, number>() };

  constructor() {
    this.scene.add(new HemisphereLight(0xffffff, 0xb8bdb6, 1.5));
    const key = new DirectionalLight(0xffffff, 2.1); key.position.set(-6, 9, 7); this.scene.add(key);
    const rim = new DirectionalLight(0xffffff, 0.5); rim.position.set(8, 3, -8); this.scene.add(rim);

    const loader = new TextureLoader();
    const load = (src: string) => new Promise<Texture>((resolve, reject) => loader.load('/' + src, (t) => { t.colorSpace = SRGBColorSpace; t.anisotropy = 8; resolve(t); }, undefined, reject));
    const textures = { production: load(spec.textures.production), preview: load(spec.textures.preview) };

    const scale = Math.max(...[...spec.production.waterfall, ...spec.preview.waterfall].map((b) => b.start + b.duration));
    this.env = { production: this.build('production', textures.production, scale), preview: this.build('preview', textures.preview, scale) };
    this.scene.add(this.env.production.root, this.env.preview.root);

    // Threads: one per moved element, and one per changed pixel region.
    const domP = new Map(spec.production.dom.map((n) => [n.id, n])), domQ = new Map(spec.preview.dom.map((n) => [n.id, n]));
    for (const m of spec.match.moved) {
      const a = domP.get(m.p), b = domQ.get(m.q); if (!a || !b) continue;
      const f = spec.differences.find((d) => d.id === m.f);
      this.threadData.push({ from: new Vector3(cx(a.b), cy(a.b), a.d * LIFT), to: new Vector3(cx(b.b), cy(b.b), b.d * LIFT), plate: 1, f: m.f, c: m.c, text: f ? `${f.id} · ${f.summary}` : `<${b.t}> moved` });
    }
    const seen = new Set<string>();
    for (const d of spec.differences) {
      if (!d.region || seen.has(d.selector ?? d.id)) continue;
      seen.add(d.selector ?? d.id);
      const pb = d.productionBox ?? d.region; const box = (r: typeof pb) => [r.x, r.y, r.width, Math.min(r.height, spec.viewport.height - r.y)];
      this.threadData.push({ from: new Vector3(cx(box(pb)), cy(box(pb)), 0.03), to: new Vector3(cx(box(d.region)), cy(box(d.region)), 0.03), plate: 0, f: d.id, c: d.classification, text: `${d.id} · ${d.summary}` });
      const pin = new Group();
      const head = new Mesh(new CircleGeometry(0.24, d.classification === 'unintended_change' ? 3 : d.classification === 'intended_change' ? 28 : 4), new MeshBasicMaterial({ color: TONE[d.classification], side: DoubleSide }));
      head.position.z = 0.55; if (d.classification === 'unintended_change') head.rotation.z = Math.PI / 2;
      const stem = new Mesh(new BoxGeometry(0.018, 0.018, 0.55), new MeshBasicMaterial({ color: TONE[d.classification] })); stem.position.z = 0.275;
      pin.add(head, stem); pin.position.set(cx(box(d.region)), cy(box(d.region)), 0.03); pin.userData.c = d.classification;
      this.pins.add(pin);
    }
    this.threads = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: 0xffffff }), this.threadData.length);
    this.threads.frustumCulled = false;
    this.scene.add(this.threads);
    this.env.preview.plates[0]!.group.add(this.pins);

    // Measurement floor: a grid that fades with distance.
    this.grid = new ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { color: { value: new Color(INK) }, alpha: { value: 0.16 }, origin: { value: new Vector3() } },
      vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position,1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: `varying vec3 w; uniform vec3 color; uniform float alpha; uniform vec3 origin;
        float line(vec2 p, float s){ vec2 g = abs(fract(p / s - 0.5) - 0.5) / fwidth(p / s); return 1.0 - min(min(g.x, g.y), 1.0); }
        void main(){ float a = line(w.xz, 1.0) * 0.55 + line(w.xz, 5.0); float d = length(w.xz - origin.xz); float fade = 1.0 - smoothstep(5.0, 19.0, d); gl_FragColor = vec4(color, a * alpha * fade); }`,
    });
    this.floor = new Mesh(new PlaneGeometry(160, 160), this.grid); this.floor.rotation.x = -Math.PI / 2; this.scene.add(this.floor);
    // Contact shadow, baked as a soft blot.
    const sc = document.createElement('canvas'); sc.width = sc.height = 128;
    const sg = sc.getContext('2d')!; const gr = sg.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, 'rgba(10,12,11,.34)'); gr.addColorStop(1, 'rgba(10,12,11,0)'); sg.fillStyle = gr; sg.fillRect(0, 0, 128, 128);
    this.shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: new CanvasTexture(sc), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.scene.add(this.shadow);

    this.ready = Promise.all([textures.production, textures.preview]).then(() => undefined);
  }

  private build(name: 'production' | 'preview', texture: Promise<Texture>, scale: number): { root: Group; plates: Plate[] } {
    const side = spec[name];
    const root = new Group();
    const plates: Plate[] = [];
    const add = (key: PlateKey, group: Group, mats: (Material & { opacity: number })[]) => {
      for (const m of mats) { m.transparent = true; }
      plates.push({ key, group, mats: mats.map((m) => ({ m, base: m.opacity })) }); root.add(group);
    };
    const line = (opacity: number, color = BONE) => new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });

    // 1 Pixels: the screenshot on a thin card with a lighter edge.
    {
      const g = new Group();
      const edge = new MeshLambertMaterial({ color: 0xf4f5f2 });
      const face = new MeshBasicMaterial({ color: 0xfaf9f6 });
      const back = new MeshLambertMaterial({ color: 0xdfe2dc });
      texture.then((t) => { face.map = t; face.color.set(0xffffff); face.needsUpdate = true; });
      g.add(new Mesh(new BoxGeometry(PW, PH, 0.05), [edge, edge, edge, edge, face, back]));
      add('pixels', g, [edge, face, back]);
    }
    // 2 DOM: one box per element, at its position and size, raised by tree depth.
    {
      const g = new Group();
      const fill = new MeshBasicMaterial({ color: BONE, opacity: 0.075, depthWrite: false });
      const boxes = new InstancedMesh(new BoxGeometry(1, 1, 1), fill, side.dom.length);
      const o = new Object3D();
      side.dom.forEach((n, i) => { o.position.set(cx(n.b), cy(n.b), n.d * LIFT); o.scale.set(n.b[2]! / 100, n.b[3]! / 100, 0.012); o.updateMatrix(); boxes.setMatrixAt(i, o.matrix); this.lensMeta.domZ.set(n.id, n.d * LIFT); });
      const movedIds = new Map(spec.match.moved.map((m) => [name === 'production' ? m.p : m.q, m.c]));
      const hot = side.dom.filter((n) => movedIds.get(n.id));
      const hotMat = new MeshBasicMaterial({ color: 0xffffff, opacity: name === 'preview' ? 0.5 : 0.16, depthWrite: false });
      const hotBoxes = new InstancedMesh(new BoxGeometry(1, 1, 1), hotMat, Math.max(1, hot.length));
      hot.forEach((n, i) => { o.position.set(cx(n.b), cy(n.b), n.d * LIFT + 0.002); o.scale.set(n.b[2]! / 100, n.b[3]! / 100, 0.014); o.updateMatrix(); hotBoxes.setMatrixAt(i, o.matrix); hotBoxes.setColorAt(i, this.tmp.c.set(TONE[movedIds.get(n.id)!])); });
      hotBoxes.count = hot.length; hotBoxes.userData.hot = true;
      const thin = line(0.42), heavy = line(0.95);
      const outline = new LineSegments(rects(side.dom.filter((n) => !n.l).map((n) => ({ b: n.b, z: n.d * LIFT + 0.008 }))), thin);
      const marks = side.dom.filter((n) => n.l);
      const land = new LineSegments(rects([...marks.map((n) => ({ b: n.b, z: n.d * LIFT + 0.008 })), ...marks.map((n) => ({ b: n.b, z: n.d * LIFT + 0.008, inset: 0.035 }))]), heavy);
      const frame = new LineSegments(rects([{ b: [0, 0, spec.viewport.width, spec.viewport.height], z: 0 }]), line(0.3));
      g.add(boxes, hotBoxes, outline, land, frame);
      (g.userData as { hot: InstancedMesh }).hot = hotBoxes;
      add('dom', g, [fill, hotMat, thin, heavy, frame.material as LineBasicMaterial]);
    }
    // 3 Accessibility tree: named nodes are solid, unnamed ones hollow; role and name are printed on each.
    {
      const g = new Group();
      const placed = side.ax.nodes.filter((n) => n.b);
      const named = placed.filter((n) => n.name);
      const fill = new MeshBasicMaterial({ color: BONE, opacity: 0.1, depthWrite: false });
      const quads = new InstancedMesh(new PlaneGeometry(1, 1), fill, Math.max(1, named.length));
      const o = new Object3D();
      named.forEach((n, i) => { o.position.set(cx(n.b!), cy(n.b!), n.d * 0.03); o.scale.set(n.b![2]! / 100, n.b![3]! / 100, 1); o.updateMatrix(); quads.setMatrixAt(i, o.matrix); });
      quads.count = named.length; fill.side = DoubleSide;
      const solid = line(0.9), hollow = line(0.5);
      const a = new LineSegments(rects(named.map((n) => ({ b: n.b!, z: n.d * 0.03 }))), solid);
      const b = new LineSegments(rects(placed.filter((n) => !n.name).map((n) => ({ b: n.b!, z: n.d * 0.03 }))), hollow);
      const frame = new LineSegments(rects([{ b: [0, 0, spec.viewport.width, spec.viewport.height], z: 0 }]), line(0.3));
      const labels = textPlane((c) => {
        c.textBaseline = 'top';
        for (const n of placed) {
          const [x, y, w, h] = n.b as [number, number, number, number];
          if (w < 40 || h < 16) continue;
          c.save(); c.beginPath(); c.rect(x + 2, y + 1, w - 4, h - 2); c.clip();
          const big = h >= 40;
          c.font = `500 ${big ? 19 : 15}px "Geist Mono", ui-monospace, monospace`; c.fillStyle = '#E6E9E4';
          const role = n.role.toUpperCase(); c.fillText(role, x + 6, y + (big ? 6 : 3));
          if (n.name && h >= 52) { c.font = '18px "Geist Mono", ui-monospace, monospace'; c.fillStyle = '#9AA39D'; c.fillText(n.name, x + 6, y + 30); }
          else if (n.name) { const rw = c.measureText(role).width; c.fillStyle = '#9AA39D'; c.fillText(' ' + n.name, x + 6 + rw, y + (big ? 6 : 3)); }
          c.restore();
        }
      });
      labels.position.z = 0.26;
      g.add(quads, a, b, frame, labels);
      add('a11y', g, [fill, solid, hollow, frame.material as LineBasicMaterial, labels.material as MeshBasicMaterial]);
    }
    // 4 Performance: the request waterfall on a time axis.
    {
      const g = new Group();
      const left = 420, right = spec.viewport.width - 70, top = 170, row = 150, barH = 44;
      const sx = (ms: number) => left + (ms / scale) * (right - left);
      const fill = new MeshBasicMaterial({ color: BONE, opacity: 0.82 });
      const bars = new InstancedMesh(new BoxGeometry(1, 1, 1), fill, side.waterfall.length);
      const o = new Object3D();
      side.waterfall.forEach((b, i) => { const x0 = sx(b.start), x1 = Math.max(x0 + 4, sx(b.start + b.duration)); const box = [x0, top + i * row, x1 - x0, barH]; o.position.set(cx(box), cy(box), 0.04); o.scale.set(box[2]! / 100, box[3]! / 100, 0.08); o.updateMatrix(); bars.setMatrixAt(i, o.matrix); });
      const axis: { b: number[]; z: number }[] = [{ b: [0, 0, spec.viewport.width, spec.viewport.height], z: 0 }];
      const tick = scale > 60 ? 10 : 5;
      for (let t = 0; t <= scale; t += tick) axis.push({ b: [sx(t), 120, 0, spec.viewport.height - 220], z: 0 });
      const ax = line(0.3);
      const labels = textPlane((c) => {
        c.textBaseline = 'middle'; c.fillStyle = '#E6E9E4';
        side.waterfall.forEach((b, i) => {
          const y = top + i * row + barH / 2;
          c.font = '500 26px "Geist Mono", ui-monospace, monospace'; c.fillStyle = '#E6E9E4'; c.textAlign = 'left'; c.fillText(b.type.toUpperCase(), 50, y - 14);
          c.font = '21px "Geist Mono", ui-monospace, monospace'; c.fillStyle = '#9AA39D'; c.fillText(b.path, 50, y + 16);
          const text = `${b.bytes.toLocaleString('en-GB')} B · ${b.duration} ms`; const tw = c.measureText(text).width;
          c.fillText(text, Math.min(Math.max(left, sx(b.start)), spec.viewport.width - 30 - tw), y + barH + 10);
        });
        c.textAlign = 'center'; c.font = '20px "Geist Mono", ui-monospace, monospace';
        for (let t = 0; t <= scale; t += tick) c.fillText(`${t} ms`, sx(t), spec.viewport.height - 70);
      });
      labels.position.z = 0.1;
      g.add(bars, new LineSegments(rects(axis), ax), labels);
      add('perf', g, [fill, ax, labels.material as MeshBasicMaterial]);
    }
    return { root, plates };
  }

  /** World position of a plate anchor (for the DOM labels). */
  anchor(env: 'production' | 'preview', plate: number, x: number, y: number, out: Vector3): Vector3 {
    return this.env[env].plates[plate]!.group.localToWorld(out.set(x * PW / 2, y * PH / 2, 0));
  }

  /** Lay the scene out for a given state and camera aspect. `orbit` is the reader's drag, `drift` the idle motion. */
  apply(s: State, aspect: number, theme: 'paper' | 'night', orbit: Vector2, drift: number): void {
    const K = KEYS.length;
    const gap = lerp(0.0, 1.15, s.explode) * (1 - s.end);
    const zk = (k: number) => ((K - 1) / 2 - k) * G * s.explode;
    const hero = { production: { x: -0.75, y: 3.35, z: -1.2, ry: 0.2 + drift, rx: -0.05 }, preview: { x: 0.75, y: -3.05, z: 1.2, ry: 0.11 - drift, rx: -0.05 } };
    const rack = { production: { x: 0, y: 0, z: 0.34, ry: 0, rx: 0 }, preview: { x: 0, y: 0, z: -0.34, ry: 0, rx: 0 } };
    const end = { production: { x: -4.4, y: 0.35, z: -4.2, ry: 0.34, rx: 0 }, preview: { x: 1.3, y: 0, z: 0, ry: 0, rx: 0 } };
    for (const name of ['production', 'preview'] as const) {
      const e = this.env[name]; const a = hero[name], b = rack[name], c = end[name];
      const m = s.mix, n = s.end;
      e.root.position.set(lerp(lerp(a.x, b.x, m), c.x, n), lerp(lerp(a.y, b.y, m), c.y, n), lerp(lerp(a.z, b.z, m) * (1 - s.explode), c.z, n));
      e.root.rotation.set(lerp(lerp(a.rx, b.rx, m), c.rx, n), lerp(lerp(a.ry, b.ry, m), c.ry, n), 0);
      e.plates.forEach((p, k) => {
        p.group.position.z = zk(k) + (name === 'production' ? gap / 2 : -gap / 2) + (k > 0 ? -0.012 * k * (1 - s.explode) : 0);
        const shown = k === 0 ? 1 : Math.min(1, s.explode * 1.6);
        // The plate in focus is whole; plates in front of it step aside so it can be read.
        const rel = k - s.focus;
        const dim = rel < -0.5 ? 0.022 : Math.abs(rel) <= 0.5 ? 1 : 0.13;
        const focus = lerp(1, dim, s.focusAmt);
        const over = k === 0 ? lerp(1, 0.5, s.over) : 1;
        const opacity = shown * focus * over;
        p.group.visible = opacity > 0.004;
        for (const { m: mat, base } of p.mats) {
          const hot = (mat as Material & { userData: { hot?: boolean } }).userData.hot;
          mat.opacity = base * opacity * (hot ? 1 : lerp(1, 0.35, Math.max(s.threads, 0) * (k === 0 ? 0 : 1)));
          if (k === 0) mat.depthWrite = opacity > 0.6;
        }
      });
    }
    for (const env of ['production', 'preview'] as const) { const g = this.env[env].plates[1]!.group.userData as { hot: InstancedMesh }; (g.hot.material as MeshBasicMaterial).userData.hot = true; }

    // Threads between the matching plates of the two specimens.
    const t = this.tmp;
    this.threads.visible = s.threads > 0.001;
    if (this.threads.visible) {
      this.scene.updateMatrixWorld(true);
      this.threadData.forEach((d, i) => {
        const pa = this.env.production.plates[d.plate]!.group, pb = this.env.preview.plates[d.plate]!.group;
        t.a.copy(d.from); pa.localToWorld(t.a); t.b.copy(d.to); pb.localToWorld(t.b);
        const grow = Math.min(1, Math.max(0, s.threads * 1.8 - (i / this.threadData.length) * 0.8));
        t.b.lerpVectors(t.a, t.b, grow);
        const len = t.a.distanceTo(t.b);
        t.p.addVectors(t.a, t.b).multiplyScalar(0.5);
        t.s.subVectors(t.b, t.a).normalize(); t.q.setFromUnitVectors(t.z, t.s);
        const thick = d.c === 'unintended_change' ? 0.042 : 0.026;
        t.m.compose(t.p, t.q, t.s.set(thick, thick, Math.max(len, 0.0001)));
        this.threads.setMatrixAt(i, t.m);
        t.c.set(d.c ? TONE[d.c] : BONE);
        if (this.hot && d.f !== this.hot) t.c.multiplyScalar(0.22);
        this.threads.setColorAt(i, t.c);
      });
      this.threads.instanceMatrix.needsUpdate = true;
      if (this.threads.instanceColor) this.threads.instanceColor.needsUpdate = true;
    }
    this.pins.visible = s.pins > 0.001;
    this.pins.children.forEach((p, i) => { const k = Math.min(1, Math.max(0, s.pins * 1.6 - i * 0.12)); const e = 1 - Math.pow(1 - k, 3); p.scale.setScalar(Math.max(0.0001, e)); });

    // Floor and contact shadow.
    const floorY = lerp(-8.3, -PH / 2 - 0.5, Math.max(s.mix, s.end));
    this.floor.position.y = floorY;
    this.grid.uniforms.color!.value.set(theme === 'paper' ? INK : BONE);
    this.grid.uniforms.alpha!.value = theme === 'paper' ? 0.17 : 0.13;
    const depth = (K - 1) * G * s.explode;
    this.shadow.position.set(lerp(0, 0, s.mix), floorY + 0.01, 0);
    this.shadow.scale.set(lerp(13, PW * 1.15, s.mix), lerp(7, 2.4 + depth * 1.1, s.mix), 1);
    (this.shadow.material as MeshBasicMaterial).opacity = theme === 'paper' ? 0.85 : 0.0;

    // Camera: long lens, slow moves, never any roll.
    const cams = {
      hero: { yaw: 0.5, pitch: 0.2, w: 16.6, h: 18.4, tx: 0, ty: -0.5, tz: 0 },
      rack: { yaw: 0.86, pitch: 0.16, w: 15.5, h: 11.5, tx: 0, ty: 0, tz: 0 },
      focus: { yaw: 0.56, pitch: 0.12, w: 16.8, h: 10.6, tx: 0.2, ty: 0, tz: zk(s.focus) },
      over: { yaw: 0.98, pitch: 0.3, w: 20.5, h: 13.6, tx: 0, ty: -0.3, tz: 0 },
      end: { yaw: 0.16, pitch: 0.05, w: 21, h: 10.8, tx: -1.2, ty: 0, tz: 0 },
    };
    let c = { ...cams.hero };
    const blend = (to: typeof c, k: number) => { for (const key of Object.keys(c) as (keyof typeof c)[]) c[key] = lerp(c[key], to[key], k); };
    blend(cams.rack, s.mix); blend(cams.focus, s.focusAmt); blend(cams.over, s.over); blend(cams.end, s.end);
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = Math.max(c.h / 2 / Math.tan(fov / 2), c.w / 2 / (Math.tan(fov / 2) * aspect)) * 1.04;
    const yaw = c.yaw + orbit.x, pitch = c.pitch + orbit.y;
    this.camera.aspect = aspect;
    this.camera.position.set(c.tx + Math.sin(yaw) * Math.cos(pitch) * dist, c.ty + Math.sin(pitch) * dist, c.tz + Math.cos(yaw) * Math.cos(pitch) * dist);
    this.camera.lookAt(c.tx, c.ty, c.tz);
    this.camera.updateProjectionMatrix();
    this.grid.uniforms.origin!.value.set(c.tx, 0, c.tz);
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
  }

  /** Which difference thread is under the pointer (normalised device coordinates). */
  pick(ndc: Vector2): string | null {
    if (!this.threads.visible) return null;
    this.ray.setFromCamera(ndc, this.camera);
    this.threads.computeBoundingSphere();
    // Threads are thin; test against a generous radius around each segment instead of the mesh.
    let best: { d: number; i: number } | null = null;
    const t = this.tmp;
    this.threadData.forEach((d, i) => {
      const pa = this.env.production.plates[d.plate]!.group, pb = this.env.preview.plates[d.plate]!.group;
      t.a.copy(d.from); pa.localToWorld(t.a); t.b.copy(d.to); pb.localToWorld(t.b);
      const dist = Math.sqrt(this.ray.ray.distanceSqToSegment(t.a, t.b));
      if (dist < 0.16 && (!best || dist < best.d)) best = { d: dist, i };
    });
    return best ? this.threadData[(best as { i: number }).i]!.text : null;
  }
}

export const counts = { dom: spec.preview.dom.length, ax: spec.preview.ax.total, requests: spec.preview.waterfall.length, threads: spec.match.moved.length, shas: { production: spec.production.sha.slice(0, 7), preview: spec.preview.sha.slice(0, 7) } };
