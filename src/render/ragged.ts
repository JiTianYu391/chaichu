import * as THREE from 'three';

/**
 * 炸裂、崩落的混凝土断面：按真实尺寸生成一块边缘参差的板（可弯成筒壁的一段）。
 * 真实的断口没有直线：沿钢筋网一片片崩掉，缺口深浅不一，内侧比外侧掉得更多。
 */
export const CUT = { top: 1, bottom: 2, minus: 4, plus: 8 } as const;

const hash = (x: number, y: number, s: number): number => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
const smooth = (t: number): number => t * t * (3 - 2 * t);
function noise(x: number, s: number): number { const i = Math.floor(x), f = smooth(x - i); return hash(i, 0, s) * (1 - f) + hash(i + 1, 0, s) * f; }
/** 沿边 x 米处崩掉多深（米）：大缺口叠小碎口 */
const bite = (x: number, s: number, amp: number): number => amp * (0.62 * noise(x * 0.55 + 3.1, s) ** 1.4 + 0.27 * noise(x * 1.7, s + 5) + 0.16 * noise(x * 5.3, s + 9)) + 0.03;

/**
 * w、h、t：沿墙宽、高、厚（米）；cut：哪几边是断口；r：筒壁半径（0 = 平墙）。
 * 输出坐标：高沿 Y；平墙厚沿 Z、宽沿 X；筒壁厚沿 X（朝外）、宽沿 Z。
 */
export function raggedPanel(w: number, h: number, t: number, cut: number, seed: number, r = 0, cell = 0.14): THREE.BufferGeometry {
  const nu = Math.min(44, Math.max(6, Math.round(w / cell))), nv = Math.min(48, Math.max(6, Math.round(h / cell))), amp = Math.min(1.5, 0.3 * Math.min(w, h));
  const du = w / nu, dv = h / nv;
  const inside = (u: number, v: number, back: number): boolean => {
    const k = 1 + back * 0.3;
    if (cut & CUT.top && h / 2 - v < bite(u + 50, seed, amp) * k) return false;
    if (cut & CUT.bottom && v + h / 2 < bite(u + 90, seed + 2, amp) * k) return false;
    if (cut & CUT.minus && u + w / 2 < bite(v + 130, seed + 4, amp) * k) return false;
    if (cut & CUT.plus && w / 2 - u < bite(v + 170, seed + 6, amp) * k) return false;
    return true;
  };
  const keep: boolean[] = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) keep.push(inside(-w / 2 + (i + 0.5) * du, -h / 2 + (j + 0.5) * dv, 0));
  const has = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < nu && j < nv && keep[j * nu + i];
  const pos: number[] = [], nor: number[] = [];
  /** 网格点：内部的点随机挪一点，断口就不会是锯齿格 */
  const at = (i: number, j: number, side: number): [number, number, number, number] => {
    let u = -w / 2 + i * du, v = -h / 2 + j * dv;
    const rim = !(has(i, j) && has(i - 1, j) && has(i, j - 1) && has(i - 1, j - 1));
    if (rim && i > 0 && i < nu) u += (hash(i, j, seed + side) - 0.5) * du * 0.9;
    if (rim && j > 0 && j < nv) v += (hash(j, i, seed + 3 + side) - 0.5) * dv * 0.9;
    const d = side * t * 0.5;
    if (!r) return [u, v, d, 0];
    // 平板宽度按切线量，弯到圆上
    const a = Math.atan2(u, r), R = r + d;
    return [R * Math.cos(a) - r, v, R * Math.sin(a), a];
  };
  const quad = (p: [number, number, number, number][], n: [number, number, number] | null, flip: boolean): void => {
    const order = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    let m = n;
    if (!m) { const [a, b, c] = [p[order[0]], p[order[1]], p[order[2]]], x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], y = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], q = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], l = Math.hypot(...q) || 1; m = [q[0] / l, q[1] / l, q[2] / l]; }
    for (const i of order) { pos.push(p[i][0], p[i][1], p[i][2]); if (n && r) { const s = n[0]; nor.push(s * Math.cos(p[i][3]), 0, s * Math.sin(p[i][3])); } else nor.push(...m); }
  };
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    if (!has(i, j)) continue;
    for (const s of [1, -1]) quad([at(i, j, s), at(i + 1, j, s), at(i + 1, j + 1, s), at(i, j + 1, s)], r ? [s, 0, 0] : [0, 0, s], r ? s > 0 : s < 0);
    // 断口与边框的侧壁
    const wall = (a: [number, number], b: [number, number]): void => quad([at(...a, 1), at(...b, 1), at(...b, -1), at(...a, -1)], null, !!r);
    if (!has(i, j + 1)) wall([i + 1, j + 1], [i, j + 1]);
    if (!has(i, j - 1)) wall([i, j], [i + 1, j]);
    if (!has(i + 1, j)) wall([i + 1, j], [i + 1, j + 1]);
    if (!has(i - 1, j)) wall([i, j + 1], [i, j]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
