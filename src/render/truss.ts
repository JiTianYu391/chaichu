import * as THREE from 'three';
import { Kit, fin } from './kit';
import { matQuality } from './mats';

/**
 * 钢桁架与塔吊部件，一律按真实尺寸生成：弦杆多粗就是多粗，不跟着整体拉伸。
 * 约定：长轴为 Y，原点在正中。横放的起重臂里 -X 朝上（与构件转向的约定一致）。
 */
const F = fin(0xffffff);
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

/** 方管或角钢：两点间一根方杆，断面 a×b */
function beam(k: Kit, p: THREE.Vector3, q: THREE.Vector3, a: number, b = a): void {
  const d = q.clone().sub(p), l = d.length();
  const g = new THREE.BoxGeometry(a, l, b).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.divideScalar(l)));
  const c = p.clone().add(q).multiplyScalar(0.5);
  k.put(g, F, c.x, c.y, c.z);
}
/** 角钢主弦：两片互相垂直的翼缘，开口朝里 */
function angle(k: Kit, x: number, z: number, sx: number, sz: number, L: number, w: number): void {
  const t = Math.max(0.016, w * 0.16);
  k.box(w, L, t, F, x - (sx * w) / 2, 0, z - (sz * t) / 2).box(t, L, w, F, x - (sx * t) / 2, 0, z - (sz * w) / 2);
}
const CORNER: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** 方形格构段：四根主弦 + 横杆 + 逐格换向的斜腹杆；step 为节距 */
function square(k: Kit, w: number, L: number, d: number, step: number, joint = false): void {
  const n = Math.max(1, Math.round(L / step)), h = L / n, X = w / 2, Z = d / 2, c = clamp(Math.min(w, d) * 0.1, 0.05, 0.2), r = c * 0.24, seg = matQuality() === 'low' ? 4 : 6;
  for (const [x, z] of CORNER) {
    angle(k, x * X, z * Z, x, z, L, c);
    // 标准节接头：主弦外侧的连接套与高强螺栓
    if (joint) for (const y of [-L / 2 + 0.16, 0, L / 2 - 0.16]) k.box(c * 0.62, 0.36, c * 0.62, F, x * (X + c * 0.12), y, z * (Z + c * 0.12)).cyl(0.026, 0.026, 0.46, 'y', F, x * (X + c * 0.12), y, z * (Z + c * 0.12), 6);
  }
  for (let i = 0; i < 4; i++) {
    const [ax, az] = CORNER[i], [bx, bz] = CORNER[(i + 1) % 4], P = (s: number, y: number): THREE.Vector3 => (s ? V(bx * (X - c * 0.4), y, bz * (Z - c * 0.4)) : V(ax * (X - c * 0.4), y, az * (Z - c * 0.4)));
    for (let j = 0; j <= n; j++) k.bar(P(0, -L / 2 + clamp(j * h, 0.05, L - 0.05)), P(1, -L / 2 + clamp(j * h, 0.05, L - 0.05)), r, F, seg);
    if (joint && i === 0) k.box(w * 0.5, 0.03, d * 0.86, F, -w * 0.22, -L / 2 + 0.1, 0); // 爬梯旁的休息平台
    for (let j = 0; j < n; j++) { const s = (j + i) % 2; k.bar(P(s, -L / 2 + j * h + 0.05), P(1 - s, -L / 2 + (j + 1) * h - 0.05), r, F, seg); }
  }
}

