/**
 * The account boundary: line work for the box, solid blocks for what runs
 * inside it, and one packet — a single review — walking the path.
 * The layout is declarative (see `blocks`, `outside`, `legs`).
 */
import {
  BoxGeometry, BufferGeometry, DirectionalLight, EdgesGeometry, Float32BufferAttribute, Group, HemisphereLight, LineBasicMaterial, LineDashedMaterial, Line,
  LineSegments, Mesh, MeshBasicMaterial, MeshLambertMaterial, OrthographicCamera, Scene, Vector3,
} from 'three';

const INK = 0x0f1412, MUTED = 0x56605a, CARD = 0xf6f7f4;
export const blocks = [
  { id: 'worker', label: 'Worker', x: -4.4, z: -1.9, w: 2.0, d: 1.5, h: 0.7 },
  { id: 'agent', label: 'Agent · per repository', x: -4.4, z: 1.9, w: 2.0, d: 1.5, h: 1.0 },
  { id: 'workflow', label: 'Workflow', x: -1.3, z: -1.9, w: 2.0, d: 1.5, h: 0.5 },
  { id: 'browser', label: 'Browser Run', x: 1.8, z: -1.9, w: 2.0, d: 1.5, h: 1.1 },
  { id: 'perf', label: 'Performance runner', x: 4.7, z: -1.9, w: 1.6, d: 1.5, h: 0.8 },
  { id: 'd1', label: 'D1', x: 1.8, z: 1.9, w: 1.4, d: 1.4, h: 0.45 },
  { id: 'r2', label: 'R2', x: 4.2, z: 1.9, w: 1.9, d: 1.4, h: 0.9 },
  { id: 'ai', label: 'Workers AI', x: -1.3, z: 1.9, w: 2.0, d: 1.5, h: 0.6 },
] as const;
export const outside = [
  { id: 'github', label: 'GitHub', x: -9.6, z: -1.9, w: 2.0, d: 1.5 },
  { id: 'sites', label: 'Sites being reviewed', x: 1.8, z: -7.2, w: 3.2, d: 1.5 },
  { id: 'model', label: 'Your model provider', x: -1.3, z: 7.2, w: 2.6, d: 1.5 },
] as const;
const BOX = { w: 13.4, d: 8.6, h: 2.3 };
type Id = (typeof blocks)[number]['id'] | (typeof outside)[number]['id'];
/** Six legs, matching the six steps in the page. */
export const legs: Id[][] = [
  ['github', 'worker'],
  ['worker', 'agent'],
  ['agent', 'workflow', 'browser', 'sites', 'browser'],
  ['browser', 'r2', 'd1'],
  ['d1', 'ai', 'model', 'ai'],
  ['ai', 'workflow', 'worker', 'github'],
];

export class Boundary {
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  private packet: Group;
  private key: Mesh;
  private pos = new Map<string, Vector3>();
  private walked: Line;
  private points: Vector3[][];
  readonly anchors: { id: string; label: string; at: Vector3; cls: string }[] = [];
  packetAt = new Vector3();

