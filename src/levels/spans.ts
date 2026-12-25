import { v3 } from '../core/math';
import { Blueprint } from '../sim/blueprint';
import type { Built } from './buildings';
import { block, grow, lean, gusset, polar, shell, yaw } from './parts';
import { lattice } from './skyline';

const TAU = Math.PI * 2;
const steps = (a: number, b: number, n: number): number[] => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

/** 高架桥：六座花瓶墩，两幅箱梁，桥面与护栏 */
export function viaduct(): Built {
  const bp = new Blueprint(), px = [-23.75, -14.25, -4.75, 4.75, 14.25, 23.75], H = 6.4, key: number[] = [], caps: number[] = [];
  px.forEach((x, i) => {
    let prev = -1;
    for (let k = 0; k < 2; k++) { const id = bp.box('column', 'concrete', x, (H / 2) * (k + 0.5), 0, 1.3, H / 2, 2.3, { tint: 0xb4b0a6 }); bp.connect(k ? prev : id, k ? id : -1, v3(x, (H / 2) * k, 0), v3(0, k ? 1 : -1, 0), 1.3, 2.3, { t1: v3(1, 0, 0), cls: 'main:pier' }); prev = id; if (!k && i > 0 && i < 5) key.push(id); }
    const cap = bp.box('beam', 'concrete', x, H + 0.55, 0, 1.6, 1.1, 8.2, { tint: 0xb9b5ab }); bp.connect(prev, cap, v3(x, H, 0), v3(0, 1, 0), 1.3, 2.3, { t1: v3(1, 0, 0), cls: 'main:pier' }); caps.push(cap);
  });
  const Y = H + 1.1, decks: number[] = [], rails: number[] = [];
  for (let s = 0; s < 5; s++) for (const z of [-2.3, 2.3]) {
    // 每跨两段，中间湿接缝
    const x0 = px[s], x1 = px[s + 1], m = (x0 + x1) / 2, seg: number[] = [];
    for (const [a, b] of [[x0, m], [m, x1]]) {
      const g = bp.box('beam', 'concrete', (a + b) / 2, Y + 0.5, z, b - a - 0.04, 1.0, 2.6, { tint: 0xbab6ac }), d = bp.box('slab', 'concrete', (a + b) / 2, Y + 1.12, z, b - a - 0.03, 0.24, 4.5, { tint: 0x55575a });
      bp.connect(g, d, v3((a + b) / 2, Y + 1.0, z), v3(0, 1, 0), b - a, 2.6, { t1: v3(1, 0, 0), cls: 'main:deck' });
      const w = bp.box('infill', 'concrete', (a + b) / 2, Y + 1.6, z + Math.sign(z) * 2.1, b - a - 0.05, 0.72, 0.18, { tint: 0xc4c0b6 }); bp.connect(d, w, v3((a + b) / 2, Y + 1.24, z + Math.sign(z) * 2.1), v3(0, 1, 0), b - a, 0.18, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:parapet' });
      rails.push(w); seg.push(g); decks.push(d);
      bp.decor.push({ kind: 'rail', member: w, x: (a + b) / 2, y: Y + 1.7, z: z + Math.sign(z) * 2.1, sx: b - a, sy: 0.5, tint: 0xd0d4d6 });
    }
    bp.connect(seg[0], seg[1], v3(m, Y + 0.5, z), v3(1, 0, 0), 1.0, 2.6, { t1: v3(0, 1, 0), cls: 'main:joint' });
    bp.connect(caps[s], seg[0], v3(x0 + 0.5, Y, z), v3(0, 1, 0), 0.6, 2, { t1: v3(1, 0, 0), cls: 'main:bearing' }); bp.connect(caps[s + 1], seg[1], v3(x1 - 0.5, Y, z), v3(0, 1, 0), 0.6, 2, { t1: v3(1, 0, 0), cls: 'main:bearing' });
  }
  grow(bp, 1.7);
  block(bp, { x: -10, z: -27, w: 15, d: 7, floors: 2, h: 3.3, mat: 'brick', tint: 0xb98a68, group: 'tea' });
  block(bp, { x: 22, z: -28, w: 11, d: 7, floors: 2, h: 3.2, mat: 'panel', tint: 0xd7d9d2, group: 'signal' });
  return { bp, key, minor: rails.slice(0, 3), targets: { pier: 0.3, joint: 0.4, bearing: 0.35, deck: 0.15, parapet: 0.1 } };
}

/** 体育馆穹顶：柱圈、肋环网壳、压型板屋面，顶上一圈天窗 */
export function dome(): Built {
  const bp = new Blueprint(), N = 20, H = 4.4, Rb = 13, rise = 6.6, key: number[] = [];
  const ang = (i: number): number => (TAU * i) / N;
  const cols: number[] = [], ring0: number[] = [];
  for (let i = 0; i < N; i++) { const p = polar(Rb, ang(i), 0), id = bp.box('column', 'concrete', p.x, H / 2, p.z, 0.7, H, 0.7, { q: yaw(-ang(i)), tint: 0xbeb8ac }); bp.connect(id, -1, p, v3(0, -1, 0), 0.7, 0.7); cols.push(id); if (Math.sin(ang(i)) > -0.6) key.push(id); }
  for (let i = 0; i < N; i++) { const j = (i + 1) % N, p = polar(Rb, ang(i), H + 0.3), q = polar(Rb, ang(j), H + 0.3), id = bp.rod('beam', 'concrete', p, q, 0.6, 0.6, { tint: 0xb5afa3 }); ring0.push(id); for (const c of [i, j]) { const o = polar(Rb, ang(c), H); bp.connect(cols[c], id, o, v3(0, 1, 0), 0.6, 0.6, { cls: 'main:beam-column' }); } }
  ring0.forEach((id, i) => bp.connect(id, ring0[(i + 1) % N], polar(Rb, ang(i + 1), H + 0.3), polar(1, ang(i + 1) + Math.PI / 2, 0), 0.6, 0.6, { t1: v3(0, 1, 0), cls: 'main:hoop' }));
  // 填充墙与大门
  for (let i = 0; i < N; i++) { if (i === 4 || i === 5) continue; const a = ang(i + 0.5), p = polar(Rb * Math.cos(Math.PI / N), a, 0), w = 2 * Rb * Math.sin(Math.PI / N) - 0.75, id = bp.box('infill', i % 2 ? 'glass' : 'brick', p.x, H / 2, p.z, 0.2, H - 0.1, w, { q: yaw(-a), tint: i % 2 ? undefined : 0xb0704f, skin: i % 2 ? 'curtain' : undefined }); bp.connect(id, -1, p, v3(0, -1, 0), 0.2, w, { t1: polar(1, a, 0), k: 0.05, cls: 'main:infill-ground' }); }
  // 肋：四段折线近似球面
  const K = 5, rr = (k: number): number => Rb * Math.cos(((k / K) * Math.PI) / 2 * 0.86), yy = (k: number): number => H + 0.6 + rise * Math.sin(((k / K) * Math.PI) / 2 * 0.86) / Math.sin((Math.PI / 2) * 0.86);
  const rib: number[][] = [], hoop: number[][] = [], roof: number[] = [];
  for (let i = 0; i < N; i++) { rib.push([]); for (let k = 0; k < K; k++) { const p = polar(rr(k), ang(i), yy(k)), q = polar(rr(k + 1), ang(i), yy(k + 1)), id = bp.rod('beam', 'steel', p, q, 0.24, 0.24, { tint: 0xd8dad6, skin: 'pipe' }), d = v3(q.x - p.x, q.y - p.y, q.z - p.z); if (k) bp.connect(rib[i][k - 1], id, p, d, 0.24, 0.24, { cls: 'main:rib' }); else { bp.connect(ring0[i], id, p, d, 0.24, 0.24, { cls: 'main:springing' }); } rib[i].push(id); } }
  for (let k = 1; k <= K; k++) { hoop.push([]); for (let i = 0; i < N; i++) { const j = (i + 1) % N, p = polar(rr(k), ang(i), yy(k)), q = polar(rr(k), ang(j), yy(k)), id = bp.rod('beam', 'steel', p, q, 0.18, 0.18, { tint: 0xd8dad6, skin: 'pipe' }); gusset(bp, id, rib[i][k - 1], p, 0.2, 'main:hoopj'); gusset(bp, id, rib[j][k - 1], q, 0.2, 'main:hoopj'); hoop[k - 1].push(id); } }
  // 屋面板：每格一块，坐在环向杆上
  for (let k = 0; k < K; k++) for (let i = 0; i < N; i++) {
    if (k === K - 1 || (i * 5 + k * 3) % 19 === 4) continue;
    const a = ang(i + 0.5), c = Math.cos(Math.PI / N), p0 = polar(rr(k) * c, a, yy(k) + 0.2), p1 = polar(rr(k + 1) * c, a, yy(k + 1) + 0.2), L = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z), w = ((rr(k) + rr(k + 1)) / 2) * 2 * Math.sin(Math.PI / N) - 0.05, m = v3((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2);
    const tilt = Math.atan2(rr(k) * c - rr(k + 1) * c, yy(k + 1) - yy(k)), q = yaw(-a), s = Math.sin(tilt / 2), z = Math.cos(tilt / 2);
    // 先绕竖轴转到该格，再绕自身 Z 轴后仰
    const id = bp.box('roof', 'steel', m.x, m.y, m.z, 0.1, L - 0.04, w, { q: { x: q.y * s, y: q.y * z, z: q.w * s, w: q.w * z }, skin: 'sheet', tint: (i + k) % 5 === 0 ? 0x7f9aa3 : 0x8fabb4 });
    roof.push(id);
    const lo = k ? hoop[k - 1][i] : ring0[i];
    for (const [t, y] of [[lo, k], [hoop[k][i], k + 1]] as const) gusset(bp, id, t, polar(rr(y) * c, a, yy(y) + 0.1), 0.24, 'main:roof');
  }
  const crown = bp.box('roof', 'steel', 0, yy(K) + 0.3, 0, rr(K) * 2 + 0.7, 0.3, rr(K) * 2 + 0.7, { skin: 'disc', tint: 0xc9cdca });
  for (let i = 0; i < N; i++) bp.connect(hoop[K - 1][i], crown, polar(rr(K) * Math.cos(Math.PI / N), ang(i + 0.5), yy(K) + 0.12), v3(0, 1, 0), 0.3, 0.2, { cls: 'main:roof' });
  bp.decor.push({ kind: 'sign', member: ring0[4], x: Math.cos(ang(5)) * (Rb + 0.2), y: H + 0.9, z: Math.sin(ang(5)) * (Rb + 0.2), ry: 0, sx: 1.6 });
  grow(bp, 2.1);
  block(bp, { x: -42.5, z: 4, w: 9, d: 20, floors: 4, h: 3.1, mat: 'brick', tint: 0xbd8a68, group: 'dorm' });
  return { bp, key, minor: [roof[2], roof[9]], targets: { 'column-ground': 0.32, 'beam-column': 0.32, hoop: 0.35, rib: 0.36, springing: 0.36, hoopj: 0.36, roof: 0.3 } };
}

/** 电视塔：混凝土塔身、塔楼、格构天线，总高一百一十多米 */
export function tvTower(): Built {
  const bp = new Blueprint(), N = 12, H = 30, R = (y: number): number => 2.75 - (y / H) * 1.15 + 0.9 * Math.max(0, 1 - y / 5) ** 2;
  const S = shell(bp, { N, ys: steps(0, H, 15), R, t: 0.34, mat: 'concrete', tint: (k) => (k % 2 ? 0xc6c1b6 : 0xcfcac0), name: 'shaft' });
  const fl: number[] = [];
  for (const [i, [y, r]] of ([[H + 0.2, 4.6], [H + 3.6, 5.2], [H + 7, 4.4]] as const).entries()) { const id = bp.box('slab', 'concrete', 0, y, 0, r * 2, 0.4, r * 2, { skin: 'disc', tint: i === 2 ? 0xb8432c : 0xc4bfb4 }); fl.push(id); }
  S[14].forEach((id, i) => bp.connect(id, fl[0], polar(R(H), (TAU * (i + 0.5)) / N, H), v3(0, 1, 0), 0.34, 0.8, { t1: polar(1, (TAU * (i + 0.5)) / N, 0), cls: 'main:podfoot' }));
  const posts: number[] = [], glass: number[] = [];
  for (let k = 0; k < 2; k++) {
    const y0 = H + 0.4 + k * 3.4, h = 3.0;
    for (let i = 0; i < 6; i++) { const p = polar(2.2, (TAU * (i + 0.5)) / 6, y0), id = bp.box('column', 'concrete', p.x, y0 + h / 2, p.z, 0.45, h, 0.45); bp.connect(fl[k], id, p, v3(0, 1, 0), 0.45, 0.45, { cls: 'main:pod' }); bp.connect(id, fl[k + 1], v3(p.x, y0 + h, p.z), v3(0, 1, 0), 0.45, 0.45, { cls: 'main:pod' }); posts.push(id); }
    const r = k ? 4.3 : 4.5, M = 14;
    for (let i = 0; i < M; i++) { const a = (TAU * (i + 0.5)) / M, p = polar(r * Math.cos(Math.PI / M), a, y0), id = bp.box('infill', 'glass', p.x, y0 + h / 2, p.z, 0.1, h - 0.04, 2 * r * Math.sin(Math.PI / M) - 0.03, { q: yaw(-a), skin: 'curtain' }); bp.connect(fl[k], id, p, v3(0, 1, 0), 0.1, 1.6, { t1: polar(1, a, 0), k: 0.05, cls: 'main:glass' }); glass.push(id); }
  }
  let prev = fl[2], y = H + 7.2;
  for (const [w, l, c] of [[1.5, 4.5, 0xc9422b], [1.0, 4.5, 0xe4e4de], [0.55, 5, 0xc9422b]] as const) { const id = lattice(bp, 'post', v3(0, y, 0), v3(0, y + l, 0), w, c); bp.connect(prev, id, v3(0, y, 0), v3(0, 1, 0), w * 0.9, w * 0.9, { cls: 'main:mast' }); prev = id; y += l; }
  for (let i = 0; i < 12; i++) { const a = (TAU * i) / 12; bp.decor.push({ kind: 'rail', member: fl[2], x: Math.cos(a) * 4.2, y: H + 7.2, z: Math.sin(a) * 4.2, ry: Math.PI / 2 - a, sx: 2.2 }); if (i % 3 === 0) bp.decor.push({ kind: 'dish', member: fl[2], x: Math.cos(a) * 3, y: H + 7.2, z: Math.sin(a) * 3, ry: -a, sx: 1.6, sy: 1.6, sz: 1.6 }); }
  S.forEach((ring, k) => { if (k > 1) bp.decor.push({ kind: 'ladder', member: ring[7], x: polar(R((k + 0.5) * 2) + 0.2, (TAU * 7.5) / N, 0).x, y: k * 2, z: polar(R((k + 0.5) * 2) + 0.2, (TAU * 7.5) / N, 0).z, ry: Math.PI / 2 - (TAU * 7.5) / N, sy: 2 }); });
  grow(bp, 2.2);
  lean(bp, 0.03);
  block(bp, { x: -26, z: 5, w: 12, d: 16, floors: 4, h: 3.2, mat: 'panel', tint: 0xcfd3d0, group: 'studio' });
  block(bp, { x: -6, z: -28, w: 18, d: 8, floors: 4, h: 3, mat: 'brick', tint: 0xc08e6c, group: 'homes' });
  const key = S[0].filter((_, i) => Math.cos((TAU * (i + 0.5)) / N) > -0.15);
  return { bp, key, minor: glass.slice(0, 4), targets: { 'shaft-foot': 0.18, 'shaft-seam': 0.06, 'shaft-hoop': 0.06, podfoot: 0.25, pod: 0.3, glass: 0.2, mast: 0.25 } };
}

/** 斜拉桥：一座门形索塔，两侧各四对拉索吊着桥面 */
export function cableBridge(): Built {
  const bp = new Blueprint(), Yd = 7.2, HT = 27, Z = 5, key: number[] = [], legs: number[][] = [];
  for (const z of [-Z, Z]) { const col: number[] = []; const ys = [0, 6, 13, 20, HT]; for (let k = 0; k < 4; k++) { const zz = (y: number): number => z * (1 - Math.max(0, y - 9) * 0.018), a = v3(0, ys[k], zz(ys[k])), b = v3(0, ys[k + 1], zz(ys[k + 1])), id = bp.rod('column', 'concrete', a, b, 1.5, 1.25, { tint: 0xc8c3b8 }); if (k) bp.connect(col[k - 1], id, a, v3(0, 1, 0), 1.5, 1.25, { t1: v3(1, 0, 0), cls: 'main:pylon' }); else bp.connect(id, -1, a, v3(0, -1, 0), 1.5, 1.25, { t1: v3(1, 0, 0), cls: 'main:pylon' }); col.push(id); } legs.push(col); key.push(col[0]); }
  const beam = (y: number, k: number, h: number): number => { const w = Z * (1 - Math.max(0, y - 9) * 0.018) - 0.6, id = bp.box('beam', 'concrete', 0, y, 0, 1.2, h, w * 2, { tint: 0xc0bbb0 }); legs.forEach((l, s) => bp.connect(l[k], id, v3(0, y, s ? w : -w), v3(0, 0, s ? -1 : 1), 1.2, h, { t1: v3(1, 0, 0), cls: 'main:portal' })); return id; };
  const low = beam(5.4, 0, 1.3); beam(21.5, 3, 1.3);
  // 桥面分段
  const n = 12, L = 4.1, deck: number[] = [], x0 = -n * L * 0.5;
  for (let k = 0; k < n; k++) {
    const x = x0 + (k + 0.5) * L, d = bp.box('beam', 'concrete', x, Yd, 0, L - 0.02, 0.62, 7.6, { tint: 0x9c988e }), top = bp.box('slab', 'concrete', x, Yd + 0.37, 0, L - 0.02, 0.12, 6.6, { tint: 0x4d4f52 });
    bp.connect(d, top, v3(x, Yd + 0.31, 0), v3(0, 1, 0), L, 6.4, { t1: v3(1, 0, 0), cls: 'main:pave' });
    if (k) bp.connect(deck[k - 1], d, v3(x - L / 2, Yd, 0), v3(1, 0, 0), 0.62, 7.6, { t1: v3(0, 1, 0), cls: 'main:deck' });
    deck.push(d);
    for (const s of [-1, 1]) for (const q of [-1, 1]) bp.decor.push({ kind: 'rail', member: d, x: x + q * L * 0.25, y: Yd + 0.31, z: s * 3.6, sx: L / 2, tint: 0xd5d8da });
  }
  for (const k of [n / 2 - 1, n / 2]) bp.connect(low, deck[k], v3(k < n / 2 ? -0.45 : 0.45, 6.05 + 0.42, 0), v3(0, 1, 0), 0.6, 6, { t1: v3(1, 0, 0), k: 0.6, cls: 'main:bearing' });
  // 拉索：塔顶到桥面边缘
  const cables: number[] = [];
  for (const sx of [-1, 1]) for (let c = 0; c < 4; c++) for (const [s, l] of legs.entries()) {
    const k = sx < 0 ? n / 2 - 2 - c : n / 2 + 1 + c, x = x0 + (k + 0.5) * L, z = s ? 3.7 : -3.7, y = 22.6 + c * 1.15, zt = (s ? 1 : -1) * Z * (1 - (y - 9) * 0.018);
    const p = v3(x, Yd + 0.3, z), q = v3(sx * 0.7, y, zt), id = bp.rod('brace', 'steel', p, q, 0.17, 0.17, { tint: 0xd8dada });
    gusset(bp, id, deck[k], p, 0.3, 'main:cable'); gusset(bp, id, l[3], q, 0.3, 'main:cable'); cables.push(id);
  }
  // 两端桥台与边墩
  for (const s of [-1, 1]) for (const z of [-2.4, 2.4]) { const x = s * (n * L * 0.5 - 1), id = bp.box('column', 'concrete', x, (Yd - 0.31) / 2, z, 1.1, Yd - 0.31, 1.3, { tint: 0xb2ada2 }); bp.connect(id, -1, v3(x, 0, z), v3(0, -1, 0), 1.1, 1.3, { t1: v3(1, 0, 0), cls: 'main:abut' }); bp.connect(id, deck[s < 0 ? 0 : n - 1], v3(x, Yd - 0.31, z), v3(0, 1, 0), 1, 1.2, { t1: v3(1, 0, 0), cls: 'main:abut' }); key.push(id); }
  grow(bp, 2);
  block(bp, { x: 36, z: -26, w: 13, d: 7, floors: 2, h: 3.2, mat: 'brick', tint: 0xb78563, group: 'ferry' });
  return { bp, key, minor: [cables[0]], targets: { pylon: 0.3, portal: 0.35, deck: 0.38, pave: 0.15, bearing: 0.3, cable: 0.36, abut: 0.25 } };
}

/** 老水坝：十片支墩撑着挡水面板，坝顶一条路，中间一座闸房 */
export function dam(): Built {
  const bp = new Blueprint(), n = 10, D = 4.5, x0 = (-(n - 1) * D) / 2, H = 13, T = 4, W = [8.4, 6.6, 4.8, 3.2], key: number[] = [], butt: number[][] = [];
  for (let i = 0; i < n; i++) {
    const x = x0 + i * D, col: number[] = [];
    for (let k = 0; k < T; k++) { const h = H / T, d = W[k], id = bp.box('wall', 'concrete', x, h * (k + 0.5), -2 + d / 2, 0.95, h, d, { tint: 0xa8a498 }); if (k) bp.connect(col[k - 1], id, v3(x, h * k, -2 + d / 2), v3(0, 1, 0), 0.95, d, { t1: v3(1, 0, 0), cls: 'main:buttress' }); else bp.connect(id, -1, v3(x, 0, -2 + d / 2), v3(0, -1, 0), 0.95, d, { t1: v3(1, 0, 0), cls: 'main:buttress' }); col.push(id); }
    butt.push(col); if (i > 0 && i < n - 1) key.push(col[0]);
  }
  const face: number[] = [];
  for (let i = 0; i + 1 < n; i++) for (let k = 0; k < T; k++) { const x = x0 + (i + 0.5) * D, h = H / T, id = bp.box('slab', 'concrete', x, h * (k + 0.5), -2.32, D - 0.03, h - 0.02, 0.6, { tint: k === 0 ? 0x7f7f74 : 0x9b988c }); for (const b of [i, i + 1]) bp.connect(butt[b][k], id, v3(x0 + b * D + (b === i ? 0.24 : -0.24), h * (k + 0.5), -2.02), v3(0, 0, -1), 0.46, h, { t1: v3(1, 0, 0), cls: 'main:face' }); if (!k) bp.connect(id, -1, v3(x, 0, -2.32), v3(0, -1, 0), D - 0.4, 0.6, { t1: v3(1, 0, 0), k: 0.3, cls: 'main:sole' }); face.push(id); }
  const crest: number[] = [];
  for (let i = 0; i + 1 < n; i++) { const x = x0 + (i + 0.5) * D, id = bp.box('slab', 'concrete', x, H + 0.25, -0.4, D - 0.03, 0.5, 4.4, { tint: 0xb1ada2 }); for (const b of [i, i + 1]) bp.connect(butt[b][T - 1], id, v3(x0 + b * D + (b === i ? 0.24 : -0.24), H, -0.4), v3(0, 1, 0), 0.46, 3, { t1: v3(1, 0, 0), cls: 'main:crest' }); crest.push(id); for (const s of [-2.5, 1.7]) for (const q of [-1, 0, 1]) bp.decor.push({ kind: 'rail', member: id, x: x + (q * D) / 3, y: H + 0.5, z: s, sx: D / 3 }); }
  // 闸房
  const w: number[] = [], hy = H + 0.5;
  for (const [x, z, sx, sz] of [[0, -2.3, 4.2, 0.3], [0, 1.3, 4.2, 0.3], [-1.95, -0.5, 0.3, 3.3], [1.95, -0.5, 0.3, 3.3]]) { const id = bp.box('wall', 'brick', x, hy + 1.6, z, sx, 3.2, sz, { skin: 'window', tint: 0xb07a58 }); bp.connect(crest[4], id, v3(x, hy, z), v3(0, 1, 0), sx, sz, { t1: v3(1, 0, 0), cls: 'main:house' }); w.push(id); }
  const roof = bp.box('slab', 'concrete', 0, hy + 3.3, -0.5, 4.8, 0.2, 4.4); for (const id of w) { const m = bp.members[id]; bp.connect(id, roof, v3(m.pos.x, hy + 3.2, m.pos.z), v3(0, 1, 0), m.half.x * 2, m.half.z * 2, { t1: v3(1, 0, 0), cls: 'main:house' }); }
  grow(bp, 1.9);
  block(bp, { x: -17, z: 33, w: 15, d: 8, floors: 2, h: 3.4, mat: 'brick', tint: 0xb9866a, group: 'hydro' });
  block(bp, { x: 23, z: 33, w: 8, d: 8, floors: 1, h: 3.4, mat: 'panel', tint: 0xcfd5d2, group: 'gauge' });
  return { bp, key, minor: [face[2]], targets: { buttress: 0.2, face: 0.22, sole: 0.3, crest: 0.25, house: 0.2 } };
}
