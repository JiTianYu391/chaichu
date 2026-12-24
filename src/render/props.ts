import * as THREE from 'three';
import type { V3 } from '../core/math';
import { box, stripeTexture } from './scenery';

const YEL = 0xf2b01e, DARK = 0x2e3136, STEEL = 0x8d969c, GLASS = 0x9fd0dd;

function wheels(g: THREE.Group, xs: number[], zs: number[], r: number, w: number): void {
  const geo = new THREE.CylinderGeometry(r, r, w, 10).rotateZ(Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ color: 0x26282b, flatShading: true });
  for (const x of xs) for (const z of zs) { const m = new THREE.Mesh(geo, mat); m.position.set(x, r, z); m.castShadow = true; g.add(m); }
}

function tracks(g: THREE.Group, x: number, len: number, h: number, w: number): void {
  for (const s of [-1, 1]) {
    g.add(box(w, h * 0.8, len, DARK, s * x, h * 0.5, 0), box(w * 1.04, h, len * 0.72, 0x3b3f45, s * x, h * 0.5, 0));
    for (let i = -1; i <= 1; i++) g.add(box(w * 1.12, h * 0.4, h * 0.4, STEEL, s * x, h * 0.45, i * len * 0.28));
  }
}

/** 铝合金梯子，原点在脚下，踏面朝 +Z */
export function ladderModel(h: number): THREE.Group {
  const g = new THREE.Group();
  for (const x of [-0.24, 0.24]) g.add(box(0.06, h, 0.05, 0xe0a52a, x, h / 2, 0));
  for (let y = 0.3; y < h - 0.1; y += 0.32) g.add(box(0.44, 0.045, 0.045, 0xc9ced2, 0, y, 0));
  return g;
}

/** 公司皮卡，车头朝 -Z */
export function pickup(): THREE.Group {
  const g = new THREE.Group();
  g.add(
    box(1.9, 0.55, 4.6, 0xd8482f, 0, 0.72, 0), box(1.8, 0.75, 1.7, 0xd8482f, 0, 1.35, -0.35),
    box(1.82, 0.5, 1.4, GLASS, 0, 1.42, -0.35), box(1.7, 0.08, 1.6, 0xc03c25, 0, 1.76, -0.35),
    box(1.6, 0.06, 1.9, DARK, 0, 1.01, 1.3), box(0.1, 0.35, 2, 0xd8482f, -0.9, 1.15, 1.3), box(0.1, 0.35, 2, 0xd8482f, 0.9, 1.15, 1.3), box(1.9, 0.35, 0.1, 0xd8482f, 0, 1.15, 2.28),
    box(1.95, 0.2, 0.2, STEEL, 0, 0.55, -2.35), box(0.35, 0.18, 0.06, 0xfff4c8, -0.65, 0.85, -2.32, 0x887744), box(0.35, 0.18, 0.06, 0xfff4c8, 0.65, 0.85, -2.32, 0x887744),
    box(0.7, 0.14, 0.25, YEL, 0, 1.88, -0.3, 0x5a3c00),
    box(0.5, 0.4, 0.8, 0x7a5a3c, -0.4, 1.22, 1.5), box(0.12, 0.12, 1.5, 0x9b7a4e, 0.45, 1.12, 1.2), box(0.42, 0.28, 0.28, STEEL, 0.45, 1.2, 0.55),
  );
  wheels(g, [-0.88, 0.88], [-1.5, 1.45], 0.4, 0.3);
  return g;
}

export function dozerModel(): THREE.Group {
  const g = new THREE.Group();
  tracks(g, 0.85, 3, 0.85, 0.5);
  g.add(
    box(1.25, 0.75, 1.7, YEL, 0, 1.1, -0.55), box(1.3, 0.12, 1.75, DARK, 0, 1.52, -0.55),
    box(1.4, 1.15, 1.2, YEL, 0, 1.45, 0.85), box(1.44, 0.62, 1.05, GLASS, 0, 1.68, 0.85), box(1.55, 0.12, 1.4, YEL, 0, 2.1, 0.85),
    box(0.12, 0.7, 0.12, DARK, 0.4, 1.9, -0.9), box(0.3, 0.12, 0.12, 0xff7b1a, 0, 2.22, 0.85, 0x883300),
  );
  const blade = new THREE.Group();
  const bm = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.05, 0.14), new THREE.MeshLambertMaterial({ color: STEEL }));
  bm.castShadow = true;
  const strip = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.16, 0.16), new THREE.MeshLambertMaterial({ map: stripeTexture('#f4c021', '#2c2d30') }));
  strip.position.y = 0.48;
  blade.add(bm, strip, box(2.85, 0.12, 0.3, DARK, 0, -0.5, -0.05));
  blade.position.set(0, 0.68, -1.95);
  g.add(blade, box(0.16, 0.2, 1.3, STEEL, -1, 0.55, -1.35), box(0.16, 0.2, 1.3, STEEL, 1, 0.55, -1.35));
  return g;
}

