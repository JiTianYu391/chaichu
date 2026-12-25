import * as THREE from 'three';
import type { Q4, V3 } from '../core/math';
import { Rng } from '../core/math';
import type { DecorDef, DecorKind } from '../sim/blueprint';
import type { Piece, Simulation } from '../sim/simulation';
import { type Fin, Kit, fin } from './kit';
import { matQuality, propMat } from './mats';

/**
 * 建筑外挂件：窗台、防盗窗、空调外机、雨棚、落水管、女儿墙压顶、水箱……
 * 只管好看，不参与承重计算；每件挂在一个构件上，跟着它一起倒。
 * 构件碎了，挂件就脱落，自己掉到地上。
 */
const C = (c: number, o: Partial<Fin> = {}): Fin => fin(c, o);
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** 模型约定：贴墙面在 z=0，朝外为 +Z，原点在挂点；屋顶件原点在底面中心 */
type Mark = 'mark0' | 'mark1' | 'mark2';
const MAKE: Record<Exclude<DecorKind, Mark>, { f: (k: Kit) => void; rough: number; metal: number }> = {
  sill: { rough: 0.85, metal: 0, f: (k) => k.rbox(1.22, 0.07, 0.16, 0.012, C(0x9c988e), 0, -0.035, 0.06).box(1.2, 0.05, 0.09, C(0x9c988e), 0, 1.42, 0.045) },
  cage: { rough: 0.6, metal: 0.35, f: (k) => {
    const b = C(0x6e6a63), W = 0.6, H = 1.42, D = 0.34;
    for (const y of [0, H * 0.35, H * 0.7, H]) k.tube([[-W, y, 0.0], [-W, y, D], [W, y, D], [W, y, 0.0]], 0.011, b, 5, false);
    for (let i = 0; i <= 10; i++) k.bar(V(-W + i * 0.12, 0, D), V(-W + i * 0.12, H, D), 0.007, b, 4);
    for (const x of [-W, W]) for (const z of [0.12, 0.23]) k.bar(V(x, 0, z), V(x, H, z), 0.007, b, 4);
    k.box(W * 2, 0.012, D, C(0x7d5a43), 0, 0.0, D / 2);
  } },
  ac: { rough: 0.55, metal: 0.1, f: (k) => {
    const w = C(0xd9d8d0), d = C(0x2b2d2f);
    k.rbox(0.8, 0.56, 0.3, 0.02, w, 0, 0.3, 0.24).cyl(0.23, 0.23, 0.012, 'z', d, -0.12, 0.3, 0.392, 24);
    for (const r of [0.08, 0.14, 0.2]) k.put(new THREE.TorusGeometry(r, 0.006, 4, 20), w, -0.12, 0.3, 0.402);
    for (let i = 0; i < 3; i++) k.box(0.45, 0.01, 0.01, w, -0.12, 0.3, 0.404, 0, 0, (i * Math.PI) / 3);
    for (let i = 0; i < 7; i++) k.box(0.14, 0.012, 0.012, d, 0.29, 0.12 + i * 0.06, 0.392);
    for (const x of [-0.3, 0.3]) k.box(0.03, 0.03, 0.44, d, x, 0.0, 0.22).bar(V(x, 0.0, 0.4), V(x, -0.24, 0.02), 0.012, d, 5);
    k.tube([[0.4, 0.2, 0.2], [0.48, 0.24, 0.12], [0.48, 0.6, 0.04], [0.42, 0.85, 0.02]], 0.022, C(0xc9c4b4), 6);
  } },
  awning: { rough: 0.5, metal: 0.15, f: (k) => {
    k.at(0, 0, 0, 0.42, 0, 0, () => { for (let i = 0; i < 12; i++) k.box(0.125, 0.012, 0.75, C(i % 2 ? 0x3e7fa8 : 0x4b8fb8), -0.69 + i * 0.125, i % 2 ? 0.012 : 0, 0.375); });
    for (const x of [-0.7, 0.7]) k.bar(V(x, 0, 0), V(x, -0.32, 0.68), 0.012, C(0x55585a), 5).bar(V(x, -0.42, 0), V(x, -0.32, 0.68), 0.012, C(0x55585a), 5);
  } },
  pipe: { rough: 0.6, metal: 0, f: (k) => { const p = C(0xcac6ba); k.cyl(0.055, 0.055, 1, 'y', p, 0, 0.5, 0.09, 12).cyl(0.066, 0.066, 0.035, 'y', p, 0, 0.97, 0.09, 12).box(0.16, 0.012, 0.03, C(0x7c7a74), 0, 0.35, 0.03).box(0.16, 0.012, 0.03, C(0x7c7a74), 0, 0.8, 0.03); } },
  coping: { rough: 0.9, metal: 0, f: (k) => k.box(1, 0.5, 0.14, C(0xa9a59b), 0, 0.25, 0.0).box(1, 0.06, 0.22, C(0xbab5aa), 0, 0.53, 0.0) },
  tank: { rough: 0.22, metal: 0.85, f: (k) => {
    const s = C(0xc4c8ca), l = C(0x55585c);
    k.lathe([[0, 0.7], [0.55, 0.7], [0.62, 0.78], [0.62, 1.0], [0.6, 1.02], [0.62, 1.04], [0.62, 1.4], [0.6, 1.42], [0.62, 1.44], [0.62, 1.82], [0.4, 2.02], [0.12, 2.08], [0.12, 2.14], [0, 2.14]], 'y', s, 0, 0, 0, 24);
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; k.bar(V(Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62), V(Math.cos(a) * 0.5, 0.75, Math.sin(a) * 0.5), 0.03, l, 6); }
    k.tube([[0.6, 0.9, 0], [0.8, 0.88, 0], [0.82, 0.05, 0], [1.3, 0.04, 0]], 0.03, l, 6);
  } },
  solar: { rough: 0.15, metal: 0.5, f: (k) => {
    k.at(0, 0.25, 0.55, -0.72, 0, 0, () => { for (let i = 0; i < 14; i++) k.cyl(0.03, 0.03, 1.5, 'z', C(0x141d33), -0.72 + i * 0.11, 0, 0, 8); k.box(1.62, 0.03, 0.04, C(0xb9bdc0), 0, -0.02, 0.74).box(1.62, 0.03, 0.04, C(0xb9bdc0), 0, -0.02, 0); });
    k.cyl(0.21, 0.21, 1.75, 'x', C(0xc9cdd0), 0, 0.92, -0.12, 20);
    for (const x of [-0.75, 0.75]) k.bar(V(x, 0, -0.3), V(x, 0.78, -0.18), 0.02, C(0x9a9ea2), 5).bar(V(x, 0, 0.95), V(x, 0.78, -0.1), 0.02, C(0x9a9ea2), 5).bar(V(x, 0.02, -0.3), V(x, 0.02, 0.98), 0.02, C(0x9a9ea2), 5);
  } },
  dish: { rough: 0.5, metal: 0.1, f: (k) => k.at(0, 0.9, 0, -0.9, 0, 0, () => { k.lathe([[0.45, 0.16], [0.35, 0.07], [0.2, 0.02], [0.01, 0], [0.2, 0.035], [0.35, 0.085], [0.45, 0.17]], 'y', C(0xc6c5bd), 0, 0, 0, 20).bar(V(0, 0.02, 0), V(0, 0.42, 0), 0.01, C(0x55585a), 4).cyl(0.03, 0.03, 0.08, 'y', C(0x55585a), 0, 0.42, 0, 8); }).cyl(0.03, 0.03, 0.9, 'y', C(0x6d6a64), 0, 0.45, 0, 8) },
  vent: { rough: 0.8, metal: 0.1, f: (k) => k.cyl(0.09, 0.09, 1.1, 'y', C(0x8d8a82), 0, 0.55, 0, 12).cyl(0.17, 0.05, 0.14, 'y', C(0x8d8a82), 0, 1.18, 0, 12).box(0.3, 0.08, 0.3, C(0x77746c), 0, 0.04, 0) },
  mullion: { rough: 0.35, metal: 0.75, f: (k) => k.box(0.06, 1, 0.13, C(0x9a9fa3), 0, 0, 0.04).box(0.1, 1, 0.02, C(0x7c8186), 0, 0, -0.02) },
  balcony: { rough: 0.8, metal: 0.05, f: (k) => {
    k.box(2.3, 0.12, 1.05, C(0xb3aea2), 0, 0, 0.52).box(2.3, 0.75, 0.06, C(0xc6bda8), 0, 0.42, 1.02);
    for (const x of [-1.12, 1.12]) k.box(0.06, 0.75, 1.0, C(0xc6bda8), x, 0.42, 0.52);
    k.bar(V(-1.12, 0.98, 1.02), V(1.12, 0.98, 1.02), 0.022, C(0x5d6266), 6); for (const x of [-1.12, 0, 1.12]) k.bar(V(x, 0.78, 1.02), V(x, 0.98, 1.02), 0.016, C(0x5d6266), 5);
  } },
  laundry: { rough: 0.95, metal: 0, f: (k) => { k.bar(V(-0.6, 0, 0.0), V(-0.6, 0.05, 0.75), 0.012, C(0x7d8184), 5).bar(V(0.6, 0, 0.0), V(0.6, 0.05, 0.75), 0.012, C(0x7d8184), 5).bar(V(-0.65, 0.05, 0.7), V(0.65, 0.05, 0.7), 0.01, C(0x7d8184), 5); [0x5b7ea8, 0xd8d4c6, 0x9b3f38].forEach((c, i) => k.box(0.32, 0.55 + (i % 2) * 0.12, 0.02, C(c), -0.4 + i * 0.4, -0.24 - (i % 2) * 0.06, 0.7, 0.05 * (i - 1))); } },
  sign: { rough: 0.5, metal: 0.1, f: (k) => k.rbox(3.2, 0.8, 0.14, 0.03, C(0x8c2318), 0, 0, 0.12).box(3.0, 0.62, 0.02, C(0xa92e20), 0, 0, 0.2).box(3.26, 0.05, 0.18, C(0xb99a4a), 0, 0.41, 0.12).box(3.26, 0.05, 0.18, C(0xb99a4a), 0, -0.41, 0.12) },
  light: { rough: 0.4, metal: 0.4, f: (k) => k.tube([[0, 0, 0], [0, 0.18, 0.12], [0, 0.2, 0.4]], 0.016, C(0x3a3d40), 5).lathe([[0.02, 0.05], [0.05, 0.03], [0.15, -0.04], [0.14, -0.05], [0.0, -0.04]], 'y', C(0x3a3d40), 0, 0.17, 0.42, 14).put(new THREE.SphereGeometry(0.05, 10, 8), C(0xf4efdc), 0, 0.12, 0.42) },
  cable: { rough: 0.7, metal: 0, f: (k) => { for (let j = 0; j < 3; j++) k.tube([[-0.5, 0.03 * j, 0.03], [-0.17, 0.03 * j - 0.035 - j * 0.008, 0.035], [0.17, 0.03 * j - 0.035, 0.035], [0.5, 0.03 * j, 0.03]], 0.009, C(0x17181a), 4); } },
  door: { rough: 0.6, metal: 0.15, f: (k) => { k.box(1.06, 2.14, 0.08, C(0x4a4f50), 0, 1.07, 0.02).rbox(0.92, 2.02, 0.06, 0.01, C(0x59706a), 0, 1.02, 0.05); for (const y of [0.5, 1.45]) k.rbox(0.68, 0.62, 0.02, 0.01, C(0x526762), 0, y, 0.085); k.rbox(0.03, 0.14, 0.05, 0.01, C(0xb9b9b2), 0.37, 1.0, 0.11).box(1.4, 0.06, 0.6, C(0xa09a8c), 0, 2.3, 0.3); } },
  ladder: { rough: 0.6, metal: 0.4, f: (k) => { for (const x of [-0.22, 0.22]) k.bar(V(x, 0, 0.2), V(x, 1, 0.2), 0.02, C(0x7b5a42), 6); for (let i = 0; i < 3; i++) k.bar(V(-0.22, 0.17 + i / 3, 0.2), V(0.22, 0.17 + i / 3, 0.2), 0.013, C(0x7b5a42), 5); for (const x of [-0.22, 0.22]) k.bar(V(x, 0.5, 0), V(x, 0.5, 0.2), 0.013, C(0x7b5a42), 5); k.put(new THREE.TorusGeometry(0.36, 0.012, 4, 14, Math.PI), C(0x7b5a42), 0, 0.85, 0.24, Math.PI / 2); } },
  rail: { rough: 0.55, metal: 0.3, f: (k) => { const b = C(0xb98f2a); for (const y of [0.5, 1.0]) k.bar(V(-0.5, y, 0), V(0.5, y, 0), 0.022, b, 6); k.bar(V(-0.5, 0, 0), V(-0.5, 1.02, 0), 0.024, b, 6).box(1, 0.1, 0.012, b, 0, 0.06, 0); } },
  duct: { rough: 0.35, metal: 0.7, f: (k) => { k.rbox(1, 0.42, 0.42, 0.02, C(0xa9afb3), 0, 0.42, 0); for (const x of [-0.48, 0, 0.48]) k.box(0.03, 0.47, 0.47, C(0x8f9599), x, 0.42, 0); for (const x of [-0.35, 0.35]) k.box(0.04, 0.22, 0.4, C(0x55585a), x, 0.11, 0); } },
  flange: { rough: 0.5, metal: 0.5, f: (k) => { k.cyl(0.5, 0.5, 0.12, 'y', C(0x8a8e90), 0, 0, 0, 20); for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; k.cyl(0.03, 0.03, 0.2, 'y', C(0x5a5d5f), Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42, 6); } } },
  // ── 炸裂、外露的钢筋；粮库设备 ──
  rebar: { rough: 0.85, metal: 0.15, f: (k) => {
    const c = [C(0x5c3a28), C(0x6b4630), C(0x49352a)], h = (n: number): number => { const v = Math.sin(n * 91.7 + 3.1) * 43758.5; return v - Math.floor(v) - 0.5; };
    for (let i = 0; i < 6; i++) { const x = -0.42 + i * 0.168, a = h(i), b = h(i + 9), L = 0.42 + 0.55 * (h(i + 20) + 0.5); k.tube([[x, -0.5, 0], [x, 0, 0], [x + a * 0.06, L * 0.45, b * 0.10 + 0.03], [x + a * 0.22, L * 0.8, b * 0.34 + 0.08], [x + a * 0.44, L * (0.92 + a * 0.3), b * 0.75 + 0.16]], 0.0115, c[i % 3], 4); }
    for (let j = 0; j < 3; j++) { const y = 0.04 + j * 0.2, e = 0.5 - j * 0.09; k.tube([[-e, y + h(j) * 0.1, h(j + 4) * 0.06 + j * 0.03], [-0.15, y + h(j + 1) * 0.12, 0.03 * j + 0.02], [0.2, y + h(j + 2) * 0.12, h(j + 6) * 0.1 + 0.03 * j], [e * 0.96, y + h(j + 3) * 0.2, h(j + 7) * 0.16 + 0.04 * j]], 0.009, c[(j + 1) % 3], 4); }
  } },
  dangle: { rough: 0.95, metal: 0, f: (k) => {
    const r = C(0x5c3a28);
    for (const [x, L, s, q] of [[-0.32, 0.7, 0.26, 0.4], [0.05, 1.15, 0.36, -0.5], [0.36, 0.5, 0.2, 0.9]]) { k.tube([[x, 0.2, 0], [x + 0.02, -L * 0.5, 0.05], [x + 0.05 * q, -L, 0.03]], 0.011, r, 4).tube([[x + 0.1, 0.2, 0], [x + 0.09, -L * 0.55, 0.02], [x + 0.08, -L, 0.05]], 0.010, r, 4).box(s, s * 0.8, s * 0.55, C(0x8f897d), x + 0.05, -L - s * 0.3, 0.04, 0.3 * q, 0.6 * q, 0.5 * q).box(s * 0.6, s * 0.5, s * 0.5, C(0x9c968a), x + 0.05 + s * 0.35 * q, -L - s * 0.5, 0.06, q, 0.2, -0.4 * q); }
  } },
  louver: { rough: 0.7, metal: 0.3, f: (k) => { k.box(1.0, 1.0, 0.03, C(0x1d1f20), 0, 0, 0.0); for (const x of [-0.5, 0.5]) k.box(0.05, 1.05, 0.1, C(0x6f7370), x, 0, 0.04); for (const y of [-0.5, 0.5]) k.box(1.05, 0.05, 0.1, C(0x6f7370), 0, y, 0.04); for (let i = 0; i < 9; i++) k.box(0.96, 0.012, 0.11, C(0x85897f), 0, -0.44 + i * 0.11, 0.045, 0.7); } },
  gate: { rough: 0.6, metal: 0.25, f: (k) => {
    k.box(1.08, 1.04, 0.05, C(0x4b4d4b), 0, 0.52, 0.0);
    for (const s of [-1, 1]) { k.box(0.485, 0.97, 0.05, C(0x5a6e66), s * 0.25, 0.49, 0.045); for (let i = 0; i < 5; i++) k.box(0.02, 0.95, 0.02, C(0x506259), s * (0.06 + i * 0.095), 0.49, 0.078); for (const y of [0.12, 0.5, 0.88]) k.box(0.47, 0.035, 0.03, C(0x4a5b53), s * 0.25, y, 0.08); k.box(0.012, 0.16, 0.03, C(0x2a2c2c), s * 0.03, 0.5, 0.1); }
  } },
  cyclone: { rough: 0.45, metal: 0.5, f: (k) => {
    const g = C(0x9aa09c), d = C(0x6f7572);
    k.lathe([[0.09, 0], [0.12, 0.3], [0.62, 1.7], [0.64, 1.72], [0.64, 2.9], [0.6, 2.95], [0.2, 2.98], [0.2, 3.5], [0, 3.5]], 'y', g, 0, 0.7, 0, 22).cyl(0.68, 0.68, 0.06, 'y', d, 0, 2.42, 0, 22).cyl(0.68, 0.68, 0.06, 'y', d, 0, 3.55, 0, 22);
    k.box(1.3, 0.42, 0.34, g, 0.75, 3.3, 0.42).tube([[0, 4.1, 0], [0, 4.7, 0], [0.4, 5.0, 0], [1.4, 5.0, 0]], 0.2, g, 10);
    for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) k.box(0.08, 2.4, 0.08, d, x, 1.2, z); for (const s of [-1, 1]) k.box(1.2, 0.07, 0.07, d, 0, 2.3, s * 0.6).box(0.07, 0.07, 1.2, d, s * 0.6, 2.3, 0);
  } },
  spout: { rough: 0.5, metal: 0.45, f: (k) => { k.cyl(0.16, 0.16, 1, 'y', C(0x8d938f), 0, 0.5, 0, 14); for (const y of [0.02, 0.98]) k.cyl(0.21, 0.21, 0.03, 'y', C(0x676c69), 0, y, 0, 14); } },
  hopper: { rough: 0.5, metal: 0.45, f: (k) => { const g = C(0x8b918c), d = C(0x5d6260); k.lathe([[4.5, 0.1], [4.5, 0], [0.42, -2.35], [0.42, -2.75], [0.36, -2.75], [0.36, -2.3], [4.4, 0.1]], 'y', g, 0, 0, 0, 28).box(1.1, 0.16, 1.1, d, 0, -2.6, 0); for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; k.bar(V(Math.cos(a) * 4.46, -0.04, Math.sin(a) * 4.46), V(Math.cos(a) * 0.5, -2.36, Math.sin(a) * 0.5), 0.035, d, 5); } } },
  // ── 塔吊 ──
  pad: { rough: 0.95, metal: 0, f: (k) => {
    k.rbox(6.4, 0.5, 6.4, 0.05, C(0xa7a298), 0, -0.13, 0);
    for (const x of [-0.86, 0.86]) for (const z of [-0.86, 0.86]) { k.box(0.62, 0.05, 0.62, C(0x5b4a3c), x, 0.14, z); for (const a of [-0.24, 0.24]) for (const b of [-0.24, 0.24]) k.cyl(0.028, 0.028, 0.16, 'y', C(0x3d3a37), x + a, 0.2, z + b, 6); }
  } },
  climb: { rough: 0.6, metal: 0.3, f: (k) => {
    const y = C(0xc98f18), g = C(0x7d8286), R = 1.32, H = 5.3;
    for (const x of [-R, R]) for (const z of [-R, R]) k.box(0.13, H, 0.13, y, x, H / 2, z);
    for (const h of [0.1, 1.8, 3.5, H - 0.1]) for (const s of [-1, 1]) k.box(2 * R, 0.1, 0.1, y, 0, h, s * R).box(0.1, 0.1, 2 * R, y, s * R, h, 0);
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) { const a = 0.1 + i * 1.7, f = i % 2 ? 1 : -1; k.bar(V(-R * f, a, s * R), V(R * f, a + 1.7, s * R), 0.04, y, 6); if (s > 0) k.bar(V(s * R, a, -R * f), V(s * R, a + 1.7, R * f), 0.04, y, 6); }
    // 引进标准节的一侧敞开，顶升油缸在对面
    k.cyl(0.11, 0.11, 1.9, 'y', g, R + 0.2, 2.2, 0, 14).cyl(0.06, 0.06, 1.1, 'y', C(0xc9cdd0), R + 0.2, 0.8, 0, 12).box(0.16, 0.16, 1.4, y, R + 0.2, 0.3, 0);
    for (const h of [0.12, 3.52]) for (const [x, z, w, d] of [[0, 1, 2 * R + 1.5, 0.65], [0, -1, 2 * R + 1.5, 0.65], [1, 0, 0.65, 2 * R], [-1, 0, 0.65, 2 * R]] as const) {
      const cx = x * (R + 0.42), cz = z * (R + 0.42), E = R + 0.74;
      k.box(w, 0.035, d, g, cx, h, cz);
      for (const q of [0.55, 1.1]) k.box(z ? 2 * E : 0.035, 0.035, z ? 0.035 : 2 * E, y, x * E, h + q, z * E);
      for (let i = 0; i <= 4; i++) k.box(0.035, 1.1, 0.035, y, z ? -E + (i * E) / 2 : x * E, h + 0.55, z ? z * E : -E + (i * E) / 2);
    }
  } },
  beacon: { rough: 0.35, metal: 0.1, f: (k) => { k.bar(V(0, 0, 0), V(0, 1.5, 0), 0.02, C(0x6d7276), 6).lathe([[0.0, 0.26], [0.07, 0.22], [0.09, 0.05], [0.09, 0]], 'y', C(0xc8281c), 0, 1.5, 0, 14).bar(V(0, 1.1, 0), V(0.45, 1.1, 0), 0.014, C(0x6d7276), 5).cyl(0.012, 0.012, 0.25, 'y', C(0x6d7276), 0.45, 1.2, 0, 5); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; k.put(new THREE.SphereGeometry(0.045, 8, 6), C(0x2a2c2e), 0.45 + Math.cos(a) * 0.13, 1.33, Math.sin(a) * 0.13); } } },
  cabglass: { rough: 0.06, metal: 0.85, f: (k) => { const g = C(0x26343c); k.box(0.02, 1.95, 1.22, g, 0.655, 0.0, 0).box(1.2, 1.18, 0.02, g, 0, 0.4, 0.655).box(1.2, 1.18, 0.02, g, 0, 0.4, -0.655); } },
  winch: { rough: 0.55, metal: 0.4, f: (k) => {
    const b = C(0x3f6f94), s = C(0x55595c);
    k.box(2.3, 0.14, 1.3, s, 0, 0.07, 0).cyl(0.34, 0.34, 0.95, 'z', C(0x6b5a48), -0.35, 0.56, 0, 24);
    for (const z of [-0.5, 0.5]) k.cyl(0.47, 0.47, 0.05, 'z', b, -0.35, 0.56, z, 24);
    for (let i = 0; i < 16; i++) k.put(new THREE.TorusGeometry(0.352, 0.016, 5, 24), C(0x2d2c2a), -0.35, 0.56, -0.42 + i * 0.056);
    k.rbox(0.62, 0.72, 0.4, 0.05, b, -0.3, 0.5, 0.74).cyl(0.23, 0.23, 0.85, 'x', b, 0.55, 0.45, 0.7, 20).cyl(0.17, 0.17, 0.24, 'x', s, 0.02, 0.45, 0.7, 16);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; k.box(0.7, 0.02, 0.05, b, 0.55, 0.45 + Math.sin(a) * 0.24, 0.7 + Math.cos(a) * 0.24, -a, 0, 0); }
  } },
  ebox: { rough: 0.6, metal: 0.15, f: (k) => { k.rbox(0.9, 1.5, 0.55, 0.03, C(0xb9bdb6), 0, 0.8, 0.3); for (const x of [-0.22, 0.22]) k.box(0.4, 1.32, 0.02, C(0xa9ada6), x, 0.8, 0.585).box(0.03, 0.14, 0.03, C(0x3a3d40), x * 0.2, 0.85, 0.6); for (let i = 0; i < 6; i++) k.box(0.3, 0.02, 0.02, C(0x6b6f6a), 0.22, 0.3 + i * 0.05, 0.6); } },
  trolley: { rough: 0.55, metal: 0.4, f: (k) => {
    const f = C(0xb84a22), s = C(0x3e4245);
    for (const z of [-0.75, 0.75]) { k.box(1.9, 0.14, 0.1, f, 0, -0.14, z); for (const x of [-0.75, 0.75]) k.cyl(0.13, 0.13, 0.08, 'z', s, x, 0.1, z * 0.96, 16).box(0.1, 0.3, 0.04, f, x, -0.02, z * 1.06); }
    for (const x of [-0.85, 0.85]) k.box(0.1, 0.12, 1.5, f, x, -0.2, 0);
    for (const x of [-0.22, 0.22]) k.cyl(0.21, 0.21, 0.14, 'z', s, x, -0.3, 0, 20);
    k.box(0.9, 0.05, 0.35, f, 0, -0.2, 0.2).box(0.9, 0.05, 0.35, f, 0, -0.2, -0.2);
    // 检修吊篮
    k.box(0.7, 0.04, 0.6, C(0x7d8286), 0.55, -0.95, 1.15); for (const [x, z] of [[0.2, 0.86], [0.9, 0.86], [0.2, 1.44], [0.9, 1.44]]) k.bar(V(x, -0.95, z), V(x, -0.05, z), 0.018, f, 5); k.loop([[0.2, -0.45, 0.86], [0.9, -0.45, 0.86], [0.9, -0.45, 1.44], [0.2, -0.45, 1.44]], 0.016, f, 5);
  } },
  frame: { rough: 0.6, metal: 0.05, f: (k) => { const w = C(0x6d4b30); for (const x of [-0.5, 0.5]) k.box(0.06, 1, 0.09, w, x * 0.94, 0.5, 0); for (const y of [0.03, 0.97]) k.box(1, 0.06, 0.09, w, 0, y, 0); k.box(0.045, 0.94, 0.07, w, 0, 0.5, 0).box(0.94, 0.03, 0.05, w, 0, 0.66, 0); } },
};

