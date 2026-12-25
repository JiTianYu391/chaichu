import { Rng, v3 } from '../core/math';
import { Blueprint, buildFrame } from '../sim/blueprint';
import type { Built } from './buildings';
import { block, grow, gusset } from './parts';

/** 火灾后的厂房：八榀门式刚架，烧软的那几榀已经扛不了多少 */
export function burntWorks(): Built {
  const bp = new Blueprint(), S = 0x4c4038, xs = [-17.5, -12.5, -7.5, -2.5, 2.5, 7.5, 12.5, 17.5], Z = 6.5, H = 5.6, ridge = 7.6, key: number[] = [], wear: Record<number, number> = {};
  const frames = xs.map((x, i) => {
    const hot = i === 3 || i === 4, c: number[] = [];
    for (const z of [-Z, Z]) { const id = bp.rod('column', 'steel', v3(x, 0, z), v3(x, H, z), 0.46, 0.34, { tint: S }); bp.connect(id, -1, v3(x, 0, z), v3(0, -1, 0), 0.46, 0.34, { cls: 'main:foot' }); c.push(id); if (hot) wear[id] = 0.32; if (i > 1 && i < 6) key.push(id); }
    const r: number[] = [];
    for (const [k, z] of [-Z, Z].entries()) { const p = v3(x, H - 0.1, z), q = v3(x, ridge, 0), id = bp.rod('beam', 'steel', p, q, 0.42, 0.26, { tint: S }); bp.connect(c[k], id, p, v3(0, 0, k ? -1 : 1), 0.42, 0.3, { cls: 'main:knee' }); r.push(id); if (hot) wear[id] = 0.25; }
    bp.connect(r[0], r[1], v3(x, ridge, 0), v3(0, 0, 1), 0.42, 0.26, { cls: 'main:ridge' });
    return { c, r };
  });
  // 檩条、墙梁、屋面与墙板；火点上方已经烧穿
  const panels: number[] = [];
  for (let i = 0; i + 1 < xs.length; i++) for (const s of [-1, 1]) {
    const x = (xs[i] + xs[i + 1]) / 2, a = Math.atan2(ridge - H, Z), hole = i === 3 || (i === 2 && s > 0);
    for (const t of [0.22, 0.72]) { const z = s * Z * (1 - t), y = H + (ridge - H) * t + 0.3, id = bp.box('beam', 'steel', x, y, z, xs[1] - xs[0] - 0.02, 0.18, 0.12, { tint: S }); for (const k of [i, i + 1]) bp.connect(frames[k].r[s < 0 ? 0 : 1], id, v3(xs[k] + (k === i ? 0.1 : -0.1), y - 0.1, z), v3(0, 1, 0), 0.16, 0.14, { cls: 'main:purlin' });
      if (hole && t > 0.5) continue;
      if (t < 0.5) { const p = bp.box('roof', 'steel', x, H + (ridge - H) * 0.45 + 0.44, s * Z * 0.55, xs[1] - xs[0] - 0.05, 0.08, Z * (hole ? 0.5 : 0.98), { q: { x: Math.sin((s * a) / 2), y: 0, z: 0, w: Math.cos(a / 2) }, skin: 'char', tint: 0x6d5c50 }); bp.connect(id, p, v3(x, y + 0.09, z), v3(0, 1, 0), 4, 0.12, { t1: v3(1, 0, 0), cls: 'main:cover' }); panels.push(p); } else bp.connect(id, panels[panels.length - 1], v3(x, y + 0.09, z), v3(0, 1, 0), 4, 0.12, { t1: v3(1, 0, 0), cls: 'main:cover' }); }
    if (i === 3 && s > 0) continue; // 大门塌了
    const w = bp.box('infill', 'brick', x, 1.7, s * Z, xs[1] - xs[0] - 0.5, 3.4, 0.24, { skin: 'burnt', tint: 0xa06a50 }); bp.connect(w, -1, v3(x, 0, s * Z), v3(0, -1, 0), 4.4, 0.24, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:infill-ground' }); panels.push(w);
    // 砖墙以上到檐口是压型钢板，靠近火场的烧锈、掉了几块
    if (i === 3 || (i * 2 + (s > 0 ? 1 : 0)) % 9 === 4) continue;
    const c = bp.box('infill', 'steel', x, 4.5, s * (Z + 0.1), xs[1] - xs[0] - 0.04, 2.1, 0.06, { skin: i === 2 || i === 4 ? 'char' : 'sheet', tint: 0x8d9a98, fill: 0.12 });
    for (const [k, u] of [[i, -1], [i + 1, 1]]) bp.connect(frames[k].c[s < 0 ? 0 : 1], c, v3(xs[k] - u * 0.12, 4.5, s * (Z + 0.08)), v3(0, 0, s), 0.2, 1.8, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:clad' });
  }
  // 山墙与吊车梁
  for (const [i, x] of [[0, xs[0]], [7, xs[7]]]) for (const z of [-3.2, 3.2]) { const w = bp.box('infill', 'brick', x, 2.4, z, 0.24, 4.8, 5.6, { skin: 'burnt', tint: 0x9c6b53 }); bp.connect(w, -1, v3(x, 0, z), v3(0, -1, 0), 0.24, 5.2, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:infill-ground' }); void i; }
  for (const s of [-1, 1]) for (let i = 0; i + 1 < xs.length; i++) { const x = (xs[i] + xs[i + 1]) / 2, z = s * (Z - 0.55), id = bp.box('beam', 'steel', x, 4.1, z, xs[1] - xs[0] - 0.02, 0.5, 0.3, { tint: S }); for (const k of [i, i + 1]) bp.connect(frames[k].c[s < 0 ? 0 : 1], id, v3(xs[k] + (k === i ? 0.1 : -0.1), 4.1, s * (Z - 0.3)), v3(0, 0, -s), 0.2, 0.4, { cls: 'main:crane' }); }
  grow(bp, 1.8);
  block(bp, { x: 0, z: -25, w: 26, d: 9, floors: 2, h: 3.6, mat: 'brick', tint: 0xb8805f, group: 'ware' });
  return { bp, key, minor: [panels[0]], wear, targets: { foot: 0.38, knee: 0.4, ridge: 0.35, purlin: 0.35, cover: 0.3, crane: 0.3, clad: 0.3 } };
}

/** 震后危楼：八层住宅，底层已经错动，断了几根柱，整栋向东歪 */
export function quakeBlock(): Built {
  const bp = new Blueprint(), wear: Record<number, number> = {}, h = 3.1, floors = 8;
  const xs = [-13.5, -8.1, -2.7, 2.7, 8.1, 13.5], zs = [-6, 0, 6];
  const f = buildFrame(bp, {
    x: 0, z: 0, xs, zs, floors, h, col: 0.64, beamW: 0.32, beamH: 0.52, slabT: 0.18, colMat: 'concrete', beamMat: 'concrete', tint: 0xb1aba0,
    facade: (fl, side, bay) => ((fl * 11 + bay * 5 + side.charCodeAt(0)) % 13 === 3 || (fl === 0 && side === 'z+') ? null : { mat: 'brick', skin: (fl * 3 + bay) % 7 === 2 ? undefined : 'window', tint: [0xc9a98a, 0xc4a184, 0xd0b598][(fl + bay) % 3] }),
  });
  // 每层向东错一点，越往上越多
  const lean = (y: number): number => 0.035 * Math.max(0, y - 1.5);
  for (const m of bp.members) m.pos = v3(m.pos.x + lean(m.pos.y), m.pos.y, m.pos.z);
  for (const j of bp.joints) j.p = v3(j.p.x + lean(j.p.y), j.p.y, j.p.z);
  // 底层受损的柱子
  for (const [i, k, w] of [[5, 2, 0.45], [4, 2, 0.35], [3, 1, 0.3], [5, 1, 0.3], [2, 2, 0.2], [4, 0, 0.2]]) wear[f.cols[0][i][k]] = w;
  const r = new Rng(9);
  for (let i = 0; i < 16; i++) wear[f.infill[Math.floor(r.range(0, f.infill.length))]] = r.range(0.2, 0.6);
  // 临时支撑：救援队打的木撑，顶在东墙二层楼板的位置
  for (const k of [0, 2]) { const m = bp.members[f.cols[1][5][k]].pos, q = v3(m.x + 0.32, 5.6, m.z), p = v3(q.x + 4.6, 0, m.z), id = bp.rod('brace', 'wood', p, q, 0.36, 0.36); bp.connect(id, -1, p, v3(0, -1, 0), 0.36, 0.36, { cls: 'main:prop' }); gusset(bp, id, f.cols[1][5][k], q, 0.3, 'main:prop'); }
  const B = bp.members;
  for (const s of f.slabs) { const m = B[s]; if (m.pos.z > 0 && m.pos.y > 4 && m.pos.y < 24 && Math.abs(m.pos.x) > 3) bp.decor.push({ kind: 'balcony', member: s, x: m.pos.x, y: m.pos.y, z: m.pos.z + m.half.z }); }
  block(bp, { x: -27, z: 0, w: 9, d: 14, floors: 3, h: 3.1, mat: 'brick', tint: 0xc08a66, group: 'clinic' });
  block(bp, { x: -3, z: -22, w: 20, d: 7, floors: 1, h: 3.4, mat: 'panel', tint: 0xd9ddd6, group: 'shelter' });
  return { bp, key: [1, 2, 3, 4].flatMap((i) => [f.cols[0][i][1], f.cols[0][i][2]]), minor: f.infill.slice(6, 10), wear, targets: { 'column-ground': 0.34, 'column-column': 0.32, 'beam-column': 0.42, prop: 0.3 }, fixed: { 'beam-slab': 0.12 } };
}