/** 杆件：把单位高度的盒子拉到两点之间 */
class Strut {
  readonly mesh: THREE.Mesh;
  constructor(w: number, color: number, parent: THREE.Object3D) {
    this.mesh = box(w, 1, w, color);
    parent.add(this.mesh);
  }
  private static up = new THREE.Vector3(0, 1, 0);
  set(a: THREE.Vector3, b: THREE.Vector3): void {
    const d = b.clone().sub(a);
    const l = Math.max(0.01, d.length());
    this.mesh.position.copy(a).addScaledVector(d, 0.5);
    this.mesh.quaternion.setFromUnitVectors(Strut.up, d.divideScalar(l));
    this.mesh.scale.set(1, l, 1);
  }
}

/** 破碎锤：履带底盘 + 两段机械臂 + 凿头，臂架用两杆反解够到目标 */
export class Breaker {
  readonly group = new THREE.Group();
  private base = new THREE.Group();
  private top = new THREE.Group();
  private arm: Strut;
  private fore: Strut;
  private head: Strut;
  private bit: Strut;
  private pos = new THREE.Vector3();
  private tip = new THREE.Vector3(0, 3, 0);
  private shown = false;
  private yaw = 0;

  constructor() {
    tracks(this.base, 0.95, 3.2, 0.8, 0.55);
    this.top.add(box(2.1, 0.9, 2.6, YEL, 0, 1.35, 0.3), box(0.95, 1.1, 1.2, YEL, -0.55, 1.95, -0.45), box(0.98, 0.7, 1.0, GLASS, -0.55, 2.1, -0.5), box(2, 0.7, 0.7, DARK, 0, 1.3, 1.7));
    this.base.add(this.top);
    this.group.add(this.base);
    this.arm = new Strut(0.36, YEL, this.group);
    this.fore = new Strut(0.28, YEL, this.group);
    this.head = new Strut(0.4, DARK, this.group);
    this.bit = new Strut(0.13, STEEL, this.group);
    this.group.visible = false;
  }

  update(dt: number, target: { p: V3; n: V3 } | null, view: THREE.Vector3, working: boolean, t: number): void {
    if (!target) { if (this.shown) this.pose(this.tip.clone().lerp(new THREE.Vector3(this.pos.x, 3.6, this.pos.z).add(new THREE.Vector3(-Math.sin(this.yaw) * 3, 0, -Math.cos(this.yaw) * 3)), Math.min(1, dt * 1.5)), 0); return; }
    const p = new THREE.Vector3(target.p.x, target.p.y, target.p.z);
    const out = Math.abs(target.n.y) > 0.75 ? new THREE.Vector3(view.x - p.x, 0, view.z - p.z) : new THREE.Vector3(target.n.x, 0, target.n.z);
    if (out.lengthSq() < 0.01) out.set(0, 0, 1);
    out.normalize();
    const want = new THREE.Vector3(p.x, 0, p.z).addScaledVector(out, 4.2 + Math.max(0, p.y - 4) * 0.35);
    if (!this.shown) { this.pos.copy(want).addScaledVector(out, 3); this.shown = true; this.group.visible = true; this.tip.copy(p).addScaledVector(out, 2); }
    this.pos.lerp(want, 1 - Math.exp(-dt * 5));
    this.yaw = Math.atan2(this.pos.x - p.x, this.pos.z - p.z);
    this.pose(this.tip.lerp(p, 1 - Math.exp(-dt * 11)), working ? Math.sin(t * 70) * 0.05 : 0);
  }

  private pose(tip: THREE.Vector3, jitter: number): void {
    this.tip.copy(tip);
    this.base.position.copy(this.pos);
    this.base.rotation.y = this.yaw;
    const dir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const S = this.pos.clone().addScaledVector(dir, 0.7);
    S.y = 1.7;
    const H = tip.clone().addScaledVector(dir, -1.15);
    H.y += tip.y > 3 ? -0.35 : 0.55;
    const d = Math.max(0.5, S.distanceTo(H));
    const L1 = Math.max(2.6, d * 0.62), L2 = Math.max(2.1, d * 0.56);
    const a = Math.min(L1, (d * d + L1 * L1 - L2 * L2) / (2 * d));
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const u = H.clone().sub(S).normalize();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(u, -u.y).normalize();
    const E = S.clone().addScaledVector(u, a).addScaledVector(up, h);
    this.arm.set(S, E);
    this.fore.set(E, H);
    const hd = tip.clone().sub(H).normalize();
    const M = H.clone().addScaledVector(hd, 0.72 + jitter);
    this.head.set(H.clone().addScaledVector(hd, jitter), M);
    this.bit.set(M, tip.clone().addScaledVector(hd, jitter * 1.5));
  }
  reset(): void { this.shown = false; this.group.visible = false; }
}

