import * as THREE from 'three';
import type { SiteKind, SiteProp } from '../levels/site';
import { type Fin, Kit, fin } from './kit';
import { decal } from './models';

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const DARK = fin(0x26282a, { rough: 0.7 });
const GLASS = fin(0x10181c, { rough: 0.06, metal: 0.5 });
const WOOD = fin(0x9a7448, { tex: 'wood', rough: 0.85, scale: 1.5 });
const STEEL = fin(0x8f9599, { tex: 'steel', rough: 0.5, metal: 0.6, rust: 0.35 });
const CHROME = fin(0xc9cdd0, { rough: 0.2, metal: 0.9 });
const TIRE = fin(0x1b1c1e, { rough: 0.95 });

/** 轿车 / 面包车外形，车头 -Z */
export function carBody(k: Kit, c: number, van: boolean): void {
  const P = fin(c, { rough: 0.28, metal: 0.3 }), L = van ? 2.3 : 2.2, top = van ? 1.92 : 1.44;
  const s = new THREE.Shape();
  s.moveTo(-L, 0.38); s.lineTo(-L + 0.42, 0.36); s.absarc(-L + 0.86, 0.34, 0.38, Math.PI, 0, true); s.lineTo(L - 1.2, 0.34); s.absarc(L - 0.82, 0.34, 0.38, Math.PI, 0, true); s.lineTo(L, 0.4);
  if (van) { s.lineTo(L, 1.0); s.lineTo(-L + 0.5, 1.0); s.lineTo(-L + 0.05, 0.86); } else { s.lineTo(L + 0.02, 0.88); s.lineTo(L - 0.5, 0.94); s.lineTo(-0.85, 0.92); s.lineTo(-L + 0.18, 0.76); s.lineTo(-L - 0.02, 0.62); }
  k.side(s, 1.74, P, 0, 0.05);
  if (van) { k.side([[-L + 0.42, 0.98], [-L + 0.98, top - 0.08], [L - 0.06, top - 0.06], [L - 0.02, 0.98]], 1.6, GLASS, 0, 0.03); k.rbox(1.62, 0.08, L * 2 - 1.1, 0.035, P, 0, top, 0.48); for (const x of [-0.8, 0.8]) for (const z of [-0.2, 0.9, L - 0.08]) k.bar(V(x * 1.03, 0.98, z), V(x * 0.99, top, z), 0.045, P, 6); }
  else { k.side([[-0.92, 0.9], [-0.2, top - 0.05], [0.92, top - 0.05], [1.62, 0.92]], 1.44, GLASS, 0, 0.04); k.rbox(1.4, 0.06, 1.16, 0.03, P, 0, top - 0.02, 0.36); for (const x of [-1, 1]) { k.bar(V(x * 0.78, 0.92, -0.93), V(x * 0.69, top - 0.03, -0.2), 0.03, P, 6).bar(V(x * 0.78, 0.92, 1.62), V(x * 0.69, top - 0.03, 0.92), 0.04, P, 6).bar(V(x * 0.79, 0.92, 0.36), V(x * 0.7, top - 0.03, 0.36), 0.022, DARK, 5); } }
  for (const x of [-1, 1]) {
    for (const z of [-L + 0.86, L - 0.82]) { k.cyl(0.33, 0.33, 0.22, 'x', TIRE, x * 0.78, 0.33, z, 20).cyl(0.2, 0.2, 0.23, 'x', CHROME, x * 0.785, 0.33, z, 12); }
    k.rbox(0.34, 0.13, 0.08, 0.03, fin(0xe9ecec, { rough: 0.1 }), x * 0.62, 0.66, -L + 0.0).rbox(0.3, 0.13, 0.06, 0.02, fin(0x8d1712, { rough: 0.2 }), x * 0.64, 0.74, L + 0.02);
    k.rbox(0.16, 0.1, 0.1, 0.03, P, x * 1.0, 0.98, van ? -L + 0.75 : -0.7).box(0.008, 0.5, 0.01, DARK, x * 0.925, 0.66, 0.36).box(0.008, 0.5, 0.01, DARK, x * 0.925, 0.66, -0.75);
  }
  k.rbox(1.66, 0.16, 0.12, 0.04, DARK, 0, 0.42, -L - 0.02).rbox(1.66, 0.16, 0.12, 0.04, DARK, 0, 0.44, L + 0.03).box(0.44, 0.13, 0.02, fin(0x1d4fa3, { rough: 0.5 }), 0, 0.44, -L - 0.09).box(0.44, 0.13, 0.02, fin(0x1d4fa3, { rough: 0.5 }), 0, 0.6, L + 0.06);
}