  constructor() {
    this.scene.add(new HemisphereLight(0xffffff, 0xc9cec8, 2.2));
    const key = new DirectionalLight(0xffffff, 1.6); key.position.set(-5, 10, 4); this.scene.add(key);
    const ink = new LineBasicMaterial({ color: INK });
    const faint = new LineBasicMaterial({ color: MUTED, transparent: true, opacity: 0.55 });

    // The boundary itself, in line work.
    const shell = new LineSegments(new EdgesGeometry(new BoxGeometry(BOX.w, BOX.h, BOX.d)), ink); shell.position.y = BOX.h / 2; this.scene.add(shell);
    const floor = new Mesh(new BoxGeometry(BOX.w, 0.02, BOX.d), new MeshBasicMaterial({ color: 0xe4e7e2 })); floor.position.y = -0.012; this.scene.add(floor);
    this.anchors.push({ id: 'title', label: 'Your Cloudflare account', at: new Vector3(-BOX.w / 2, BOX.h, -BOX.d / 2), cls: 'title' });

    const card = new MeshLambertMaterial({ color: CARD });
    for (const b of blocks) {
      const g = new BoxGeometry(b.w, b.h, b.d);
      const m = new Mesh(g, card); m.position.set(b.x, b.h / 2, b.z);
      const e = new LineSegments(new EdgesGeometry(g), ink); e.position.copy(m.position);
      this.scene.add(m, e);
      this.pos.set(b.id, new Vector3(b.x, b.h + 0.02, b.z));
      this.anchors.push({ id: b.id, label: b.label, at: new Vector3(b.x - b.w / 2, 0, b.z + b.d / 2), cls: 'below' });
    }
    for (const o of outside) {
      const g = new BoxGeometry(o.w, 0.02, o.d);
      const e = new LineSegments(new EdgesGeometry(g), faint); e.position.set(o.x, 0, o.z); this.scene.add(e);
      this.pos.set(o.id, new Vector3(o.x, 0.03, o.z));
      this.anchors.push({ id: o.id, label: o.label, at: new Vector3(o.x - o.w / 2, 0, o.z + o.d / 2), cls: 'out below' });
    }

    // The path, dashed where it has not been walked yet.
    this.points = legs.map((leg) => leg.map((id) => this.pos.get(id)!.clone()));
    const all = this.points.flat();
    const dashed = new Line(new BufferGeometry().setFromPoints(all), new LineDashedMaterial({ color: MUTED, dashSize: 0.14, gapSize: 0.12, transparent: true, opacity: 0.8 }));
    dashed.computeLineDistances(); this.scene.add(dashed);
    const wg = new BufferGeometry(); wg.setAttribute('position', new Float32BufferAttribute(new Float32Array((all.length + 2) * 3), 3));
    this.walked = new Line(wg, new LineBasicMaterial({ color: INK })); this.walked.frustumCulled = false; this.scene.add(this.walked);

    // One review.
    this.packet = new Group();
    const core = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), new MeshBasicMaterial({ color: INK })); core.position.y = 0.2;
    const halo = new LineSegments(new EdgesGeometry(new BoxGeometry(0.62, 0.02, 0.62)), ink);
    this.packet.add(core, halo); this.scene.add(this.packet);
    // The approval key, standing on the per-repository Agent.
    const a = this.pos.get('agent')!;
    this.key = new Mesh(new BoxGeometry(0.08, 0.5, 0.26), new MeshBasicMaterial({ color: INK })); this.key.position.set(a.x + 0.55, a.y + 0.27, a.z - 0.35); this.scene.add(this.key);
    this.anchors.push({ id: 'key', label: 'approve', at: new Vector3(a.x + 0.55, a.y + 0.56, a.z - 0.35), cls: 'key' });
    this.set(0);
  }

  /** u in [0, 6]: whole numbers are the starts of the six steps. */
  set(u: number): void {
    const leg = Math.min(legs.length - 1, Math.floor(u)); const f = Math.min(1, u - leg);
    const pts = this.points[leg]!;
    const lens = pts.slice(1).map((p, i) => p.distanceTo(pts[i]!)); const total = lens.reduce((a, b) => a + b, 0);
    // The packet waits at the gate: the first 30% of the approval leg is the key turning.
    const gate = leg === 2 ? Math.max(0, (f - 0.25) / 0.75) : f;
    let d = gate * total, i = 0;
    while (i < lens.length - 1 && d > lens[i]!) { d -= lens[i]!; i++; }
    this.packetAt.lerpVectors(pts[i]!, pts[i + 1]!, lens[i]! ? Math.min(1, d / lens[i]!) : 0);
    this.packet.position.copy(this.packetAt);
    this.key.rotation.y = (leg === 1 ? f * 0.2 : leg === 2 ? 0.2 + Math.min(1, f / 0.25) * (Math.PI / 2 - 0.2) : leg > 2 ? Math.PI / 2 : 0);
    const done: Vector3[] = [];
    for (let k = 0; k < leg; k++) done.push(...this.points[k]!);
    done.push(...pts.slice(0, i + 1), this.packetAt);
    const attr = this.walked.geometry.getAttribute('position') as Float32BufferAttribute;
    done.forEach((p, k) => attr.setXYZ(k, p.x, p.y + 0.01, p.z));
    attr.needsUpdate = true; this.walked.geometry.setDrawRange(0, done.length);
  }

  frame(aspect: number): void {
    const halfW = 10.9, halfH = Math.max(halfW / aspect, 7.3);
    const w = Math.max(halfW, halfH * aspect);
    this.camera.left = -w; this.camera.right = w; this.camera.top = halfH; this.camera.bottom = -halfH;
    this.camera.position.set(20.6, 20.6, 26.2); this.camera.lookAt(-1.4, 0.6, 0.2);
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld(true); this.scene.updateMatrixWorld(true);
  }
}
