/**
 * The capture scene, compiled from the evidence export (src/data/specimen.json):
 * every texture is a stored screenshot, every box a captured DOM element, every
 * point an accessibility node, every bar a recorded request. Nothing is modelled
 * by hand. One function of scroll progress, `apply(p)`, lays out the whole scene.
 *
 * Units: 1 = 100 CSS px of the captured page. Page y runs downward in px; the scene's y runs up.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineBasicMaterial,
  LineSegments,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  TextureLoader,
  Vector3,
  type BufferAttribute,
  type Texture,
} from 'three';
import data from '../../data/specimen.json';
import scanData from '../../data/scan.json';
import { GLOW } from './post.ts';

type Cls = 'intended_change' | 'unintended_change' | 'confirmed_regression' | 'inconclusive' | 'environmental_difference';
interface DomBox {
  id: number;
  d: number;
  t: string;
  r: string | null;
  n: string | null;
  b: number[];
  l: number;
  i: number;
}
interface AxBox {
  id: string;
  role: string;
  name: string;
  d: number;
  b: number[] | null;
  f: number;
}
interface Bar {
  path: string;
  type: string;
  start: number;
  duration: number;
  bytes: number;
}
interface Side {
  sha: string;
  dom: DomBox[];
  ax: { total: number; nodes: AxBox[] };
  waterfall: Bar[];
  maxDepth: number;
}
const spec = data as unknown as {
  viewport: { width: number; height: number };
  textures: { production: string; preview: string; mask: string };
  production: Side;
  preview: Side;
  match: { pairs: [number, number][]; moved: { p: number; q: number; f: string | null; c: Cls | null }[] };
};
export const scan = scanData as {
  lit: string;
  glow: string;
  tags: { id: string; classification: Cls; glyph: string; head: string; text: string; box: { x: number; y: number; width: number; height: number } }[];
};

const VW = spec.viewport.width,
  VH = spec.viewport.height;
export const PW = VW / 100,
  PH = VH / 100;
export const COLORS = {
  signal: new Color(0xff4a1c),
  intended: new Color(0x34e39a),
  ambient: new Color(0x8fa3b8),
  caution: new Color(0xf2b33d),
  dom: new Color(0x4d8dff),
  ax: new Color(0xf5d98b),
  beam: new Color(0xbff4ff),
  bone: new Color(0xe6ecf0),
};
const CLS_COLOR = (c: Cls | null) => (c === 'intended_change' ? COLORS.intended : c === 'environmental_difference' ? COLORS.ambient : c === 'inconclusive' ? COLORS.caution : COLORS.signal);
const CLS_N = (c: Cls | null) => (c === null ? 0 : c === 'intended_change' ? 2 : c === 'environmental_difference' ? 3 : 1);
/** Layer depths when fully separated: pixels, DOM, accessibility, performance. */
export const LAYER_Z = [0, 2.3, 4.6, 6.9];

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ss = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const X = (px: number) => px / 100 - PW / 2;
const Y = (py: number) => PH / 2 - py / 100;

/** Everything the scroll timeline drives, as continuous functions of p. */
export interface State {
  turn: number;
  laser: number;
  scanOn: number;
  dimPage: number;
  sep: number;
  em: number[];
  prodIn: number;
  threads: number;
  payoff: number;
  tags: number;
  prodOut: number;
  pins: number;
  layerTags: number[];
  axTags: number;
  perfTags: number;
}
export function stateAt(p: number): State {
  const L = clamp((p - 0.1) / 0.44); // the laser descends linearly: 0.10 → 0.54
  const bump = (a: number, b: number, c: number, d: number) => ss(a, b, p) * (1 - ss(c, d, p));
  return {
    turn: ss(0.0, 0.16, p),
    laser: lerp(-60, VH + 60, L),
    scanOn: bump(0.08, 0.12, 0.52, 0.57),
    dimPage: lerp(1, 0.3, ss(0.1, 0.3, p)) * lerp(1, 0.3, ss(0.68, 0.76, p)) * lerp(1, 3.6, ss(0.88, 1.0, p)),
    sep: 1 - ss(0.85, 0.96, p),
    // Emphasis per layer: the layer the rail is on burns brightest, the rest stay readable.
    em: [1, lerp(0.55, 1, bump(0.14, 0.2, 0.36, 0.44)), lerp(0.5, 1, bump(0.31, 0.37, 0.5, 0.56)), lerp(0.55, 1, ss(0.44, 0.5, p))],
    prodIn: ss(0.56, 0.68, p),
    threads: bump(0.62, 0.72, 0.86, 0.93),
    payoff: ss(0.69, 0.77, p),
    tags: bump(0.73, 0.78, 0.9, 0.94),
    prodOut: ss(0.86, 0.95, p),
    pins: ss(0.9, 0.985, p),
    layerTags: [bump(0.02, 0.06, 0.62, 0.68), bump(0.17, 0.22, 0.62, 0.68), bump(0.3, 0.35, 0.62, 0.68), bump(0.42, 0.47, 0.62, 0.68)],
    axTags: bump(0.35, 0.39, 0.46, 0.49),
    perfTags: bump(0.48, 0.51, 0.58, 0.62),
  };
}