/** 刷在筒仓上的字：一层半透明的旧红漆，贴着弧面，字底被雨水和日晒磨掉一些 */
const MARKS = '临汐粮', isMark = (k: DecorKind): k is Mark => k.startsWith('mark');
function markMesh(k: Mark, n: number): THREE.InstancedMesh {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, r = new Rng(k.charCodeAt(4)); c.width = c.height = 256;
  g.fillStyle = '#8e2a1e'; g.font = '900 226px "PingFang SC","Microsoft YaHei","Noto Sans SC","Noto Sans CJK SC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(MARKS[Number(k[4])], 128, 138);
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 90; i++) { const x = r.range(0, 256), y = r.range(0, 256); g.globalAlpha = r.range(0.05, 0.4); g.fillRect(x, y, r.range(1, 5), r.range(12, 90)); }
  for (let i = 0; i < 260; i++) { g.globalAlpha = r.range(0.2, 0.9); g.beginPath(); g.arc(r.range(0, 256), r.range(0, 256), r.range(0.5, 3.2), 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const R = 4.75, Ro = R + 0.24, geo = new THREE.PlaneGeometry(1, 1, 10, 1), p = geo.getAttribute('position'), nm = geo.getAttribute('normal');
  for (let i = 0; i < p.count; i++) { const a = p.getX(i) * 0.49; p.setXYZ(i, Ro * Math.sin(a), p.getY(i) * 2.7, Ro * Math.cos(a) - R); nm.setXYZ(i, Math.sin(a), 0, Math.cos(a)); }
  const o = { map: t, transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 };
  return new THREE.InstancedMesh(geo, matQuality() === 'low' ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial({ ...o, roughness: 0.9 }), n);
}

const geos = new Map<string, THREE.BufferGeometry>();
function geometry(k: Exclude<DecorKind, Mark>): THREE.BufferGeometry {
  const key = `${k}-${matQuality() === 'low'}`;
  let g = geos.get(key);
  if (!g) { const kit = new Kit(); MAKE[k].f(kit); geos.set(key, (g = kit.single())); }
  return g;
}

export interface DecorSpot { kind: DecorKind; piece: number; local: THREE.Matrix4; tint?: number }

interface Batch { mesh: THREE.InstancedMesh; n: number; flat: boolean }
/** fallen：已经脱落，记着躺在地上的位姿 */
interface Inst { b: Batch; i: number; local: THREE.Matrix4; on: boolean; fallen: THREE.Matrix4 | null }
interface Fall { x: Inst; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; rest: number }

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4(), _b = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1);