/** 起重臂：等腰三角形截面，一根上弦、两根走小车的下弦。h 高（-X 朝上），w 宽 */
function jib(k: Kit, h: number, L: number, w: number, tip: boolean): void {
  const n = Math.max(2, Math.round(L / 1.45)), p = L / n, B = h / 2, W = w / 2, seg = matQuality() === 'low' ? 4 : 6;
  const top = (y: number): number => -B + (tip ? clamp((y + L * 0.1) / (L * 0.6), 0, 1) * h * 0.55 : 0);
  const T = (y: number): THREE.Vector3 => V(top(y), y, 0), D = (y: number, s: number): THREE.Vector3 => V(B, y, s * W);
  for (let i = 0; i < n; i++) k.bar(T(-L / 2 + i * p), T(-L / 2 + (i + 1) * p), 0.062, F, 8);
  for (const s of [-1, 1]) {
    k.box(0.13, L, 0.11, F, B, 0, s * W);
    for (let i = 0; i < n; i++) { const y = -L / 2 + i * p; k.bar(D(y + 0.04, s), T(y + p / 2), 0.034, F, seg).bar(T(y + p / 2), D(y + p - 0.04, s), 0.034, F, seg); }
  }
  for (let i = 0; i <= n; i++) k.bar(D(clamp(-L / 2 + i * p, -L / 2 + 0.05, L / 2 - 0.05), -1), D(clamp(-L / 2 + i * p, -L / 2 + 0.05, L / 2 - 0.05), 1), 0.032, F, seg);
  for (let i = 0; i < n; i++) k.bar(D(-L / 2 + i * p, i % 2 ? 1 : -1), D(-L / 2 + (i + 1) * p, i % 2 ? -1 : 1), 0.026, F, seg);
  // 两端的销轴耳板
  for (const e of [-1, 1]) { for (const s of [-1, 1]) k.box(0.2, 0.22, 0.05, F, B, e * (L / 2 - 0.1), s * (W + 0.07)); k.box(0.2, 0.22, 0.16, F, top((e * L) / 2), e * (L / 2 - 0.1), 0); }
  if (tip) k.cyl(0.16, 0.16, 0.08, 'z', F, B - 0.1, L / 2 - 0.2, 0, 14).box(0.3, 0.06, w + 0.2, F, B - 0.05, L / 2 - 0.02, 0);
}

/** 平衡臂：两根工字主梁托着走道板，两侧栏杆 */
function deck(k: Kit, h: number, L: number, w: number): void {
  const W = w / 2, seg = 5, up = -h / 2;
  for (const s of [-1, 1]) {
    k.box(h, L, 0.03, F, 0, 0, s * W).box(0.03, L, 0.17, F, h / 2, 0, s * W).box(0.03, L, 0.17, F, -h / 2, 0, s * W);
    const n = Math.round(L / 1.3);
    for (let i = 0; i <= n; i++) { const y = clamp(-L / 2 + (i * L) / n, -L / 2 + 0.05, L / 2 - 0.05); k.bar(V(up, y, s * (W + 0.05)), V(up - 1.1, y, s * (W + 0.05)), 0.02, F, seg); }
    for (const q of [0.55, 1.1]) k.bar(V(up - q, -L / 2, s * (W + 0.05)), V(up - q, L / 2, s * (W + 0.05)), 0.02, F, seg);
    k.box(0.12, L, 0.01, F, up - 0.08, 0, s * (W + 0.05));
  }
  const n = Math.round(L / 1.1);
  for (let i = 0; i <= n; i++) k.box(h * 0.6, 0.09, w, F, 0, clamp(-L / 2 + (i * L) / n, -L / 2 + 0.05, L / 2 - 0.05), 0);
  // 走道格栅：一条条扁钢，看得见下面
  const m = Math.round(w / 0.1);
  for (let i = 0; i < m; i++) k.box(0.03, L, 0.028, F, up - 0.02, 0, -W + ((i + 0.5) * w) / m);
}

/** 塔帽：四根弦杆收到顶，顶上是拉杆销座 */
function head(k: Kit, w: number, L: number, d: number): void {
  const s = (y: number): number => 1 - ((y + L / 2) / L) * 0.8, n = 4, seg = 6;
  const P = (i: number, y: number): THREE.Vector3 => V((CORNER[i % 4][0] * w * s(y)) / 2, y, (CORNER[i % 4][1] * d * s(y)) / 2);
  for (let i = 0; i < 4; i++) {
    beam(k, P(i, -L / 2), P(i, L / 2), 0.13);
    for (let j = 0; j <= n; j++) { const y = -L / 2 + clamp((j * L) / n, 0.07, L - 0.07); k.bar(P(i, y), P(i + 1, y), 0.034, F, seg); if (j < n) k.bar(P(i + ((j + i) % 2), y), P(i + 1 - ((j + i) % 2), y + L / n - 0.07), 0.03, F, seg); }
  }
  k.box(0.7, 0.34, 0.34, F, 0, L / 2 - 0.1, 0).cyl(0.09, 0.09, 0.5, 'z', F, -0.24, L / 2 - 0.08, 0, 12).cyl(0.09, 0.09, 0.5, 'z', F, 0.24, L / 2 - 0.08, 0, 12).cyl(0.24, 0.24, 0.09, 'z', F, 0, L / 2 + 0.12, 0, 18);
}