/** 履带吊 + 钢丝绳 + 铁球 */
export class Crane {
  readonly group = new THREE.Group();
  private base = new THREE.Group();
  private boom: Strut;
  private boom2: Strut;
  private cable: Strut;
  private stay: Strut;
  private ball: THREE.Mesh;

  constructor() {
    tracks(this.base, 1.4, 4.4, 1, 0.7);
    this.base.add(box(2.8, 1.3, 3.6, 0x3c78a8, 0, 1.8, 0.2), box(1, 1.3, 1.3, 0x3c78a8, -0.8, 2.6, -1.2), box(1.03, 0.8, 1.1, GLASS, -0.8, 2.75, -1.25), box(2.6, 1, 0.9, DARK, 0, 1.75, 2.1));
    this.group.add(this.base);
    this.boom = new Strut(0.34, 0xe2e4e0, this.group);
    this.boom2 = new Strut(0.2, 0xd0502f, this.group);
    this.cable = new Strut(0.05, 0x222222, this.group);
    this.stay = new Strut(0.05, 0x222222, this.group);
    this.ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshLambertMaterial({ color: 0x3d4247, flatShading: true }));
    this.ball.castShadow = true;
    this.group.add(this.ball);
    this.group.visible = false;
  }

  update(b: { p: V3; q: { x: number; y: number; z: number; w: number }; tip: V3; dir: V3; rope: number; radius: number; attached: boolean } | null): void {
    this.group.visible = !!b;
    if (!b) return;
    const T = new THREE.Vector3(b.tip.x, b.tip.y, b.tip.z);
    const dir = new THREE.Vector3(b.dir.x, 0, b.dir.z);
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const base = new THREE.Vector3(T.x, 0, T.z).addScaledVector(dir, -(b.rope * 0.75 + 3)).addScaledVector(side, 4.5 + T.y * 0.12);
    this.base.position.copy(base);
    this.base.rotation.y = Math.atan2(base.x - T.x, base.z - T.z);
    const foot = base.clone().lerp(new THREE.Vector3(T.x, 0, T.z), 0.12);
    foot.y = 2.3;
    const mid = foot.clone().lerp(T, 0.55);
    this.boom.set(foot, mid);
    this.boom2.set(mid, T);
    this.stay.set(base.clone().setY(3.2), T);
    this.ball.position.set(b.p.x, b.p.y, b.p.z);
    this.ball.quaternion.set(b.q.x, b.q.y, b.q.z, b.q.w);
    this.ball.scale.setScalar(b.radius);
    this.cable.mesh.visible = true;
    if (b.attached) this.cable.set(T, this.ball.position.clone());
    else this.cable.set(T, T.clone().setY(T.y - 2));
  }
}

export function hammerModel(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.045, 0.9, 0.045, 0xa8763e, 0, 0.1, 0), box(0.15, 0.15, 0.34, 0x5a6168, 0, 0.56, 0), box(0.16, 0.16, 0.05, 0x9aa3a9, 0, 0.56, -0.17), box(0.052, 0.2, 0.052, 0x2c2d30, 0, -0.28, 0));
  g.traverse((o) => { o.castShadow = false; });
  return g;
}
export function remoteModel(color: number): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.24, 0.07, 0.34, 0x2f3338), box(0.2, 0.02, 0.13, color, 0, 0.045, -0.07, color), box(0.05, 0.06, 0.05, 0xd8482f, -0.06, 0.06, 0.09), box(0.05, 0.06, 0.05, YEL, 0.06, 0.06, 0.09), box(0.015, 0.26, 0.015, 0x111111, 0.1, 0.12, -0.15));
  g.traverse((o) => { o.castShadow = false; });
  return g;
}
export function chargeModel(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.34, 0.22, 0.16, 0xc93a2b), box(0.36, 0.06, 0.18, 0x2c2d30, 0, 0.05, 0), box(0.36, 0.06, 0.18, 0x2c2d30, 0, -0.07, 0), box(0.07, 0.07, 0.05, 0x7dff8a, 0.08, 0, 0.1, 0x22cc44));
  return g;
}
export function sprayModel(): THREE.Group {
  const g = new THREE.Group();
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 10), new THREE.MeshLambertMaterial({ color: 0xff7a1a }));
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 0.05, 8), new THREE.MeshLambertMaterial({ color: 0xeeeeee }));
  top.position.y = 0.13;
  g.add(can, top);
  return g;
}

/** 文字标牌（画布贴图） */
export function label(text: string, bg = '#1f2226', fg = '#ffffff', w = 128): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = w * 2; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.beginPath(); g.roundRect(4, 4, c.width - 8, 120, 30); g.fill();
  g.fillStyle = fg;
  g.font = '700 72px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: true }));
  s.renderOrder = 20;
  s.scale.set((0.5 * c.width) / 128, 0.5, 1);
  return s;
}

export function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const k of mats) { (k as THREE.MeshBasicMaterial).map?.dispose(); k.dispose(); }
  });
}