const BUILD: Record<SiteKind, (k: Kit, o: SiteProp, g: THREE.Group) => void> = {
  cabin(k, _o, g) {
    const W = fin(0xdedcd2, { tex: 'sheet', scale: 0.5, rough: 0.55, rust: 0.06 }), B = fin(0x2b6699, { rough: 0.45, metal: 0.1 }), F = fin(0xeeeee8, { rough: 0.5 });
    k.box(5.4, 2.4, 2.4, W, 0, 1.42, 0).box(5.56, 0.14, 2.56, B, 0, 0.2, 0);
    for (const x of [-2.7, 0, 2.7]) for (const z of [-1.2, 1.2]) k.rbox(0.09, 2.5, 0.09, 0.015, B, x, 1.42, z);
    k.side([[-1.45, 2.62], [0, 2.95], [1.45, 2.62], [1.45, 2.68], [0, 3.02], [-1.45, 2.68]], 5.8, B, 0, 0);
    k.at(1.75, 0.27, 1.2, 0, 0, 0, () => k.box(0.94, 2.06, 0.05, F, 0, 1.03, 0).rbox(0.84, 1.98, 0.05, 0.01, B, 0, 0.99, 0.02).box(0.4, 0.55, 0.02, GLASS, 0, 1.5, 0.05).rbox(0.03, 0.12, 0.05, 0.01, CHROME, -0.34, 1.0, 0.06).box(1.1, 0.1, 0.5, STEEL, 0, -0.08, 0.3).box(1.1, 0.1, 0.25, STEEL, 0, -0.2, 0.62));
    for (const x of [-1.5, 0.1]) k.at(x, 1.7, 1.2, 0, 0, 0, () => { k.box(1.2, 0.95, 0.04, GLASS, 0, 0, 0.005); for (const y of [-0.49, 0.49]) k.box(1.28, 0.06, 0.08, F, 0, y, 0.02); for (const q of [-0.61, 0, 0.61]) k.box(0.05, 0.98, 0.07, F, q, 0, 0.02); for (let i = 0; i < 9; i++) k.box(0.012, 0.95, 0.012, STEEL, -0.52 + i * 0.13, 0, 0.09); });
    k.at(-2.3, 0.42, 1.24, 0, 0, 0, () => k.rbox(0.76, 0.54, 0.28, 0.02, fin(0xe2e1da, { rough: 0.5 }), 0, 0.4, 0.2).cyl(0.2, 0.2, 0.02, 'z', DARK, -0.1, 0.4, 0.345, 18).box(0.7, 0.03, 0.34, STEEL, 0, 0.11, 0.17));
    k.tube([[-2.1, 1.1, 1.3], [-2.0, 1.5, 1.26], [-2.0, 2.3, 1.25]], 0.025, F, 6);
    const d = decal('安全生产', 1.9, 0.34, '#c3271a'); d.position.set(-0.75, 2.42, 1.225); g.add(d);
  },
  container(k, o) {
    const C = fin(o.tint, { tex: 'steel', rough: 0.55, metal: 0.2, rust: 0.4 }), L = 3.03, H = 2.5;
    // 波纹侧板
    for (const z of [-1.18, 1.18]) for (let i = 0; i < 28; i++) k.box(0.215, H - 0.24, 0.03, C, -L + 0.12 + (i + 0.5) * 0.207, H / 2, z + (i % 2 ? 0.022 : -0.012) * Math.sign(z));
    k.box(L * 2 - 0.1, 0.04, 2.36, C, 0, H - 0.05, 0).box(L * 2 - 0.1, 0.1, 2.3, DARK, 0, 0.12, 0);
    for (const x of [-L, L]) for (const z of [-1.19, 1.19]) k.box(0.12, H, 0.12, C, x, H / 2, z);
    for (const y of [0.08, H - 0.05]) { for (const z of [-1.2, 1.2]) k.box(L * 2, 0.13, 0.08, C, 0, y, z); for (const x of [-L, L]) k.box(0.1, 0.13, 2.4, C, x, y, 0); }
    k.box(0.05, H - 0.2, 2.3, C, -L + 0.02, H / 2, 0);
    for (const z of [-0.58, 0.58]) { k.box(0.05, H - 0.24, 1.1, C, L - 0.01, H / 2, z); for (const q of [-0.3, 0.3]) { k.cyl(0.022, 0.022, H - 0.2, 'y', STEEL, L + 0.05, H / 2, z + q, 8); for (const y of [0.4, 2.1]) k.box(0.05, 0.08, 0.1, STEEL, L + 0.04, y, z + q); } k.box(0.03, 0.035, 0.3, STEEL, L + 0.07, 1.1, z); }
    for (const x of [-L, L]) for (const y of [0.06, H]) for (const z of [-1.19, 1.19]) k.box(0.18, 0.13, 0.17, STEEL, x, y, z);
  },
  skip(k) { // 垃圾料斗
    const C = fin(0xb1792a, { tex: 'steel', rough: 0.6, metal: 0.2, rust: 0.6 });
    k.side([[-0.85, 1.15], [-0.85, 1.05], [-0.6, 0.18], [0.6, 0.18], [0.85, 1.05], [0.85, 1.15], [0.79, 1.15], [0.54, 0.24], [-0.54, 0.24], [-0.79, 1.15]], 3.5, C, 0, 0);
    for (const x of [-1.75, 1.75]) k.side([[-0.85, 1.12], [-0.58, 0.2], [0.58, 0.2], [0.85, 1.12]], 0.05, C, x, 0);
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) k.box(0.07, 0.95, 0.06, C, -1.45 + i * 0.58, 0.65, s * 0.75, s * 0.27);
    for (let i = 0; i < 16; i++) k.box(0.2 + ((i * 7) % 5) * 0.09, 0.14, 0.22 + ((i * 3) % 4) * 0.08, fin([0x9b8f80, 0xa3573a, 0x8d8577][i % 3], { tex: i % 3 === 1 ? 'brick' : 'concrete', rough: 1 }), -1.4 + (i % 6) * 0.55, 0.88 + ((i * 5) % 7) * 0.04, -0.45 + (i % 3) * 0.42, i, i * 0.7, i * 0.4);
  },
  mixer(k) {
    const C = fin(0xc46a22, { tex: 'steel', rough: 0.5, metal: 0.2, rust: 0.3 });
    k.at(0, 1.02, 0, 0, 0, 0.55, () => k.lathe([[0.001, -0.42], [0.26, -0.4], [0.44, -0.12], [0.46, 0.08], [0.24, 0.52], [0.22, 0.52], [0.42, 0.08]], 'y', C, 0, 0, 0, 24).lathe([[0.46, -0.05], [0.5, -0.05], [0.5, 0.03], [0.46, 0.03]], 'y', STEEL, 0, 0, 0, 24));
    for (const z of [-0.5, 0.5]) k.bar(V(-0.55, 0.05, z), V(0, 0.98, z * 0.98), 0.03, STEEL).bar(V(0.55, 0.05, z), V(0, 0.98, z * 0.98), 0.03, STEEL).bar(V(-0.55, 0.12, z), V(0.55, 0.12, z), 0.025, STEEL);
    k.cyl(0.2, 0.2, 0.1, 'z', TIRE, -0.55, 0.2, 0.56, 16).cyl(0.2, 0.2, 0.1, 'z', TIRE, -0.55, 0.2, -0.56, 16).put(new THREE.TorusGeometry(0.24, 0.016, 6, 20), STEEL, 0.05, 1.0, 0.62).rbox(0.36, 0.4, 0.3, 0.03, C, -0.5, 0.75, 0);
  },
  spool(k) { for (const x of [-0.42, 0.42]) { k.cyl(0.62, 0.62, 0.06, 'x', WOOD, x, 0.62, 0, 24); for (let i = 0; i < 4; i++) k.box(0.02, 0.09, 1.1, WOOD, x * 1.1, 0.62, 0, (i * Math.PI) / 4); } k.cyl(0.4, 0.4, 0.78, 'x', fin(0x1e2022, { rough: 0.6 }), 0, 0.62, 0, 22); for (let i = 0; i < 9; i++) k.put(new THREE.TorusGeometry(0.4, 0.04, 6, 22).rotateY(Math.PI / 2), fin(0x232527, { rough: 0.6 }), -0.34 + i * 0.085, 0.62, 0); },
  drums(k, o) { [[-0.55, 0, 0], [0.12, -0.18, 1], [0.6, 0.42, 2], [-0.1, 0.48, 0]].forEach(([x, z, c]) => { const D = fin([0x2d5f86, 0x9a3b22, 0x3f6b4a][(c + Math.floor(o.s * 3)) % 3], { tex: 'steel', rough: 0.5, metal: 0.25, rust: 0.45 }); k.lathe([[0, 0], [0.29, 0], [0.3, 0.02], [0.29, 0.04], [0.29, 0.28], [0.305, 0.3], [0.29, 0.32], [0.29, 0.58], [0.305, 0.6], [0.29, 0.62], [0.29, 0.86], [0.3, 0.88], [0.29, 0.9], [0.28, 0.87], [0, 0.87]], 'y', D, x, 0, z, 22).cyl(0.03, 0.03, 0.02, 'y', STEEL, x + 0.16, 0.88, z, 8); }); },
  toilet(k) { const C = fin(0x2e7f8c, { rough: 0.5 }), W = fin(0xdfe3e2, { rough: 0.5 }); k.rbox(1.1, 2.15, 1.1, 0.04, C, 0, 1.15, 0).rbox(0.86, 1.9, 0.04, 0.02, W, 0, 1.1, 0.55).box(0.3, 0.05, 0.03, DARK, 0.0, 1.85, 0.575).cyl(0.05, 0.05, 0.5, 'y', DARK, -0.4, 2.4, -0.4, 10).side([[-0.62, 2.2], [0, 2.42], [0.62, 2.2]], 1.18, W, 0, 0.01).rbox(0.04, 0.12, 0.05, 0.01, DARK, 0.34, 1.1, 0.58); for (let i = 0; i < 5; i++) k.box(0.7, 0.012, 0.02, C, 0, 0.35 + i * 0.05, 0.575); },
  tower(k) { // 移动照明车
    const Y = fin(0xc79a22, { tex: 'steel', rough: 0.5, rust: 0.2 });
    k.rbox(1.1, 0.75, 1.9, 0.05, Y, 0, 0.78, 0).cyl(0.3, 0.3, 0.18, 'x', TIRE, -0.68, 0.3, 0.1, 18).cyl(0.3, 0.3, 0.18, 'x', TIRE, 0.68, 0.3, 0.1, 18).bar(V(0, 0.45, -0.95), V(0, 0.42, -1.9), 0.04, STEEL);
    for (const [x, z] of [[-0.75, -0.9], [0.75, -0.9], [-0.75, 0.9], [0.75, 0.9]]) k.bar(V(x * 0.6, 0.55, z * 0.95), V(x * 1.4, 0.05, z * 1.25), 0.03, STEEL).cyl(0.1, 0.1, 0.03, 'y', STEEL, x * 1.4, 0.03, z * 1.25, 10);
    k.box(0.12, 2.6, 0.12, STEEL, 0, 2.2, 0.55).box(0.09, 2.6, 0.09, STEEL, 0, 4.4, 0.55).box(1.7, 0.07, 0.07, STEEL, 0, 5.7, 0.55);
    for (const x of [-0.68, -0.23, 0.23, 0.68]) k.at(x, 5.85, 0.6, 0.35, 0, 0, () => k.rbox(0.38, 0.3, 0.14, 0.03, DARK).box(0.32, 0.24, 0.02, fin(0xf2efdf, { rough: 0.15, emissive: 0xfff0cc, glow: 0.5 }), 0, 0, 0.075));
    for (let i = 0; i < 6; i++) k.box(0.02, 0.05, 0.7, DARK, 0.56, 0.62 + i * 0.07, 0.3);
  },
  bricks(k, o) { const B = fin(0xa8573a, { tex: 'brick', rough: 0.95, scale: 2 }); for (const x of [-0.42, 0, 0.42]) k.box(0.1, 0.1, 1.1, WOOD, x, 0.05, 0); k.box(1.15, 0.03, 1.15, WOOD, 0, 0.115, 0); for (let y = 0; y < 8; y++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { if (y === 7 && (i * 3 + j) % 5 < 2 + o.s * 2) continue; k.box(0.24, 0.1, 0.245, B, -0.4 + i * 0.262 + ((y * 7 + i) % 3) * 0.004, 0.185 + y * 0.106, -0.4 + j * 0.262); } },
  cement(k) { const S = fin(0xb9b1a0, { tex: 'plaster', rough: 0.95, scale: 2 }), T = fin(0x35618b, { rough: 0.8 }); k.box(1.25, 0.12, 0.95, WOOD, 0, 0.06, 0); for (let y = 0; y < 5; y++) for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) if (y < 4 || i < 2) k.rbox(0.41, 0.13, 0.5, 0.055, S, -0.42 + i * 0.42 + (y % 2) * 0.02, 0.19 + y * 0.125, -0.24 + j * 0.48 + (y % 2) * 0.02, 0, (y % 2) * 0.04); k.rbox(0.95, 0.04, 1.02, 0.015, T, -0.2, 0.83, 0, 0.02, 0.1, 0.03); },
  pipes(k) { const P = fin(0x8f8a80, { tex: 'steel', rough: 0.6, metal: 0.4, rust: 0.6 }); const R = 0.15; for (let r = 0; r < 4; r++) for (let i = 0; i < 4 - r; i++) { const x = (i - (3 - r) / 2) * R * 2.03, y = R + 0.1 + r * R * 1.76; k.cyl(R, R, 4.1 + ((r + i) % 3) * 0.1, 'z', P, x, y, 0, 14).cyl(R * 0.86, R * 0.86, 4.14 + ((r + i) % 3) * 0.1, 'z', DARK, x, y, 0, 12); } for (const z of [-1.4, 1.4]) { k.box(1.4, 0.1, 0.12, WOOD, 0, 0.05, z); for (const x of [-0.7, 0.7]) k.box(0.06, 0.8, 0.06, STEEL, x, 0.4, z); } },
  sand() { /* 由 scenery 的沙堆几何体绘制 */ },
  generator(k) { const C = fin(0x3d7650, { tex: 'steel', rough: 0.5, rust: 0.2 }); k.rbox(2.2, 1.05, 0.95, 0.05, C, 0, 0.72, 0).box(2.3, 0.14, 1.05, DARK, 0, 0.12, 0); for (let i = 0; i < 9; i++) k.box(0.7, 0.03, 0.02, DARK, 0.55, 0.45 + i * 0.07, 0.485); k.box(0.55, 0.4, 0.02, DARK, -0.6, 0.85, 0.482).cyl(0.05, 0.05, 0.5, 'y', STEEL, 0.8, 1.45, -0.2, 10).tube([[-1.0, 0.4, 0.5], [-1.3, 0.05, 0.9], [-2.2, 0.03, 0.8], [-3.0, 0.03, 1.4]], 0.025, TIRE, 6); for (const z of [-0.35, 0.35]) k.put(new THREE.TorusGeometry(0.07, 0.018, 6, 14), STEEL, 0, 1.3, z); },
  car(k, o) { carBody(k, [0x9aa1a6, 0x1f2a38, 0x7d1f1b, 0xd9d9d4][Math.floor(o.s * 4)], false); },
  van(k, o) { carBody(k, [0xd9d9d4, 0x8f979c, 0x5a6d7d][Math.floor(o.s * 3)], true); },
  haystack(k) { k.lathe([[0, 2.5], [0.16, 2.35], [0.55, 1.95], [1.0, 1.2], [1.25, 0.6], [1.22, 0.1], [1.15, 0]], 'y', fin(0xb8954e, { tex: 'wood', rough: 1, scale: 2.2 }), 0, 0, 0, 22).bar(V(0, 0, 0), V(0.05, 2.9, 0.02), 0.04, WOOD); for (let i = 0; i < 70; i++) { const a = i * 2.4, y = 0.15 + ((i * 37) % 100) / 52, r = 1.3 - y * 0.48; k.box(0.012, 0.4, 0.012, fin(0xcaa95e, { rough: 1 }), Math.cos(a) * r, y, Math.sin(a) * r, 0.5 * Math.sin(a), 0, -0.5 * Math.cos(a)); } },
  well(k) { const S = fin(0x9a9488, { tex: 'concrete', rough: 0.95 }); k.lathe([[0.78, 0], [0.78, 0.62], [0.74, 0.68], [0.52, 0.68], [0.5, 0.62], [0.5, 0.05], [0, 0.05]], 'y', S, 0, 0, 0, 26); for (const x of [-0.7, 0.7]) k.box(0.12, 1.9, 0.12, WOOD, x, 0.95, 0); k.cyl(0.07, 0.07, 1.5, 'x', WOOD, 0, 1.5, 0, 12).side([[-0.62, 1.78], [0, 2.2], [0.62, 1.78], [0.62, 1.72], [0, 2.12], [-0.62, 1.72]], 1.8, fin(0x7e4a35, { tex: 'tile', rough: 0.9 }), 0, 0).cyl(0.13, 0.16, 0.26, 'y', STEEL, 0.1, 0.98, 0, 14).bar(V(0.1, 1.1, 0), V(0.1, 1.5, 0), 0.012, DARK, 5).tube([[0.78, 1.5, 0], [0.9, 1.5, 0], [0.9, 1.25, 0], [1.05, 1.25, 0]], 0.016, STEEL, 6); },
  woodpile(k) { for (let r = 0; r < 6; r++) for (let i = 0; i < 13 - (r % 2); i++) { const a = 0.075 + ((r * 13 + i * 7) % 5) * 0.006; k.cyl(a, a, 0.85 + ((i * 5 + r) % 4) * 0.05, 'z', fin((i + r) % 3 ? 0x7f6446 : 0x93754f, { tex: 'wood', rough: 0.95, scale: 1.5 }), -1.05 + (i + (r % 2) * 0.5) * 0.172, 0.09 + r * 0.142, 0, 9); } for (const x of [-1.2, 1.2]) k.box(0.07, 1.1, 0.07, WOOD, x, 0.55, 0); },
};

/** 场边道具：每件合成几次绘制 */
export function buildSite(list: SiteProp[]): THREE.Group {
  const root = new THREE.Group();
  for (const o of list) {
    const k = new Kit(), extra = new THREE.Group();
    BUILD[o.kind](k, o, extra);
    const g = k.done();
    if (extra.children.length) g.add(...extra.children);
    g.position.set(o.x, 0, o.z);
    g.rotation.y = o.ry;
    root.add(g);
  }
  return root;
}

/** 路边停着的车：同色的合成一次绘制 */
export function parkedCars(at: { x: number; z: number; ry: number; van: boolean; c: number }[]): THREE.Group {
  const k = new Kit();
  for (const o of at) k.at(o.x, 0, o.z, 0, o.ry, 0, () => carBody(k, o.c, o.van));
  return k.done();
}
export type { Fin };