export class DecorRenderer {
  private batches = new Map<DecorKind, Batch>();
  private byPiece = new Map<number, Inst[]>();
  private falls: Fall[] = [];
  private replay = false;
  readonly group = new THREE.Group();

  constructor(spots: DecorSpot[]) {
    const count = new Map<DecorKind, number>();
    for (const s of spots) count.set(s.kind, (count.get(s.kind) ?? 0) + 1);
    for (const [k, n] of count) {
      const mesh = isMark(k) ? markMesh(k, n) : new THREE.InstancedMesh(geometry(k), propMat(0xffffff, { vcol: true, rough: MAKE[k].rough, metal: MAKE[k].metal, tex: 'plaster', scale: 1.3 }), n);
      mesh.frustumCulled = false;
      mesh.castShadow = !isMark(k) && k !== 'cable' && k !== 'mullion' && k !== 'sill';
      mesh.receiveShadow = true;
      this.batches.set(k, { mesh, n: 0, flat: isMark(k) });
      this.group.add(mesh);
    }
    const c = new THREE.Color();
    for (const s of spots) {
      const b = this.batches.get(s.kind)!;
      const x: Inst = { b, i: b.n++, local: s.local, on: false, fallen: null };
      b.mesh.setMatrixAt(x.i, ZERO);
      b.mesh.setColorAt(x.i, c.setHex(s.tint ?? 0xffffff));
      if (s.piece < 0) { b.mesh.setMatrixAt(x.i, s.local); continue; } // 固定在地上的
      const l = this.byPiece.get(s.piece);
      if (l) l.push(x); else this.byPiece.set(s.piece, [x]);
    }
  }
  private set(x: Inst, m: THREE.Matrix4): void { x.b.mesh.setMatrixAt(x.i, m); x.b.mesh.instanceMatrix.needsUpdate = true; }