// ---------------------------------------------------------------- shaders
const FACE_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const FACE_FS = `varying vec2 vUv; uniform sampler2D map; uniform sampler2D lit; uniform float dim; uniform float litK; uniform float laser; uniform float scanOn; uniform float opacity; uniform float glowOnly;
void main(){
  float py = (1.0 - vUv.y) * ${VH.toFixed(1)};
  vec3 c = texture2D(map, vUv).rgb * dim * (1.0 - glowOnly);
  // The differences are drawn over the page, not added to it: a thin outline and a light tint, the page crisp underneath.
  vec4 l = texture2D(lit, vUv);
  float k = clamp((l.a > 0.5 ? l.a : l.a * 0.6) * litK, 0.0, 1.0); // tints lighter than lines: the page reads through
  c = glowOnly > 0.5 ? l.rgb * step(0.5, l.a) * litK * 0.12 : mix(c, l.rgb, k);
  float d = abs(py - laser);
  c += vec3(0.75, 0.95, 1.0) * (smoothstep(2.0, 0.0, d) * (glowOnly > 0.5 ? 0.25 : 1.2) + smoothstep(60.0, 0.0, d) * 0.05 * (1.0 - glowOnly)) * scanOn;
  gl_FragColor = vec4(c, opacity);
}`;

// DOM boxes: one instanced quad per element, outline drawn in screen pixels so it stays crisp at any distance.
const DOM_VS = `attribute vec4 box; attribute vec4 info; uniform float laser; uniform float sep; uniform float layerZ; uniform float payoff; uniform float peelAll;
varying vec2 vUv; varying vec2 vSize; varying vec4 vInfo; varying float vPeel; varying float vNear;
void main(){
  vUv = uv; vSize = box.zw; vInfo = info;
  float cy = box.y + box.w * 0.5;
  float peel = max(peelAll, smoothstep(cy - 10.0, cy + 120.0, laser));
  vPeel = peel; vNear = smoothstep(80.0, 0.0, abs(laser - cy)) * (1.0 - peelAll);
  float moved = step(0.5, info.z);
  vec3 p = vec3((box.x + uv.x * box.z) / 100.0 - ${(PW / 2).toFixed(3)}, ${(PH / 2).toFixed(3)} - (box.y + (1.0 - uv.y) * box.w) / 100.0, 0.0);
  p.z = (layerZ + info.x * 0.07) * peel * sep + moved * payoff * 1.1 * sep + 0.02;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const DOM_FS = `varying vec2 vUv; varying vec2 vSize; varying vec4 vInfo; varying float vPeel; varying float vNear;
