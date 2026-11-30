/**
 * The look: the scene rendered at full resolution with MSAA, a selective bloom
 * (only objects on layer 1 glow: the scan line, lit differences, threads,
 * accessibility points), then one composite pass with film grain and a
 * vignette, drawn into the stage's rectangle of the shared canvas.
 */
import {
  BufferGeometry, Float32BufferAttribute, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, Scene, ShaderMaterial, Vector2,
  WebGLRenderTarget, type Camera, type WebGLRenderer,
} from 'three';

export const GLOW = 1;

const tri = new BufferGeometry();
tri.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
const VS = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

function pass(fragmentShader: string, uniforms: Record<string, { value: unknown }>): { scene: Scene; mat: ShaderMaterial } {
  const mat = new ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, depthTest: false, depthWrite: false });
  const scene = new Scene(); const m = new Mesh(tri, mat); m.frustumCulled = false; scene.add(m);
  return { scene, mat };
}

const BLUR = `varying vec2 vUv; uniform sampler2D src; uniform vec2 dir;
void main(){
  vec3 c = texture2D(src, vUv).rgb * 0.2270270270;
  c += texture2D(src, vUv + dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(src, vUv - dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(src, vUv + dir * 3.2307692308).rgb * 0.0702702703;
  c += texture2D(src, vUv - dir * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const COMPOSITE = `varying vec2 vUv; uniform sampler2D base; uniform sampler2D b1; uniform sampler2D b2; uniform float strength; uniform float time; uniform float grain; uniform vec2 res;
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
void main(){
  vec3 c = texture2D(base, vUv).rgb;
  vec3 g = texture2D(b1, vUv).rgb * 0.75 + texture2D(b2, vUv).rgb * 0.55;
  c += g * strength;
  // Vignette: a soft fall-off of the key light toward the corners.
  vec2 q = vUv - 0.5; q.x *= res.x / res.y;
  c *= mix(1.0, 0.42, smoothstep(0.35, 1.05, length(q)));
  // Gentle shoulder so the hottest signal stays saturated instead of clipping to white.
  c = c / (1.0 + max(c - 0.85, 0.0) * 0.6);
  vec4 o = linearToOutputTexel(vec4(c, 1.0));
  float n = hash(vUv * res + fract(time) * 97.0) - 0.5;
  o.rgb += n * grain;
  gl_FragColor = vec4(o.rgb, 1.0);
}`;

export class Post {
  private main: WebGLRenderTarget;
  private glowRT: WebGLRenderTarget;
  private a: WebGLRenderTarget[];
  private b: WebGLRenderTarget[];
  private blur = pass(BLUR, { src: { value: null }, dir: { value: new Vector2() } });
  private comp = pass(COMPOSITE, { base: { value: null }, b1: { value: null }, b2: { value: null }, strength: { value: 1.0 }, time: { value: 0 }, grain: { value: 0.035 }, res: { value: new Vector2(1, 1) } });
  private size = new Vector2();
  strength = 0.75;
  grain = 0.035;

  constructor() {
    const opt = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false };
    this.main = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
    this.glowRT = new WebGLRenderTarget(1, 1, { ...opt, depthBuffer: true });
    this.a = [new WebGLRenderTarget(1, 1, opt), new WebGLRenderTarget(1, 1, opt)];
    this.b = [new WebGLRenderTarget(1, 1, opt), new WebGLRenderTarget(1, 1, opt)];
  }

  setSize(w: number, h: number): void {
    if (this.size.x === w && this.size.y === h) return;
    this.size.set(w, h);
    this.main.setSize(w, h);
    const hw = Math.max(1, Math.round(w / 2)), hh = Math.max(1, Math.round(h / 2));
    this.glowRT.setSize(hw, hh);
    for (const t of this.a) t.setSize(hw, hh);
    const qw = Math.max(1, Math.round(w / 6)), qh = Math.max(1, Math.round(h / 6));
    for (const t of this.b) t.setSize(qw, qh);
  }

  private blurInto(r: WebGLRenderer, src: WebGLRenderTarget, pair: WebGLRenderTarget[], passes: number): WebGLRenderTarget {
    const u = this.blur.mat.uniforms;
    let input = src;
    for (let i = 0; i < passes; i++) {
      u.src!.value = input.texture; (u.dir!.value as Vector2).set(1 / pair[0]!.width, 0);
      r.setRenderTarget(pair[0]!); r.render(this.blur.scene, quadCam);
      u.src!.value = pair[0]!.texture; (u.dir!.value as Vector2).set(0, 1 / pair[0]!.height);
      r.setRenderTarget(pair[1]!); r.render(this.blur.scene, quadCam);
      input = pair[1]!;
    }
    return pair[1]!;
  }

  /** Renders `scene` from `camera` into the viewport rectangle (in canvas pixels, origin bottom-left). */
  render(r: WebGLRenderer, scene: Scene, camera: Camera, vp: { x: number; y: number; w: number; h: number }, time: number): void {
    const prevMask = camera.layers.mask;
    r.setScissorTest(false);
    // 1. The scene.
    r.setRenderTarget(this.main); r.clear(); r.render(scene, camera);
    // 2. Only what glows, at half size.
    camera.layers.set(GLOW);
    const bg = scene.background; scene.background = null;
    r.setRenderTarget(this.glowRT); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    scene.background = bg;
    camera.layers.mask = prevMask;
    // 3. Two blur radii.
    const b1 = this.blurInto(r, this.glowRT, this.a, 2);
    const b2 = this.blurInto(r, b1, this.b, 3);
    // 4. Composite into the stage rectangle.
    const u = this.comp.mat.uniforms;
    u.base!.value = this.main.texture; u.b1!.value = b1.texture; u.b2!.value = b2.texture;
    u.strength!.value = this.strength; u.time!.value = time; u.grain!.value = this.grain; (u.res!.value as Vector2).set(vp.w, vp.h);
    r.setRenderTarget(null);
    r.setViewport(vp.x, vp.y, vp.w, vp.h); r.setScissor(vp.x, vp.y, vp.w, vp.h); r.setScissorTest(true);
    r.render(this.comp.scene, quadCam);
  }
}