  /** 构件移动时一并更新 */
  pose(id: number, p: V3, q: Q4): void {
    const l = this.byPiece.get(id);
    if (!l) return;
    _b.compose(_p.set(p.x, p.y, p.z), _q.set(q.x, q.y, q.z, q.w), _s.set(1, 1, 1));
    for (const x of l) if (!x.fallen || this.replay) { this.set(x, _m.multiplyMatrices(_b, x.local)); x.on = true; }
  }
  hide(id: number): void {
    const l = this.byPiece.get(id);
    if (l) for (const x of l) if (x.on && (!x.fallen || this.replay)) { this.set(x, ZERO); x.on = false; }
  }
  /** 构件碎了：挂件脱落，带着构件原来的速度掉下去 */
  shed(id: number, v: V3): void {
    for (const x of this.byPiece.get(id) ?? []) {
      if (!x.on || x.fallen) continue;
      if (x.b.flat) { this.set(x, ZERO); x.on = false; continue; } // 刷上去的字跟着墙皮一起没了
      const k = (): number => Math.random() - 0.5;
      const f: Fall = { x, p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(), v: new THREE.Vector3(v.x + k() * 1.5, v.y + k(), v.z + k() * 1.5), w: new THREE.Vector3(k() * 5, k() * 3, k() * 5), rest: 0 };
      x.b.mesh.getMatrixAt(x.i, _m);
      _m.decompose(f.p, f.q, f.s);
      x.fallen = _m.clone();
      this.falls.push(f);
    }
  }
  step(dt: number): boolean {
    if (!this.falls.length || dt <= 0) return false;
    for (let i = this.falls.length - 1; i >= 0; i--) {
      const f = this.falls[i];
      f.v.y -= 9.81 * dt;
      f.p.addScaledVector(f.v, dt);
      const a = f.w.length();
      if (a > 0.01) f.q.premultiply(_q.setFromAxisAngle(_p.copy(f.w).divideScalar(a), a * dt));
      if (f.p.y < 0.12) { f.p.y = 0.12; f.v.multiplyScalar(0.35); f.v.y = Math.abs(f.v.y) * 0.5; f.w.multiplyScalar(0.4); f.rest += dt + 0.2; }
      f.x.fallen!.compose(f.p, f.q, f.s);
      this.set(f.x, f.x.fallen!);
      if (f.rest > 1) this.falls.splice(i, 1);
    }
    return true;
  }
  /** 回放：脱落的件先回到原位跟着构件走，退出时再放回地上 */
  setReplay(on: boolean): void {
    this.replay = on;
    for (const l of this.byPiece.values()) for (const x of l) if (x.fallen) { this.set(x, on ? ZERO : x.fallen); x.on = !on; }
  }