/** 回转机构：下支座、带螺栓的回转支承、上支座、电机、检修平台 */
function slew(k: Kit, w: number, H: number, d: number): void {
  const y0 = -H / 2, R = Math.min(w, d) * 0.5;
  // 下支座：方变圆的箱形结构
  k.put(new THREE.CylinderGeometry(R * 1.02, R * 1.28, H * 0.34, 4).rotateY(Math.PI / 4), F, 0, y0 + H * 0.17, 0);
  for (const [x, z] of CORNER) k.box(0.28, H * 0.34, 0.05, F, x * R * 0.92, y0 + H * 0.17, z * R * 0.92, 0, (x * z * Math.PI) / 4, 0);
  // 回转支承
  k.cyl(R * 1.0, R * 1.0, H * 0.1, 'y', F, 0, y0 + H * 0.39, 0, 40).cyl(R * 1.08, R * 1.08, H * 0.07, 'y', F, 0, y0 + H * 0.47, 0, 40);
  for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; k.cyl(0.022, 0.022, H * 0.2, 'y', F, Math.cos(a) * R * 1.03, y0 + H * 0.43, Math.sin(a) * R * 1.03, 6); }
  // 上支座
  k.box(w * 0.92, H * 0.46, 0.05, F, 0, y0 + H * 0.75, d * 0.4).box(w * 0.92, H * 0.46, 0.05, F, 0, y0 + H * 0.75, -d * 0.4).box(0.05, H * 0.46, d * 0.8, F, w * 0.44, y0 + H * 0.75, 0).box(0.05, H * 0.46, d * 0.8, F, -w * 0.44, y0 + H * 0.75, 0).box(w * 0.96, 0.05, d * 0.86, F, 0, y0 + H * 0.97, 0).box(w * 0.96, 0.05, d * 0.86, F, 0, y0 + H * 0.53, 0);
  // 两台回转电机
  for (const s of [-1, 1]) k.cyl(0.17, 0.17, 0.75, 'y', F, s * w * 0.36, y0 + H * 0.95, -d * 0.62, 16).cyl(0.21, 0.21, 0.12, 'y', F, s * w * 0.36, y0 + H * 0.72, -d * 0.62, 16);
  // 环绕的平台
  const P = R * 1.62, yy = y0 + H * 0.5;
  for (const [x0, z0, x1, z1] of [[-P, P, P, P], [-P, -P, P, -P], [P, -P, P, P], [-P, -P, -P, P]]) {
    const a = V(x0, yy, z0), b = V(x1, yy, z1), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, along = z0 === z1;
    k.box(along ? P * 2 : 0.6, 0.035, along ? 0.6 : P * 2, F, mx * (along ? 1 : 0.83), yy, mz * (along ? 0.83 : 1));
    for (const q of [0.55, 1.1]) k.bar(a.clone().setY(yy + q), b.clone().setY(yy + q), 0.018, F, 5);
    for (let i = 0; i <= 4; i++) { const p = a.clone().lerp(b, i / 4); k.bar(p, p.clone().setY(yy + 1.1), 0.018, F, 5); }
    k.bar(V(mx * 0.95, yy, mz * 0.95), V(mx * 0.5, y0 + 0.1, mz * 0.5), 0.035, F, 6);
  }
}

