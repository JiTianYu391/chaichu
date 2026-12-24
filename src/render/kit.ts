import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type PropOpt, matQuality, propMat } from './mats';

/** 一种饰面：颜色 + 材质参数 */
export interface Fin extends PropOpt { c: number }
export const fin = (c: number, o: PropOpt = {}): Fin => ({ c, ...o });

type P2 = readonly [number, number];
const _e = new THREE.Euler();

const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const r = g.index ? g.toNonIndexed() : g;
  if (r !== g) g.dispose();
  for (const k of Object.keys(r.attributes)) if (k !== 'position' && k !== 'normal') r.deleteAttribute(k);
  return r;
};

/**
 * 代码建模工具：倒角盒、旋转体、侧面轮廓拉伸、弯管。
 * 相同饰面的零件合成一个网格，几百个零件只要几次绘制。
 */
export class Kit {
  private bins = new Map<string, { f: Fin; g: THREE.BufferGeometry[] }>();
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  /** 在给定位姿下继续摆零件 */
  at(x: number, y: number, z: number, rx: number, ry: number, rz: number, f: () => void): this {
    const m = new THREE.Matrix4().makeRotationFromEuler(_e.set(rx, ry, rz)).setPosition(x, y, z);
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(m));
    f();
    this.stack.pop();
    return this;
  }
  put(g: THREE.BufferGeometry, f: Fin, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const q = flat(g);
    q.applyMatrix4(this.stack[this.stack.length - 1].clone().multiply(new THREE.Matrix4().makeRotationFromEuler(_e.set(rx, ry, rz)).setPosition(x, y, z)));
    const k = JSON.stringify(f);
    let b = this.bins.get(k);
    if (!b) this.bins.set(k, (b = { f, g: [] }));
    b.g.push(q);
    return this;
  }
  /** 直角盒，用于很小或看不见棱的零件 */
  box(w: number, h: number, d: number, f: Fin, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this { return this.put(new THREE.BoxGeometry(w, h, d), f, x, y, z, rx, ry, rz); }
  /** 倒角盒：棱边有圆弧，会接住高光 */
  rbox(w: number, h: number, d: number, r: number, f: Fin, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    return this.put(new RoundedBoxGeometry(w, h, d, matQuality() === 'low' ? 1 : 2, Math.min(r, w * 0.49, h * 0.49, d * 0.49)), f, x, y, z, rx, ry, rz);
  }
  /** 圆柱 / 圆台，axis 为轴向 */
  cyl(r0: number, r1: number, len: number, axis: 'x' | 'y' | 'z', f: Fin, x = 0, y = 0, z = 0, seg = 16): this {
    const g = new THREE.CylinderGeometry(r1, r0, len, matQuality() === 'low' ? Math.min(seg, 12) : seg);
    if (axis === 'x') g.rotateZ(-Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
    return this.put(g, f, x, y, z);
  }
  /** 旋转体：半径、轴向位置成对给出 */
  lathe(p: P2[], axis: 'x' | 'y' | 'z', f: Fin, x = 0, y = 0, z = 0, seg = 28): this {
    const g = new THREE.LatheGeometry(p.map(([r, h]) => new THREE.Vector2(Math.max(r, 1e-4), h)), matQuality() === 'low' ? Math.min(seg, 16) : seg);
    if (axis === 'x') g.rotateZ(-Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
    return this.put(g, f, x, y, z);
  }
  /** 侧面轮廓（z, y）沿 X 拉伸，居中；bevel 为倒角 */
  side(p: P2[] | THREE.Shape, w: number, f: Fin, x = 0, bevel = 0.02, holes: P2[][] = []): this {
    let s: THREE.Shape;
    if (p instanceof THREE.Shape) s = p;
    else { s = new THREE.Shape(); p.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y))); }
    for (const h of holes) { const q = new THREE.Path(); h.forEach(([z, y], i) => (i ? q.lineTo(z, y) : q.moveTo(z, y))); s.holes.push(q); }
    const d = Math.max(0.001, w - bevel * 2);
    const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: matQuality() === 'low' ? 1 : 2, curveSegments: 14 });
    // 形状平面 (z, y) → 世界：拉伸方向转到 X
    g.translate(0, 0, -d / 2).applyMatrix4(new THREE.Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
    return this.put(g, f, x);
  }
  /** 弯管：沿折线平滑走线 */
  tube(p: readonly (readonly [number, number, number])[], r: number, f: Fin, seg = 6, smooth = true): this {
    const v = p.map((q) => new THREE.Vector3(...q));
    if (!smooth) { for (let i = 0; i + 1 < v.length; i++) this.bar(v[i], v[i + 1], r, f, seg); return this; }
    return this.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v, false, 'catmullrom', 0.35), Math.max(4, (v.length - 1) * 5), r, seg), f);
  }
  /** 两点之间一根圆杆 */
  bar(a: THREE.Vector3, b: THREE.Vector3, r: number, f: Fin, seg = 6): this {
    const d = b.clone().sub(a), l = d.length();
    const g = new THREE.CylinderGeometry(r, r, l, seg).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l)));
    const c = a.clone().add(b).multiplyScalar(0.5);
    return this.put(g, f, c.x, c.y, c.z);
  }
  /** 轮廓线（一圈小圆杆），做栏杆、窗框 */
  loop(p: readonly (readonly [number, number, number])[], r: number, f: Fin, seg = 6): this { return this.tube([...p, p[0]], r, f, seg, false); }

  /** 每种饰面一个网格 */
  done(shadow = true): THREE.Group {
    const g = new THREE.Group();
    for (const { f, g: gs } of this.bins.values()) {
      const m = new THREE.Mesh(mergeGeometries(gs)!, propMat(f.c, f));
      gs.forEach((q) => q.dispose());
      m.castShadow = shadow && !f.emissive;
      m.receiveShadow = shadow;
      g.add(m);
    }
    return g;
  }
  /** 合成单个几何体，颜色写进顶点；供大量重复的小件实例化 */
  single(): THREE.BufferGeometry {
    const c = new THREE.Color(), all: THREE.BufferGeometry[] = [];
    for (const { f, g: gs } of this.bins.values()) for (const q of gs) {
      c.setHex(f.c);
      const n = q.getAttribute('position').count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
      q.setAttribute('color', new THREE.BufferAttribute(a, 3));
      all.push(q);
    }
    const r = mergeGeometries(all)!;
    all.forEach((q) => q.dispose());
    return r;
  }
}