  dispose(): void { for (const b of this.batches.values()) { (b.mesh.material as THREE.Material).dispose(); b.mesh.dispose(); } }
}

/** 关卡里手工指定的挂件：世界坐标 → 挂到构件自身坐标 */
export function placedDecor(sim: Simulation, defs: readonly DecorDef[]): DecorSpot[] {
  // 长爬梯按一米一段铺开，踏棍间距才对
  const all = defs.flatMap((d) => { const n = d.kind === 'ladder' ? Math.max(1, Math.round(d.sy ?? 1)) : 1; return n < 2 ? [d] : Array.from({ length: n }, (_, i) => ({ ...d, y: d.y + (i * d.sy!) / n, sy: d.sy! / n })); });
  return all.map((d) => {
    if (d.member < 0) return { kind: d.kind, piece: -1, local: new THREE.Matrix4().makeTranslation(d.x, d.y, d.z), tint: d.tint };
    const pc = sim.members[d.member].piece, p = sim.piecePos(pc), q = sim.pieceRot(pc);
    const inv = new THREE.Matrix4().compose(V(p.x, p.y, p.z), new THREE.Quaternion(q.x, q.y, q.z, q.w), V(1, 1, 1)).invert();
    const w = new THREE.Matrix4().compose(V(d.x, d.y, d.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(d.rx ?? 0, d.ry ?? 0, d.rz ?? 0, 'YXZ')), V(d.sx ?? 1, d.sy ?? 1, d.sz ?? 1));
    return { kind: d.kind, piece: pc.id, local: inv.multiply(w), tint: d.tint };
  });
}