uniform float opacity; uniform float payoff; uniform float maxDepth; uniform vec3 cDeep; uniform vec3 cShallow; uniform vec3 cSignal; uniform vec3 cIntended; uniform vec3 cAmbient; uniform float glowOnly; uniform float hot;
void main(){
  vec2 d = min(vUv, 1.0 - vUv) * vSize;
  vec2 fw = fwidth(vUv * vSize);
  vec2 e = d / max(fw, vec2(1e-4));
  float lw = vInfo.y > 0.5 ? 1.5 : 1.0;
  float line = 1.0 - smoothstep(lw, lw + 1.0, min(e.x, e.y));
  float t = clamp(vInfo.x / maxDepth, 0.0, 1.0);
  vec3 base = mix(cDeep, cShallow, t) * (vInfo.y > 0.5 ? 1.6 : 1.0);
  float cls = vInfo.z;
  vec3 sig = cls > 2.5 ? cAmbient : cls > 1.5 ? cIntended : cSignal;
  float moved = step(0.5, cls);
  vec3 col = mix(base, sig, moved * payoff);
  float match = 1.0 - moved;
  float k = mix(1.0, mix(0.13, 1.15, moved), payoff);
  float fill = mix(0.045, 0.0, moved * payoff);
  float a = (line * 0.95 + fill) * k * smoothstep(0.0, 0.35, vPeel) * opacity;
  a += line * vNear * 0.8 * opacity;
  if (glowOnly > 0.5) a = line * opacity * vNear * 0.2;
  gl_FragColor = vec4(col * a, a);
}`;

const AX_VS = `attribute float named; attribute float pageY; uniform float laser; uniform float sep; uniform float layerZ; uniform float peelAll; uniform float size; uniform float vh;
varying float vNamed; varying float vPeel;
void main(){
  vNamed = named;
  float peel = max(peelAll, smoothstep(pageY - 10.0, pageY + 120.0, laser)); vPeel = peel;
  vec3 p = position; p.z = layerZ * peel * sep + 0.03;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = size * (named > 0.5 ? 1.0 : 0.45) * vh / -mv.z;
}`;
const AX_FS = `varying float vNamed; varying float vPeel; uniform vec3 color; uniform float opacity;
void main(){
  vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0;
  float core = smoothstep(0.34, 0.22, r); float halo = smoothstep(0.7, 0.0, r) * 0.12;
  float a = (core + halo) * opacity * smoothstep(0.0, 0.4, vPeel) * (vNamed > 0.5 ? 1.0 : 0.45);
  gl_FragColor = vec4(color * a, a);
}`;

const LINE_VS = `attribute float pageY; attribute float zk; uniform float laser; uniform float sep; uniform float layerZ; uniform float peelAll; varying float vPeel;
void main(){ float peel = max(peelAll, smoothstep(pageY - 10.0, pageY + 120.0, laser)); vPeel = peel; vec3 p = position; p.z = (layerZ * zk) * peel * sep + 0.03; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`;
const LINE_FS = 'uniform vec3 color; uniform float opacity; varying float vPeel; void main(){ float a = opacity * vPeel; gl_FragColor = vec4(color * a, a); }';

const BARS_VS = `attribute vec4 box; attribute vec3 tint; uniform float laser; uniform float sep; uniform float layerZ; uniform float peelAll; varying vec3 vTint; varying vec3 vN; varying float vPeel;
void main(){
  vTint = tint; vN = normal;
  float cy = box.y + box.w * 0.5;
  float peel = max(peelAll, smoothstep(cy - 10.0, cy + 120.0, laser)); vPeel = peel;
  vec3 p = position * vec3(box.z / 100.0, box.w / 100.0, 0.22) + vec3((box.x + box.z * 0.5) / 100.0 - ${(PW / 2).toFixed(3)}, ${(PH / 2).toFixed(3)} - cy / 100.0, 0.11);
  p.z += layerZ * peel * sep;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const BARS_FS = `varying vec3 vTint; varying vec3 vN; varying float vPeel; uniform float opacity;
void main(){ float l = 0.55 + 0.45 * max(0.0, dot(normalize(vN), normalize(vec3(-0.4, 0.8, 0.6)))); if (vPeel < 0.02) discard; gl_FragColor = vec4(vTint * l, opacity * smoothstep(0.02, 0.4, vPeel)); }`;

const SHEET_FS = `varying vec2 vUv; uniform float opacity; uniform vec3 color;
void main(){ float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x); float depth = smoothstep(1.0, 0.0, vUv.y) * 0.65 + 0.35; float a = opacity * edge * depth * 0.22; gl_FragColor = vec4(color * a, a); }`;

const RIBBON_FS = 'varying vec3 vC; varying float vA; void main(){ gl_FragColor = vec4(vC * vA, vA); }';
const RIBBON_VS = 'attribute vec3 c; attribute float a; varying vec3 vC; varying float vA; void main(){ vC = c; vA = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

function textTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): CanvasTexture {
  const s = 2048 / w;
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  const g = c.getContext('2d')!;
  g.scale(s, s);
  draw(g);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.anisotropy = 8;
  return t;
}

interface Stack {
  root: Group;
  layers: Group[];
  face: ShaderMaterial;
  faceGlow: ShaderMaterial;
  body: MeshBasicMaterial;
  dom: ShaderMaterial;
  domGlow: ShaderMaterial;
  ax: ShaderMaterial;
  axLines: ShaderMaterial;
  bars: ShaderMaterial;
  barLabels: MeshBasicMaterial;
  sheet: ShaderMaterial;
  domCenter: Map<number, { x: number; y: number; d: number; moved: boolean }>;
}

export class Capture {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, 0.5, 600);
  readonly Q: Stack; // preview
  readonly P: Stack; // production
  private ribbons: Mesh;
  private ribbonGeo: BufferGeometry;
  private ribbonData: { p: number; q: number; c: Cls | null }[];
  private faint: LineSegments;
  private faintData: [number, number][];
  private pinGroup = new Group();
  private pinMats: ShaderMaterial[] = [];
  private backdrop: Mesh;
  private floor: Mesh;
  private shadow: Mesh;
  ready: Promise<void>;
  state: State = stateAt(0);
  hot: string | null = null;
  private tmp = { a: new Vector3(), b: new Vector3(), c: new Vector3(), d: new Vector3(), e: new Vector3(), f: new Vector3() };

  constructor() {
    this.scene.background = new Color(0x050709);
    const loader = new TextureLoader();
    const load = (src: string) =>
      new Promise<Texture>((resolve, reject) =>
        loader.load(
          '/' + src,
          (t) => {
            t.colorSpace = SRGBColorSpace;
            t.anisotropy = 8;
            resolve(t);
          },
          undefined,
          reject,
        ),
      );
    const texProd = load(spec.textures.production),
      texPrev = load(spec.textures.preview),
      texLit = load(scan.lit);

    // Backdrop: a pool of cool key light falling off into the dark (the "volume").
    this.backdrop = new Mesh(
      new PlaneGeometry(220, 140),
      new ShaderMaterial({
        depthWrite: false,
        uniforms: { k: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'varying vec2 vUv; uniform float k; void main(){ vec2 q = (vUv - vec2(0.5, 0.58)) * vec2(1.6, 1.0); float r = length(q); vec3 c = mix(vec3(0.010, 0.014, 0.022), vec3(0.0012, 0.0016, 0.0024), smoothstep(0.0, 0.5, r)); c += vec3(0.004, 0.007, 0.012) * smoothstep(0.25, 0.0, abs(vUv.y - 0.36)) * smoothstep(0.6, 0.0, abs(vUv.x - 0.5)); gl_FragColor = vec4(c * k, 1.0); }',
      }),
    );
    this.scene.add(this.backdrop);

    // A floor that recedes into fog under the stacks, and a soft contact shadow: depth cues.
    this.floor = new Mesh(
      new PlaneGeometry(260, 260),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { origin: { value: new Vector3() }, k: { value: 1 } },
        vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position, 1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
        fragmentShader: `varying vec3 w; uniform vec3 origin; uniform float k;
        float line(vec2 p, float s){ vec2 g = abs(fract(p / s - 0.5) - 0.5) / fwidth(p / s); return 1.0 - min(min(g.x, g.y), 1.0); }
        void main(){ float d = length(w.xz - origin.xz); float fog = exp(-d * 0.055); float a = (line(w.xz, 1.0) * 0.35 + line(w.xz, 5.0) * 0.8) * fog * 0.16 * k;
          float pool = smoothstep(16.0, 0.0, d) * 0.05 * k; gl_FragColor = vec4(vec3(0.55, 0.72, 0.9) * a + vec3(0.03, 0.05, 0.08) * pool, a + pool); }`,
      }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -PH / 2 - 1.1;
    this.scene.add(this.floor);
    const sc = document.createElement('canvas');
    sc.width = sc.height = 128;
    const sg = sc.getContext('2d')!;
    const gr = sg.createRadialGradient(64, 64, 2, 64, 64, 62);
    gr.addColorStop(0, 'rgba(0,0,0,.75)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    sg.fillStyle = gr;
    sg.fillRect(0, 0, 128, 128);
    this.shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: new CanvasTexture(sc), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = -PH / 2 - 1.09;
    this.scene.add(this.shadow);

    this.Q = this.build('preview', texPrev, texLit);
    this.P = this.build('production', texProd, texLit);
    this.scene.add(this.Q.root, this.P.root);

    // Threads between paired elements: faint lines for every pair, ribbons for the ones that moved.
    this.faintData = spec.match.pairs;
    const SEG = 18;
    const fg = new BufferGeometry();
    fg.setAttribute('position', new Float32BufferAttribute(new Float32Array(this.faintData.length * SEG * 2 * 3), 3));
    (fg.getAttribute('position') as BufferAttribute).setUsage(DynamicDrawUsage);
    this.faint = new LineSegments(fg, new LineBasicMaterial({ color: 0x6f8fb8, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false }));
    this.faint.frustumCulled = false;
    this.ribbonData = spec.match.moved.filter((m) => m.c).map((m) => ({ p: m.p, q: m.q, c: m.c }));
    const RS = 28;
    this.ribbonGeo = new BufferGeometry();
    const n = this.ribbonData.length * RS * 6;
    this.ribbonGeo.setAttribute('position', new Float32BufferAttribute(new Float32Array(n * 3), 3));
    this.ribbonGeo.setAttribute('c', new Float32BufferAttribute(new Float32Array(n * 3), 3));
    this.ribbonGeo.setAttribute('a', new Float32BufferAttribute(new Float32Array(n), 1));
    this.ribbons = new Mesh(
      this.ribbonGeo,
      new ShaderMaterial({ vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }),
    );
    this.ribbons.frustumCulled = false;
    this.scene.add(this.faint, this.ribbons);

    // Pins: what stays on the page once the layers fold back.
    const PIN_FS = `varying vec2 vUv; uniform vec2 size; uniform vec3 color; uniform float opacity;
      void main(){ vec2 d = min(vUv, 1.0 - vUv) * size; vec2 fw = fwidth(vUv * size); vec2 e = d / max(fw, vec2(1e-4)); float line = 1.0 - smoothstep(0.75, 1.5, min(e.x, e.y));
        float corner = step(min(d.x, d.y), 1.0e9) * (1.0 - smoothstep(0.0, 1.0, min(abs(vUv.x - 0.5), abs(vUv.y - 0.5)) * 2.0 - 0.7));
        float a = (line * (0.7 + 0.3 * corner)) * opacity; gl_FragColor = vec4(color * a, a); }`;
    for (const t of scan.tags) {
      const b = t.box;
      const h = Math.min(b.height, VH - b.y);
      const m = new ShaderMaterial({
        vertexShader: FACE_VS,
        fragmentShader: PIN_FS,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: { size: { value: [b.width, h] }, color: { value: CLS_COLOR(t.classification).clone() }, opacity: { value: 0 } },
      });
      const q = new Mesh(new PlaneGeometry(b.width / 100 + 0.06, h / 100 + 0.06), m);
      q.position.set(X(b.x + b.width / 2), Y(b.y + h / 2), 0.1);
      this.pinGroup.add(q);
      this.pinMats.push(m);
    }
    this.Q.layers[0]!.add(this.pinGroup);

    this.ready = Promise.all([texProd, texPrev, texLit]).then(() => undefined);
  }

  private build(name: 'production' | 'preview', tex: Promise<Texture>, lit: Promise<Texture>): Stack {
    const side = spec[name];
    const root = new Group();
    const layers = [0, 1, 2, 3].map(() => {
      const g = new Group();
      root.add(g);
      return g;
    });
    const common = { transparent: true, depthWrite: false };

    // 0 · Pixels: the screenshot on a thin dark slab; the lit diff on a second, glowing pass.
    const body = new MeshBasicMaterial({ color: 0x0b0f13, transparent: true });
    const slab = new Mesh(new BoxGeometry(PW + 0.08, PH + 0.08, 0.14), body);
    slab.position.z = -0.075;
    const faceU = () => ({
      map: { value: null as Texture | null },
      lit: { value: null as Texture | null },
      dim: { value: 1 },
      litK: { value: 0 },
      laser: { value: -100 },
      scanOn: { value: 0 },
      opacity: { value: 1 },
      glowOnly: { value: 0 },
    });
    const face = new ShaderMaterial({ vertexShader: FACE_VS, fragmentShader: FACE_FS, uniforms: faceU(), transparent: true });
    const faceGlow = new ShaderMaterial({ vertexShader: FACE_VS, fragmentShader: FACE_FS, uniforms: faceU(), transparent: true, depthWrite: false, blending: AdditiveBlending });
    faceGlow.uniforms.glowOnly!.value = 1;
    void tex.then((t) => {
      face.uniforms.map!.value = t;
      faceGlow.uniforms.map!.value = t;
    });
    void lit.then((t) => {
      face.uniforms.lit!.value = t;
      faceGlow.uniforms.lit!.value = t;
    });
    const faceMesh = new Mesh(new PlaneGeometry(PW, PH), face);
    faceMesh.position.z = 0.001;
    const glowMesh = new Mesh(new PlaneGeometry(PW, PH), faceGlow);
    glowMesh.position.z = 0.004;
    glowMesh.layers.set(GLOW);
    layers[0]!.add(slab, faceMesh, glowMesh);

    // 1 · DOM: every visible element, outlined, coloured by depth; landmarks heavier.
    const movedC = new Map(spec.match.moved.map((m) => [name === 'production' ? m.p : m.q, m.c]));
    const domCenter = new Map<number, { x: number; y: number; d: number; moved: boolean }>();
    const ig = new InstancedBufferGeometry();
    ig.copy(new PlaneGeometry(1, 1) as unknown as InstancedBufferGeometry);
    const boxA = new Float32Array(side.dom.length * 4),
      infoA = new Float32Array(side.dom.length * 4);
    side.dom.forEach((n, i) => {
      boxA.set([n.b[0]!, n.b[1]!, Math.max(1, n.b[2]!), Math.max(1, n.b[3]!)], i * 4);
      const c = movedC.get(n.id) ?? null;
      infoA.set([n.d, n.l, CLS_N(c), 0], i * 4);
      domCenter.set(n.id, { x: n.b[0]! + n.b[2]! / 2, y: n.b[1]! + n.b[3]! / 2, d: n.d, moved: !!c });
    });
    ig.setAttribute('box', new InstancedBufferAttribute(boxA, 4));
    ig.setAttribute('info', new InstancedBufferAttribute(infoA, 4));
    ig.instanceCount = side.dom.length;
    const domU = () => ({
      laser: { value: -100 },
      sep: { value: 1 },
      layerZ: { value: LAYER_Z[1] },
      payoff: { value: 0 },
      peelAll: { value: 0 },
      opacity: { value: 1 },
      maxDepth: { value: side.maxDepth },
      cDeep: { value: new Color(0x1d46c8) },
      cShallow: { value: new Color(0x7fd6ff) },
      cSignal: { value: COLORS.signal },
      cIntended: { value: COLORS.intended },
      cAmbient: { value: COLORS.ambient },
      glowOnly: { value: 0 },
      hot: { value: -1 },
    });
    const dom = new ShaderMaterial({ vertexShader: DOM_VS, fragmentShader: DOM_FS, uniforms: domU(), ...common, blending: AdditiveBlending, side: DoubleSide });
    const domGlow = new ShaderMaterial({ vertexShader: DOM_VS, fragmentShader: DOM_FS, uniforms: domU(), ...common, blending: AdditiveBlending, side: DoubleSide });
    domGlow.uniforms.glowOnly!.value = 1;
    const domMesh = new Mesh(ig, dom);
    domMesh.frustumCulled = false;
    const domGlowMesh = new Mesh(ig, domGlow);
    domGlowMesh.frustumCulled = false;
    domGlowMesh.layers.set(GLOW);
    layers[1]!.add(domMesh, domGlowMesh);

    // 2 · Accessibility tree: named nodes as points of light, joined to their parents.
    const placed = side.ax.nodes.filter((n) => n.b);
    const pos: number[] = [],
      named: number[] = [],
      pyA: number[] = [];
    for (const n of placed) {
      const b = n.b!;
      pos.push(X(b[0]! + b[2]! / 2), Y(b[1]! + b[3]! / 2), 0);
      named.push(n.name ? 1 : 0);
      pyA.push(b[1]! + b[3]! / 2);
    }
    const pg = new BufferGeometry();
    pg.setAttribute('position', new Float32BufferAttribute(pos, 3));
    pg.setAttribute('named', new Float32BufferAttribute(named, 1));
    pg.setAttribute('pageY', new Float32BufferAttribute(pyA, 1));
    const ax = new ShaderMaterial({
      vertexShader: AX_VS,
      fragmentShader: AX_FS,
      ...common,
      blending: AdditiveBlending,
      uniforms: {
        laser: { value: -100 },
        sep: { value: 1 },
        layerZ: { value: LAYER_Z[2] },
        peelAll: { value: 0 },
        size: { value: 0.55 },
        vh: { value: 800 },
        color: { value: COLORS.ax },
        opacity: { value: 1 },
      },
    });
    const pts = new Points(pg, ax);
    pts.frustumCulled = false;
    // Edges: each node to the nearest preceding node of smaller depth (its parent in tree order).
    const lp: number[] = [],
      ly: number[] = [],
      lz: number[] = [];
    const all = side.ax.nodes;
    all.forEach((n, i) => {
      if (!n.b) return;
      let j = i - 1;
      while (j >= 0 && (all[j]!.d >= n.d || !all[j]!.b)) j--;
      if (j < 0) return;
      const a = all[j]!.b!,
        b = n.b;
      lp.push(X(a[0]! + a[2]! / 2), Y(a[1]! + a[3]! / 2), 0, X(b[0]! + b[2]! / 2), Y(b[1]! + b[3]! / 2), 0);
      ly.push(a[1]! + a[3]! / 2, b[1]! + b[3]! / 2);
      lz.push(1, 1);
    });
    const lg = new BufferGeometry();
    lg.setAttribute('position', new Float32BufferAttribute(lp, 3));
    lg.setAttribute('pageY', new Float32BufferAttribute(ly, 1));
    lg.setAttribute('zk', new Float32BufferAttribute(lz, 1));
    const axLines = new ShaderMaterial({
      vertexShader: LINE_VS,
      fragmentShader: LINE_FS,
      ...common,
      blending: AdditiveBlending,
      uniforms: { laser: { value: -100 }, sep: { value: 1 }, layerZ: { value: LAYER_Z[2] }, peelAll: { value: 0 }, color: { value: COLORS.ax.clone().multiplyScalar(0.55) }, opacity: { value: 1 } },
    });
    const edges = new LineSegments(lg, axLines);
    edges.frustumCulled = false;
    layers[2]!.add(pts, edges);

    // 3 · Performance: the request waterfall as solid bars; production as a ghost lane under the preview's.
    const wf = side.waterfall,
      other = spec.production.waterfall;
    const scale = Math.max(...[...spec.production.waterfall, ...spec.preview.waterfall].map((b) => b.start + b.duration));
    const left = 560,
      right = VW - 90,
      top = 150,
      row = 170;
    const sx = (ms: number) => left + (ms / scale) * (right - left);
    const bars: { b: number[]; tint: Color }[] = [];
    const TYPE = (t: string) => (t === 'document' ? new Color(0xe9eef2) : t === 'script' ? new Color(0x8fb6ff) : t === 'link' ? new Color(0xc7d3de) : new Color(0x9fe8c9));
    wf.forEach((b, i) => {
      const y = top + i * row;
      bars.push({ b: [sx(b.start), y + 34, Math.max(6, sx(b.start + b.duration) - sx(b.start)), 34], tint: TYPE(b.type) });
      const o = other[i];
      if (name === 'preview' && o) bars.push({ b: [sx(o.start), y + 82, Math.max(6, sx(o.start + o.duration) - sx(o.start)), 14], tint: new Color(0x3a4756) });
    });
    const bg = new InstancedBufferGeometry();
    bg.copy(new BoxGeometry(1, 1, 1) as unknown as InstancedBufferGeometry);
    bg.setAttribute('box', new InstancedBufferAttribute(new Float32Array(bars.flatMap((x) => x.b)), 4));
    bg.setAttribute('tint', new InstancedBufferAttribute(new Float32Array(bars.flatMap((x) => [x.tint.r, x.tint.g, x.tint.b])), 3));
    bg.instanceCount = bars.length;
    const barsMat = new ShaderMaterial({
      vertexShader: BARS_VS,
      fragmentShader: BARS_FS,
      transparent: true,
      depthWrite: false,
      uniforms: { laser: { value: -100 }, sep: { value: 1 }, layerZ: { value: LAYER_Z[3] }, peelAll: { value: 0 }, opacity: { value: 1 } },
    });
    const barMesh = new Mesh(bg, barsMat);
    barMesh.frustumCulled = false;
    const tick = scale > 60 ? 20 : 10;
    const labels = textTexture(VW, VH, (g) => {
      g.textBaseline = 'middle';
      g.strokeStyle = 'rgba(154,165,175,.35)';
      g.lineWidth = 1.5;
      g.textAlign = 'center';
      g.font = '22px "Geist Mono", ui-monospace, monospace';
      g.fillStyle = '#7D8994';
      for (let t = 0; t <= scale; t += tick) {
        g.beginPath();
        g.moveTo(sx(t), 110);
        g.lineTo(sx(t), VH - 80);
        g.stroke();
      }
    });
    const barLabels = new MeshBasicMaterial({ map: labels, transparent: true, depthWrite: false, side: DoubleSide });
    const labelMesh = new Mesh(new PlaneGeometry(PW, PH), barLabels);
    labelMesh.position.z = 0.0;
    const perfGroup = new Group();
    perfGroup.add(barMesh, labelMesh);
    labelMesh.onBeforeRender = () => {
      labelMesh.position.z =
        LAYER_Z[3]! * (barsMat.uniforms.sep!.value as number) * Math.max(barsMat.uniforms.peelAll!.value as number, clamp(((barsMat.uniforms.laser!.value as number) - 40) / (VH - 40))) + 0.005;
    };
    layers[3]!.add(perfGroup);

    // The laser: a horizontal sheet of light through the whole stack.
    const sheet = new ShaderMaterial({
      vertexShader: FACE_VS,
      fragmentShader: SHEET_FS,
      ...common,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: { opacity: { value: 0 }, color: { value: COLORS.beam } },
    });
    const sheetMesh = new Mesh(new PlaneGeometry(PW + 2.4, LAYER_Z[3]! + 1.6), sheet);
    sheetMesh.rotation.x = -Math.PI / 2;
    sheetMesh.position.z = (LAYER_Z[3]! + 1.6) / 2 - 0.4;
    sheetMesh.layers.enable(GLOW);
    sheetMesh.name = 'sheet';
    root.add(sheetMesh);

    return { root, layers, face, faceGlow, body, dom, domGlow, ax, axLines, bars: barsMat, barLabels, sheet, domCenter };
  }

  /** World position of a page point (px) on a stack's layer, at the current separation. */
  anchor(stack: 'P' | 'Q', layer: number, px: number, py: number, out: Vector3, lift = 0): Vector3 {
    const s = this[stack];
    const st = this.state;
    const peel = stack === 'P' ? 1 : clamp((st.laser - py + 10) / 130);
    return s.root.localToWorld(out.set(X(px), Y(py), (LAYER_Z[layer]! * peel + lift) * st.sep + 0.05));
  }

  private setStack(s: Stack, st: State, peelAll: number, opacity: number, p: number) {
    const laser = peelAll > 0 ? VH + 400 : st.laser;
    for (const m of [s.dom, s.domGlow, s.ax, s.axLines, s.bars]) {
      m.uniforms.laser!.value = laser;
      m.uniforms.sep!.value = st.sep;
      m.uniforms.peelAll!.value = peelAll;
    }
    for (const m of [s.dom, s.domGlow]) {
      m.uniforms.payoff!.value = st.payoff;
    }
    s.face.uniforms.laser!.value = st.laser;
    s.faceGlow.uniforms.laser!.value = st.laser;
    const scanOn = peelAll > 0 ? 0 : st.scanOn;
    s.face.uniforms.scanOn!.value = scanOn;
    s.faceGlow.uniforms.scanOn!.value = scanOn;
    s.face.uniforms.dim!.value = st.dimPage;
    const litK = peelAll > 0 ? st.payoff * 0.8 : st.payoff;
    s.face.uniforms.litK!.value = litK;
    s.faceGlow.uniforms.litK!.value = litK * 0.9;
    s.face.uniforms.opacity!.value = opacity;
    s.faceGlow.uniforms.opacity!.value = opacity;
    s.body.opacity = opacity;
    const sepVis = st.sep;
    const dimMatch = lerp(1, 0.55, st.payoff);
    s.dom.uniforms.opacity!.value = opacity * st.em[1]! * sepVis;
    s.domGlow.uniforms.opacity!.value = opacity * sepVis;
    s.ax.uniforms.opacity!.value = opacity * st.em[2]! * lerp(1, 0.15, st.payoff) * sepVis;
    s.axLines.uniforms.opacity!.value = opacity * st.em[2]! * 0.8 * lerp(1, 0.12, st.payoff) * sepVis;
    s.bars.uniforms.opacity!.value = opacity * st.em[3]! * lerp(1, 0.18, st.payoff) * sepVis * sepVis;
    s.barLabels.opacity = opacity * st.em[3]! * lerp(1, 0.12, st.payoff) * sepVis * (s === this.P ? 0.0 : 1) * (peelAll > 0 ? 1 : clamp((st.laser - 100) / 300));
    s.sheet.uniforms.opacity!.value = scanOn * opacity;
    const sheetMesh = s.root.getObjectByName('sheet')!;
    sheetMesh.position.y = Y(Math.max(-50, Math.min(VH + 50, st.laser)));
    sheetMesh.visible = scanOn > 0.01;
    void dimMatch;
    void p;
  }

  apply(p: number, aspect: number, narrow: boolean): void {
    const st = (this.state = stateAt(p));
    // Stacks: the preview turns to three-quarter and stays the subject; production arrives from the left.
    const qx = lerp(0, 1.6, st.prodIn) * (1 - st.prodOut);
    this.Q.root.position.set(qx, 0, 0);
    this.Q.root.rotation.set(0, lerp(0, -0.18, st.turn) * (1 - st.prodOut), 0);
    const px = lerp(-34, -16.5, st.prodIn) - st.prodOut * 14;
    this.P.root.position.set(px, 0, lerp(-6, -1.5, st.prodIn));
    this.P.root.rotation.set(0, -0.18, 0);
    const prodOpacity = st.prodIn * (1 - st.prodOut);
    this.P.root.visible = prodOpacity > 0.003;
    this.setStack(this.Q, st, 0, 1, p);
    // The far stack sits deeper in the haze.
    this.setStack(this.P, st, 1, prodOpacity * 0.82, p);
    for (const [i, m] of this.pinMats.entries()) m.uniforms.opacity!.value = clamp(st.pins * 1.4 - i * 0.08) * (this.hot && scan.tags[i]!.id !== this.hot ? 0.35 : 1);
    this.pinGroup.visible = st.pins > 0.002;

    // Camera: a continuous path through key poses (Catmull-Rom on each parameter).
    const keys: [number, number[]][] = [
      // p,  yaw, pitch, viewW, viewH, tx, ty, tz
      [0.0, [0.0, 0.02, 15.0, 9.6, 0, 0, 0]],
      [0.16, [0.72, 0.22, 17.0, 11.6, 0.2, 0, 2.2]],
      [0.33, [0.98, 0.27, 16.8, 11.4, 0.0, 0.0, 3.4]],
      [0.46, [1.08, 0.3, 17.2, 11.6, -0.2, 0.0, 4.0]],
      [0.57, [1.0, 0.32, 19, 12.6, -0.6, 0, 3.6]],
      [0.7, [0.5, 0.34, 30.5, 13.6, -7.0, -0.4, 1.6]],
      [0.8, [0.36, 0.3, 26, 12.8, -3.6, -0.2, 2.2]],
      [0.9, [0.18, 0.15, 19, 11.4, -0.4, 0, 0.8]],
      [1.0, [0.08, 0.05, 15.6, 10.0, 0.1, 0, 0.1]],
    ];
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1]![0]) i++;
    const k0 = keys[Math.max(0, i - 1)]![1],
      k1 = keys[i]![1],
      k2 = keys[i + 1]![1],
      k3 = keys[Math.min(keys.length - 1, i + 2)]![1];
    const t = clamp((p - keys[i]![0]) / (keys[i + 1]![0] - keys[i]![0]));
    const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    const c = k1.map((_, j) => cr(k0[j]!, k1[j]!, k2[j]!, k3[j]!));
    const [yaw, pitch, vw, vh, tx, ty, tz] = c as [number, number, number, number, number, number, number];
    const fov = (this.camera.fov * Math.PI) / 180;
    const fitW = narrow ? vw * 0.86 : vw;
    const dist = Math.max(vh / 2 / Math.tan(fov / 2), fitW / 2 / (Math.tan(fov / 2) * aspect)) * 1.02;
    this.camera.aspect = aspect;
    this.camera.position.set(tx + Math.sin(yaw) * Math.cos(pitch) * dist, ty + Math.sin(pitch) * dist, tz + Math.cos(yaw) * Math.cos(pitch) * dist);
    this.camera.lookAt(tx, ty, tz);
    this.camera.updateProjectionMatrix();
    this.backdrop.position.set(tx - Math.sin(yaw) * 60, ty - 4, tz - Math.cos(yaw) * 60);
    this.backdrop.lookAt(this.camera.position);
    ((this.floor.material as ShaderMaterial).uniforms.origin!.value as Vector3).set(tx, 0, tz);
    const depth = LAYER_Z[3]! * st.sep;
    this.shadow.position.set(qx, -PH / 2 - 1.09, depth / 2);
    this.shadow.scale.set(PW * 1.25, Math.max(2.2, depth + 2.4), 1);
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    for (const s of [this.Q, this.P]) s.ax.uniforms.vh!.value = 900;

    this.updateThreads(st);
  }

  setViewportHeight(h: number): void {
    for (const s of [this.Q, this.P]) s.ax.uniforms.vh!.value = h;
  }

  private updateThreads(st: State) {
    const show = st.threads;
    this.faint.visible = this.ribbons.visible = show > 0.002;
    if (!this.faint.visible) return;
    const { a, b, c, d, e, f } = this.tmp;
    const curve = (t: number, p0: Vector3, p1: Vector3, out: Vector3) => {
      // A quadratic arc lifted toward the camera.
      const mx = (p0.x + p1.x) / 2,
        my = (p0.y + p1.y) / 2 + 1.2,
        mz = Math.max(p0.z, p1.z) + 3.2;
      const u = 1 - t;
      return out.set(u * u * p0.x + 2 * u * t * mx + t * t * p1.x, u * u * p0.y + 2 * u * t * my + t * t * p1.y, u * u * p0.z + 2 * u * t * mz + t * t * p1.z);
    };
    const end = (stack: 'P' | 'Q', id: number, out: Vector3) => {
      const m = this[stack].domCenter.get(id)!;
      const s = this[stack];
      return s.root.localToWorld(out.set(X(m.x), Y(m.y), (LAYER_Z[1]! + m.d * 0.07 + (m.moved ? st.payoff * 1.1 : 0)) * st.sep));
    };
    const SEG = 18;
    const fp = this.faint.geometry.getAttribute('position') as BufferAttribute;
    let k = 0;
    for (const [pi, qi] of this.faintData) {
      if (!this.P.domCenter.has(pi) || !this.Q.domCenter.has(qi)) {
        for (let s = 0; s < SEG * 2; s++) fp.setXYZ(k++, 0, 0, 0);
        continue;
      }
      end('P', pi, a);
      end('Q', qi, b);
      for (let s = 0; s < SEG; s++) {
        const t0 = (s / SEG) * show,
          t1 = ((s + 1) / SEG) * show;
        curve(t0, a, b, c);
        curve(t1, a, b, d);
        fp.setXYZ(k++, c.x, c.y, c.z);
        fp.setXYZ(k++, d.x, d.y, d.z);
      }
    }
    fp.needsUpdate = true;
    (this.faint.material as LineBasicMaterial).opacity = show * lerp(0.35, 0.07, st.payoff);

    const RS = 28;
    const pos = this.ribbonGeo.getAttribute('position') as BufferAttribute,
      col = this.ribbonGeo.getAttribute('c') as BufferAttribute,
      al = this.ribbonGeo.getAttribute('a') as BufferAttribute;
    const cam = this.camera.position;
    let v = 0;
    const push = (p: Vector3, cc: Color, aa: number) => {
      pos.setXYZ(v, p.x, p.y, p.z);
      col.setXYZ(v, cc.r, cc.g, cc.b);
      al.setX(v, aa);
      v++;
    };
    for (const r of this.ribbonData) {
      end('P', r.p, a);
      end('Q', r.q, b);
      const color = CLS_COLOR(r.c);
      const w = (r.c === 'unintended_change' ? 0.016 : 0.013) * (0.7 + 0.3 * st.payoff);
      const alpha = show * lerp(0.35, 0.5, st.payoff) * (this.hot ? 0.3 : 1);
      for (let s = 0; s < RS; s++) {
        const t0 = (s / RS) * show,
          t1 = ((s + 1) / RS) * show;
        curve(t0, a, b, c);
        curve(t1, a, b, d);
        e.subVectors(d, c);
        f.subVectors(cam, c);
        e.cross(f).normalize().multiplyScalar(w);
        const c0 = c.clone().add(e),
          c1 = c.clone().sub(e),
          d0 = d.clone().add(e),
          d1 = d.clone().sub(e);
        push(c0, color, alpha);
        push(c1, color, alpha);
        push(d0, color, alpha);
        push(c1, color, alpha);
        push(d1, color, alpha);
        push(d0, color, alpha);
      }
    }
    pos.needsUpdate = col.needsUpdate = al.needsUpdate = true;
  }
}

