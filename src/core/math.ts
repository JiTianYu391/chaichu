/** 轻量向量/四元数工具。承重与物理层不依赖 Three.js，方便在 Node 里跑测试。 */
export interface V3 { x: number; y: number; z: number }
export interface Q4 { x: number; y: number; z: number; w: number }

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const mul = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const len = (a: V3): number => Math.hypot(a.x, a.y, a.z);
export const norm = (a: V3): V3 => {
  const l = len(a);
  return l > 1e-12 ? mul(a, 1 / l) : v3(0, 1, 0);
};
export const dist = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const QID: Q4 = { x: 0, y: 0, z: 0, w: 1 };
export const qAxis = (axis: V3, ang: number): Q4 => {
  const a = norm(axis);
  const s = Math.sin(ang / 2);
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: Math.cos(ang / 2) };
};
export const qMul = (a: Q4, b: Q4): Q4 => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
export const qConj = (a: Q4): Q4 => ({ x: -a.x, y: -a.y, z: -a.z, w: a.w });
export const qNorm = (a: Q4): Q4 => {
  const l = Math.hypot(a.x, a.y, a.z, a.w) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l, w: a.w / l };
};
export const qRot = (q: Q4, v: V3): V3 => {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
};
/** 把局部 +Y 轴转到给定方向 */
export const qFromUp = (dir: V3): Q4 => {
  const d = norm(dir);
  const c = d.y;
  if (c > 0.999999) return QID;
  if (c < -0.999999) return { x: 1, y: 0, z: 0, w: 0 };
  return qNorm({ x: d.z, y: 0, z: -d.x, w: 1 + c });
};
/** 任取两个与 n 正交的单位向量 */
export const tangents = (n: V3): [V3, V3] => {
  const ref = Math.abs(n.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const t1 = norm(cross(ref, n));
  return [t1, norm(cross(n, t1))];
};

/** 可复现随机数（mulberry32） */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0; }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
}