/** 按构件的表面样式、朝向和位置自动布置挂件；种子固定，同一关每次一样 */
export function autoDecor(sim: Simulation, seed: number, opt: { homes?: boolean } = {}): DecorSpot[] {
  const r = new Rng(seed), out: DecorSpot[] = [], low = matQuality() === 'low';
  // 每组建筑的范围，用来判断墙的外侧和屋顶
  const box = new Map<string, { x0: number; x1: number; z0: number; z1: number; top: number }>();
  for (const m of sim.members) {
    const d = m.def, e = box.get(d.group) ?? { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, top: 0 };
    e.x0 = Math.min(e.x0, d.pos.x - d.half.x); e.x1 = Math.max(e.x1, d.pos.x + d.half.x); e.z0 = Math.min(e.z0, d.pos.z - d.half.z); e.z1 = Math.max(e.z1, d.pos.z + d.half.z); e.top = Math.max(e.top, d.pos.y + d.half.y);
    box.set(d.group, e);
  }
  const upright = (pc: Piece): boolean => { const q = sim.pieceRot(pc); return Math.abs(q.x) + Math.abs(q.y) + Math.abs(q.z) < 1e-3; };
  const add = (kind: DecorKind, pc: Piece, x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1, tint?: number): void => { out.push({ kind, piece: pc.id, local: new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), ry), V(sx, sy, sz)), tint }); };
  for (const m of sim.members) {
    const pc = m.piece, d = m.def;
    if (!upright(pc)) continue;
    const h = pc.half, B = box.get(d.group)!;
    const home = d.group !== 'main' ? r.next() < 0.75 : !!opt.homes;
    const wall = h.y > 0.8 && Math.min(h.x, h.z) < 0.25 && (d.kind === 'wall' || d.kind === 'infill');
    if (wall) {
      const alongX = h.x > h.z, L = alongX ? h.x : h.z, t = alongX ? h.z : h.x;
      const c = alongX ? (B.z0 + B.z1) / 2 : (B.x0 + B.x1) / 2, at = alongX ? d.pos.z : d.pos.x;
      const edge = alongX ? (at > c ? B.z1 - at : at - B.z0) : at > c ? B.x1 - at : at - B.x0;
      if (edge > 0.6) continue; // 内墙
      const s = at > c ? 1 : -1;
      const ry = alongX ? (s > 0 ? 0 : Math.PI) : s * (Math.PI / 2);
      const put = (kind: DecorKind, u: number, y: number, off = 0, sx = 1, sy = 1, tint?: number): void => { const w = t + off; const q = alongX ? s * u : -s * u; if (alongX) add(kind, pc, q, y, s * w, ry, sx, sy, 1, tint); else add(kind, pc, s * w, y, q, ry, sx, sy, 1, tint); };
      if (d.skin === 'window' && L > 0.9) {
        const n = Math.max(1, Math.floor((L * 2) / 1.7)), w = (L * 2) / n, hs = Math.min(0.68, h.y * 0.55), y0 = h.y * 0.12 - hs;
        for (let i = 0; i < n; i++) {
          const u = -L + (i + 0.5) * w;
          put('sill', u, y0, 0, 1, (hs * 2) / 1.36);
          const k = r.next();
          if (home && k < 0.34) put('cage', u, y0 - 0.02, 0, 0.95, (hs * 2 + 0.06) / 1.42, r.next() < 0.5 ? 0xffffff : 0xb98a70);
          else if (home && k < 0.46) put('awning', u, y0 + hs * 2 + 0.22, 0, 0.92, 1, r.next() < 0.5 ? 0xffffff : 0xc9b8a0);
          else if (home && k < 0.54 && !low) put('laundry', u, y0 + hs * 2 + 0.1);
          if (r.next() < (home ? 0.3 : 0.16)) put('ac', u + w * 0.5 * (r.next() < 0.5 ? 1 : -1) * (i === 0 || i === n - 1 ? 0 : 1) || u, y0 - 0.72 < -h.y + 0.1 ? y0 + 0.02 : y0 - 0.74, 0);
        }
      }
      if (d.skin === 'curtain' && !low) for (let u = -L + 1.25; u < L - 0.2; u += 1.25) put('mullion', u, 0, 0, 1, h.y * 2);
      // 落水管：贴着外墙端头，一层接一层
      const end = alongX ? d.pos.x : d.pos.z, lo = alongX ? B.x0 : B.z0;
      if (end - L - lo < 0.5 && (d.skin === 'window' || (!d.skin && d.mat !== 'concrete'))) put('pipe', (alongX ? s : -s) * (-L + 0.22), -h.y - 0.1, 0, 1, h.y * 2 + 0.2);
      if (d.kind === 'wall' && d.skin === 'window' && d.pos.y < 2 && r.next() < 0.12) put('light', 0, h.y * 0.72);
    } else if (d.kind === 'slab' && Math.abs(d.pos.y + h.y - B.top) < 0.05 && h.x > 1.2 && h.z > 1.2) {
      // 屋面：外沿压顶，中间放水箱、太阳能、通风管
      const y = h.y;
      const e = (cond: boolean, x: number, z: number, len: number, ry: number): void => { if (cond) add('coping', pc, x, y, z, ry, len, 1, 1); };
      e(B.z1 - (d.pos.z + h.z) < 0.3, 0, h.z - 0.08, h.x * 2, 0); e(d.pos.z - h.z - B.z0 < 0.3, 0, -h.z + 0.08, h.x * 2, Math.PI);
      e(B.x1 - (d.pos.x + h.x) < 0.3, h.x - 0.08, 0, h.z * 2, Math.PI / 2); e(d.pos.x - h.x - B.x0 < 0.3, -h.x + 0.08, 0, h.z * 2, -Math.PI / 2);
      const k = r.next(), px = r.range(-0.35, 0.35) * h.x, pz = r.range(-0.35, 0.35) * h.z;
      if (k < 0.3) add('tank', pc, px, y, pz, r.range(0, 6)); else if (k < 0.62 && home) add('solar', pc, px, y, pz, 0); else if (k < 0.75) add('dish', pc, px, y, pz, r.range(-0.6, 0.6)); else if (!home) for (let i = 0; i < 3; i++) add('duct', pc, px - 1 + i, y, pz, 0);
      if (r.next() < 0.6) add('vent', pc, -px * 1.6, y, -pz * 1.6 + 0.4, 0);
    }
  }
  return out;
}