export const counts = {
  dom: spec.preview.dom.length,
  ax: spec.preview.ax.total,
  axNamed: spec.preview.ax.nodes.filter((n) => n.name && n.b).length,
  requests: spec.preview.waterfall.length,
  shas: { production: spec.production.sha.slice(0, 7), preview: spec.preview.sha.slice(0, 7) },
};
/** One label per request, anchored at the end of the preview's bar (HTML, so it stays legible at any angle). */
const WF = { left: 560, right: VW - 90, top: 150, row: 170, scale: Math.max(...[...spec.production.waterfall, ...spec.preview.waterfall].map((b) => b.start + b.duration)) };
export const perfLabels = spec.preview.waterfall.map((b, i) => {
  const o = spec.production.waterfall[i];
  const x = WF.left + ((b.start + b.duration) / WF.scale) * (WF.right - WF.left);
  return { head: `${b.type} · ${b.path}`, text: `${b.bytes.toLocaleString('en-GB')} B · ${b.duration} ms${o ? ` (production ${o.duration} ms)` : ''}`, x, y: WF.top + i * WF.row + 51 };
});
export const axLabels = spec.preview.ax.nodes
  .filter((n) => n.name && n.b && ['button', 'region', 'heading', 'textbox', 'navigation'].includes(n.role))
  .slice(0, 7)
  .map((n) => ({ role: n.role, name: n.name, b: n.b! }));
