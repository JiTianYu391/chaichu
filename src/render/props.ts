import * as THREE from 'three';
import { OVERLAY } from './post';
import type { V3 } from '../core/math';
import { propMat } from './mats';
import { ballModel, craneBase, excavatorBase, latticeGeometry, limbModel, pinModel, ramModel, sheaveModel } from './models';

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4();
/** 让模型的 Y 轴从 a 指向 b，X 轴尽量贴近 side；返回长度 */
function span(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, side: THREE.Vector3, stretch = true): number {
  _y.copy(b).sub(a);
  const l = Math.max(0.01, _y.length());
  _y.divideScalar(l);
  _z.crossVectors(side, _y);
  if (_z.lengthSq() < 1e-6) _z.set(0, 0, 1); else _z.normalize();
  _x.crossVectors(_y, _z);
  o.position.copy(a);
  o.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  if (stretch) o.scale.set(1, l, 1);
  return l;
}

/** 油缸：缸筒长度固定，活塞杆随行程伸缩 */
class Ram {
  private m;
  constructor(r: number, private len: number, parent: THREE.Object3D) { this.m = ramModel(r); parent.add(this.m.barrel, this.m.rod); }
  set(a: THREE.Vector3, b: THREE.Vector3, side: THREE.Vector3): void {
    const l = span(this.m.barrel, a, b, side), k = Math.min(l * 0.7, this.len);
    this.m.barrel.scale.y = k;
    span(this.m.rod, a.clone().lerp(b, (k / l) * 0.92), b, side);
  }
}

/** 破碎锤：履带底盘 + 两段机械臂 + 凿头，臂架用两杆反解够到目标 */
export class Breaker {
  readonly group = new THREE.Group();
  private base = excavatorBase();
  private arm = limbModel('boom');
  private fore = limbModel('stick');
  private head = limbModel('hammer');
  private bit = limbModel('bit');
  private pins = [pinModel(0.1, 0.62), pinModel(0.09, 0.5), pinModel(0.075, 0.46)];
  private rams: Ram[];
  private pos = new THREE.Vector3();
  private tip = new THREE.Vector3(0, 3, 0);
  private shown = false;
  private yaw = 0;

  constructor() {
    this.group.add(this.base, this.arm, this.fore, this.head, this.bit, ...this.pins);
    this.rams = [new Ram(0.075, 1.5, this.group), new Ram(0.075, 1.5, this.group), new Ram(0.065, 1.3, this.group), new Ram(0.05, 0.9, this.group)];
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
    const dir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)), side = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const S = this.pos.clone().addScaledVector(dir, 0.75);
    S.y = 1.72;
    const H = tip.clone().addScaledVector(dir, -1.15);
    H.y += tip.y > 3 ? -0.35 : 0.55;
    const d = Math.max(0.5, S.distanceTo(H));
    const L1 = Math.max(2.6, d * 0.62), L2 = Math.max(2.1, d * 0.56);
    const a = Math.min(L1, (d * d + L1 * L1 - L2 * L2) / (2 * d));
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const u = H.clone().sub(S).normalize();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(u, -u.y).normalize();
    const E = S.clone().addScaledVector(u, a).addScaledVector(up, h);
    span(this.arm, S, E, side);
    span(this.fore, E, H, side);
    const hd = tip.clone().sub(H).normalize();
    const M = H.clone().addScaledVector(hd, 0.8 + jitter);
    span(this.head, H.clone().addScaledVector(hd, jitter), M, side);
    span(this.bit, M, tip.clone().addScaledVector(hd, jitter * 1.5), side);
    [S, E, H].forEach((p, i) => { this.pins[i].position.copy(p); this.pins[i].quaternion.setFromRotationMatrix(_m.makeBasis(side, new THREE.Vector3(0, 1, 0), side.clone().cross(new THREE.Vector3(0, 1, 0)))); });
    // 油缸：动臂两根、斗杆一根、锤头一根
    const armDir = E.clone().sub(S).normalize(), armN = side.clone().cross(armDir), foreDir = H.clone().sub(E).normalize(), foreN = side.clone().cross(foreDir);
    const foot = S.clone().addScaledVector(dir, 0.18).setY(1.12);
    for (const k of [0, 1]) { const o = side.clone().multiplyScalar(k ? 0.27 : -0.27); this.rams[k].set(foot.clone().add(o), S.clone().addScaledVector(armDir, L1 * 0.46).addScaledVector(armN, 0.06).add(o), side); }
    this.rams[2].set(S.clone().addScaledVector(armDir, L1 * 0.5).addScaledVector(armN, -0.36), E.clone().addScaledVector(foreDir, -0.2).addScaledVector(foreN, -0.24), side);
    this.rams[3].set(E.clone().addScaledVector(foreDir, L2 * 0.35).addScaledVector(foreN, -0.24), H.clone().addScaledVector(hd, 0.22).addScaledVector(foreN, -0.16), side);
  }
  reset(): void { this.shown = false; this.group.visible = false; }
}