/** 司机室骨架：立柱、窗框、下部护板、顶盖；玻璃另挂 */
function cab(k: Kit, w: number, H: number, d: number): void {
  const X = w / 2, Y = H / 2, Z = d / 2, sill = -Y + H * 0.36;
  k.rbox(w, 0.08, d, 0.02, F, 0, -Y + 0.04, 0).rbox(w + 0.12, 0.1, d + 0.12, 0.03, F, 0, Y - 0.05, 0).box(w * 0.7, 0.12, d * 0.5, F, 0, Y + 0.05, 0);
  for (const [x, z] of CORNER) k.box(0.06, H, 0.06, F, x * (X - 0.03), 0, z * (Z - 0.03));
  for (const s of [-1, 1]) k.box(w, H * 0.34, 0.03, F, 0, -Y + H * 0.19, s * (Z - 0.02)).box(w, 0.05, 0.05, F, 0, sill, s * (Z - 0.03)).box(0.04, H * 0.62, 0.05, F, -X * 0.15, sill + H * 0.31, s * (Z - 0.03));
  // 朝臂方向：前窗一直落到脚下，中间一道横梁
  k.box(0.05, 0.05, d, F, X - 0.03, sill, 0).box(0.03, H, d, F, -X + 0.02, 0, 0).box(0.05, 0.05, d, F, X - 0.03, -Y + 0.12, 0);
  // 挂在回转塔身上的托架
  k.box(w * 0.9, 0.1, 0.5, F, 0, -Y - 0.06, -Z - 0.1).box(w * 0.9, 0.1, 0.4, F, 0, Y - 0.2, -Z - 0.14);
}

/** 平衡重：几块竖着插在臂尾的混凝土板 */
function slabs(k: Kit, w: number, H: number, d: number): void {
  const n = Math.max(1, Math.round(w / 0.44)), t = w / n;
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (i + 0.5) * t;
    k.rbox(t * 0.86, H, d, 0.03, F, x, 0, 0);
    for (const s of [-1, 1]) k.bar(V(x, H / 2, s * d * 0.3), V(x, H / 2 + 0.16, s * d * 0.18), 0.018, F, 5);
  }
  for (const s of [-1, 1]) k.box(w + 0.3, 0.12, 0.14, F, 0, H / 2 - 0.35, s * (d / 2 + 0.08));
}

/** 吊钩组：滑轮、夹板、吊钩 */
function hook(k: Kit, w: number, H: number, d: number): void {
  for (const s of [-1, 1]) k.rbox(w * 0.95, H * 0.52, 0.035, 0.015, F, 0, H * 0.2, s * d * 0.34);
  for (const x of [-0.24, 0.24]) k.cyl(H * 0.2, H * 0.2, d * 0.5, 'z', F, x * w, H * 0.24, 0, 20);
  k.cyl(0.07, 0.07, H * 0.24, 'y', F, 0, -H * 0.1, 0, 12);
  const p: [number, number, number][] = [];
  for (let i = 0; i <= 9; i++) { const a = Math.PI * 0.5 - (i / 9) * Math.PI * 1.45; p.push([Math.cos(a) * H * 0.15, -H * 0.36 + Math.sin(a) * H * 0.15, 0]); }
  k.tube(p, 0.055, F, 8);
}

/** 起升钢丝绳：四倍率，四根并排 */
function ropes(k: Kit, w: number, L: number, d: number): void {
  for (const x of [-1, 1]) for (const z of [-1, 1]) k.bar(V(x * w * 0.44, -L / 2 - 0.3, z * d * 0.3), V(x * w * 0.44, L / 2 + 0.3, z * d * 0.3), 0.016, F, 5);
}

const BUILD: Record<string, (k: Kit, w: number, L: number, d: number) => void> = {
  lattice: (k, w, L, d) => square(k, w, L, d, Math.min(w, d) * 0.95),
  mast: (k, w, L, d) => square(k, w, L, d, 1.4, true),
  jib: (k, w, L, d) => jib(k, w, L, d, false),
  jibtip: (k, w, L, d) => jib(k, w, L, d, true),
  deck, head, slew, cab, slabs, hook, ropes,
};

/** 有专门外形的样式；尺寸与蓝图一致时按真实尺寸绘制 */
export const isShaped = (skin: string | undefined): skin is string => !!skin && skin in BUILD;

/** hx、hy、hz 为转到“长轴朝 Y”之后的全尺寸 */
export function shapedGeometry(skin: string, hx: number, hy: number, hz: number): THREE.BufferGeometry {
  const k = new Kit();
  BUILD[skin](k, hx, hy, hz);
  const g = k.single();
  g.deleteAttribute('color');
  return g;
}
/** 1×1×1 的通用格构段，给打断后的残段用 */
export function unitTruss(): THREE.BufferGeometry {
  const g = shapedGeometry('lattice', 1.6, 4, 1.6);
  return g.scale(1 / 1.6, 1 / 4, 1 / 1.6);
}