/** 履带吊 + 格构臂 + 钢丝绳 + 铁球 */
export class Crane {
  readonly group = new THREE.Group();
  private base = craneBase();
  private boom: THREE.InstancedMesh;
  private ends: THREE.Mesh[];
  private sheave = sheaveModel();
  private ropes: THREE.Mesh[];
  private ball = ballModel();

  constructor() {
    const paint = propMat(0xffffff, { vcol: true, rough: 0.5, metal: 0.25 });
    this.boom = new THREE.InstancedMesh(latticeGeometry(), paint, 24);
    this.boom.frustumCulled = false;
    this.ends = [new THREE.Mesh(latticeGeometry(0.45, 1), paint), new THREE.Mesh(latticeGeometry(1, 0.35), paint)];
    const cable = propMat(0x1c1c1d, { rough: 0.5, metal: 0.5 });
    this.ropes = Array.from({ length: 5 }, () => new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 6).translate(0, 0.5, 0), cable));
    for (const m of [this.boom, ...this.ends, ...this.ropes]) m.castShadow = m.receiveShadow = true;
    this.group.add(this.base, this.boom, ...this.ends, this.sheave, ...this.ropes, this.ball);
    this.group.visible = false;
  }

  update(b: { p: V3; q: { x: number; y: number; z: number; w: number }; tip: V3; dir: V3; rope: number; radius: number; attached: boolean } | null): void {
    this.group.visible = !!b;
    if (!b) return;
    const T = new THREE.Vector3(b.tip.x, b.tip.y, b.tip.z);
    const dir = new THREE.Vector3(b.dir.x, 0, b.dir.z);
    const out = new THREE.Vector3(-dir.z, 0, dir.x);
    const base = new THREE.Vector3(T.x, 0, T.z).addScaledVector(dir, -(b.rope * 0.75 + 3)).addScaledVector(out, 4.5 + T.y * 0.12);
    this.base.position.copy(base);
    const yaw = (this.base.rotation.y = Math.atan2(base.x - T.x, base.z - T.z));
    const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const foot = base.clone().addScaledVector(fwd, 1.2).setY(1.5);
    const L = foot.distanceTo(T), n = Math.max(1, Math.min(24, Math.round((L - 3.2) / 1.5))), W = 0.85;
    const u = T.clone().sub(foot).normalize(), l = (L - 3.2) / n;
    span(this.ends[0], foot, foot.clone().addScaledVector(u, 1.6), side, false); this.ends[0].scale.set(W, 1.6, W);
    span(this.ends[1], T.clone().addScaledVector(u, -1.6), T, side, false); this.ends[1].scale.set(W, 1.6, W);
    const o = new THREE.Object3D();
    for (let i = 0; i < n; i++) { const p = foot.clone().addScaledVector(u, 1.6 + i * l); span(o, p, p.clone().add(u), side, false); o.scale.set(W, l, W); o.updateMatrix(); this.boom.setMatrixAt(i, o.matrix); }
    this.boom.count = n;
    this.boom.instanceMatrix.needsUpdate = true;
    this.sheave.position.copy(T);
    this.sheave.rotation.set(0, yaw, 0);
    this.ball.position.set(b.p.x, b.p.y, b.p.z);
    this.ball.quaternion.set(b.q.x, b.q.y, b.q.z, b.q.w);
    this.ball.scale.setScalar(b.radius);
    // 起重绳、变幅拉索、人字架绳
    const mast = base.clone().addScaledVector(fwd, -1.5).setY(4.1);
    const up = b.attached ? this.ball.position.clone() : T.clone().setY(T.y - 2);
    if (b.attached) up.lerp(T, Math.min(0.5, (b.radius * 1.3) / Math.max(1, up.distanceTo(T))));
    span(this.ropes[0], T, up, side);
    for (const k of [0, 1]) { const s = k ? 0.3 : -0.3; span(this.ropes[1 + k], mast.clone().addScaledVector(side, s), T.clone().addScaledVector(side, s * 0.4), side); span(this.ropes[3 + k], base.clone().addScaledVector(fwd, 0.1).setY(1.75).addScaledVector(side, s * 0.5), mast.clone().addScaledVector(side, s), side); }
  }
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
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: true, toneMapped: false, fog: false }));
  s.renderOrder = 20;
  s.layers.set(OVERLAY);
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
