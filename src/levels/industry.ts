import { Rng, type V3, v3 } from '../core/math';
import { Blueprint } from '../sim/blueprint';
import type { Built } from './buildings';
import { block, fray, frayHoles, grow, gusset, lean, polar, shell, well, yaw } from './parts';
import { lattice } from './skyline';

const TAU = Math.PI * 2;
const steps = (a: number, b: number, n: number): number[] => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

/** 圆顶盖：一块圆盘压在壳体顶圈上 */
function lid(bp: Blueprint, ring: number[], x: number, z: number, r: number, y: number, t: number, mat: 'steel' | 'concrete', tint: number, name: string): number {
  const id = bp.box('roof', mat, x, y + t / 2, z, r * 2, t, r * 2, { skin: 'disc', tint });
  const N = ring.length;
  ring.forEach((w, i) => { if (w < 0) return; const a = (TAU * (i + 0.5)) / N, m = bp.members[w]; bp.connect(w, id, v3(x + Math.cos(a) * (r - 0.15), y, z + Math.sin(a) * (r - 0.15)), v3(0, 1, 0), 0.2, m.half.z * 1.6, { t1: v3(Math.cos(a), 0, Math.sin(a)), cls: `${bp.group}:${name}-lid` }); });
  return id;
}


/** 储油罐区：三座拱顶罐，中间一座架空管廊 */
export function tankFarm(): Built {
  const bp = new Blueprint(), key: number[] = [];
  const T: [number, number, number, number, number][] = [[-7.2, -3.4, 4.1, 8, 0xd6d8d2], [2.6, -5.2, 3.5, 6.8, 0xc9ccc4], [8.6, 3.2, 3.1, 9.6, 0xd8d3c2]];
  T.forEach(([x, z, r, h, tint], n) => {
    const S = shell(bp, { x, z, N: 18, ys: steps(0, h, 5), R: () => r, t: 0.09, mat: 'steel', kind: 'tank', tint: (k, i) => (k === 3 && n === 0 ? 0xa8452f : (i + k) % 7 === 3 ? tint - 0x101010 : tint), name: `tank${n}`, skin: 'paint' });
    lid(bp, S[4], x, z, r + 0.1, h, 0.2, 'steel', tint, `tank${n}`);
    for (let i = 0; i < 18; i++) if (Math.cos((TAU * (i + 0.5)) / 18) > 0.1) key.push(S[0][i]);
    // 旋梯、顶圈栏杆
    for (let i = 0; i < 18; i++) { const a = (TAU * i) / 18; bp.decor.push({ kind: 'rail', member: S[4][i], x: x + Math.cos(a) * (r + 0.05), y: h + 0.2, z: z + Math.sin(a) * (r + 0.05), ry: Math.PI / 2 - a, sx: (TAU * r) / 18 }); }
    S.forEach((ring, k) => bp.decor.push({ kind: 'ladder', member: ring[3], x: x + Math.cos((TAU * 3.5) / 18) * (r + 0.08), y: (h * k) / 5, z: z + Math.sin((TAU * 3.5) / 18) * (r + 0.08), ry: Math.PI / 2 - (TAU * 3.5) / 18, sy: h / 5 }));
  });
  // 管廊
  const posts: number[] = [];
  for (let i = 0; i < 5; i++) {
    const x = -11 + i * 5.2, a = v3(x, 0, 8.4), id = bp.rod('column', 'steel', a, v3(x, 4, 8.4), 0.3, 0.3, { tint: 0x7a8288 });
    bp.connect(id, -1, a, v3(0, -1, 0), 0.3, 0.3); posts.push(id);
    const cap = bp.box('beam', 'steel', x, 4.12, 8.4, 0.24, 0.24, 2, { tint: 0x7a8288 });
    bp.connect(id, cap, v3(x, 4, 8.4), v3(0, 1, 0), 0.24, 0.3);
    posts.push(cap);
  }
  const pipes: number[] = [];
  for (let i = 0; i < 4; i++) for (const [dz, r, c] of [[-0.62, 0.42, 0xb8bcb8], [0, 0.3, 0xa8562f], [0.55, 0.36, 0x5f7f8f]]) {
    const x0 = -11 + i * 5.2, id = bp.rod('beam', 'steel', v3(x0 + 0.02, 4.24 + r / 2, 8.4 + dz), v3(x0 + 5.18, 4.24 + r / 2, 8.4 + dz), r, r, { skin: 'pipe', tint: c });
    for (const [x, p] of [[x0 + 0.1, posts[i * 2 + 1]], [x0 + 5.1, posts[i * 2 + 3]]]) bp.connect(p, id, v3(x, 4.24, 8.4 + dz), v3(0, 1, 0), 0.2, 0.2, { cls: 'main:pipe' });
    pipes.push(id);
  }
  grow(bp, 2);
  block(bp, { x: -33, z: 14, w: 9, d: 11, floors: 2, h: 3.2, mat: 'brick', tint: 0xc9a184, group: 'ctrl' });
  const targets: Record<string, number> = { 'column-ground': 0.3, 'beam-column': 0.3, pipe: 0.3 };
  for (let n = 0; n < 3; n++) Object.assign(targets, { [`tank${n}-foot`]: 0.3, [`tank${n}-seam`]: 0.5, [`tank${n}-lid`]: 0.35 });
  // 环缝撑着罐壁，竖缝只是搭焊：罐底一失圆，壁板就一片片剥下来
  const fixed = Object.fromEntries([0, 1, 2].map((n) => [`tank${n}-hoop`, 0.003]));
  return { bp, key, minor: pipes.slice(0, 3), targets, fixed };
}

/** 码头龙门吊：门架、前后大梁、塔架与拉杆 */
export function portCrane(): Built {
  const bp = new Blueprint(), C = 0xb84a2a, W = 0xd9d6cc;
  const H = 15, X = 5, Z = 5.5, key: number[] = [], legs: number[][] = [];
  for (const x of [-X, X]) for (const z of [-Z, Z]) {
    const col: number[] = [];
    // 行走台车
    const bogie = bp.box('leg', 'steel', x, 0.45, z, 0.9, 0.9, 2.6, { tint: 0x3b3e41 });
    bp.connect(bogie, -1, v3(x, 0, z), v3(0, -1, 0), 0.8, 2.2, { t1: v3(1, 0, 0) });
    let prev = bogie, y = 0.9;
    for (let k = 0; k < 3; k++) { const y1 = y + (H - 0.9) / 3, id = bp.box('leg', 'steel', x, (y + y1) / 2, z, 0.85, y1 - y, 0.85, { tint: k === 0 ? W : C, skin: 'plate' }); bp.connect(prev, id, v3(x, y, z), v3(0, 1, 0), 0.85, 0.85, { t1: v3(1, 0, 0), cls: k === 0 ? 'main:foot' : 'main:leg' }); col.push(id); prev = id; y = y1; }
    legs.push(col); if (x > 0) key.push(col[0]);
  }
  const L = (i: number, k: number): number => legs[i][k];
  // 横梁：海陆侧各两道，纵向连系梁
  const tie = (a: number, b: number, p: V3, q: V3, w: number, cls: string, tint = C): number => {
    const id = bp.rod('beam', 'steel', p, q, w, w, { tint, skin: 'plate' }), d = v3(q.x - p.x, q.y - p.y, q.z - p.z);
    bp.connect(a, id, p, d, w, w, { cls }); bp.connect(id, b, q, d, w, w, { cls }); return id;
  };
  for (const [i, j] of [[0, 1], [2, 3]]) { const x = i ? X : -X; for (const [k, y] of [[0, 4.6], [2, H - 0.5]]) tie(L(i, k), L(j, k), v3(x, y, -Z + 0.42), v3(x, y, Z - 0.42), 0.6, 'main:sill'); }
  for (const [i, j, z] of [[0, 2, -Z], [1, 3, Z]]) { tie(L(i, 0), L(j, 0), v3(-X + 0.42, 4.6, z), v3(X - 0.42, 4.6, z), 0.55, 'main:sill'); const p = v3(-X + 0.4, 5.4, z), q = v3(X - 0.4, H - 1, z), b = bp.rod('brace', 'steel', p, q, 0.34, 0.34, { tint: C }); gusset(bp, b, L(i, 1), p, 0.34, 'main:diag'); gusset(bp, b, L(j, 2), q, 0.34, 'main:diag'); }
  // 大梁：两根箱梁，前伸臂朝 +X 出海
  const xs = [-15, -10, -5, 0, 5, 10.5, 16, 21.5], boom: number[][] = [];
  for (const z of [-1.7, 1.7]) {
    const row: number[] = [];
    for (let k = 0; k + 1 < xs.length; k++) { const id = bp.box('beam', 'steel', (xs[k] + xs[k + 1]) / 2, H + 0.75, z, xs[k + 1] - xs[k], 1.1, 0.55, { tint: k % 2 ? W : C, skin: 'plate' }); if (k) bp.connect(row[k - 1], id, v3(xs[k], H + 0.75, z), v3(1, 0, 0), 1.1, 0.55, { t1: v3(0, 1, 0), cls: 'main:boom' }); row.push(id); }
    boom.push(row);
  }
  for (const x of [-X, X]) { const i = x < 0 ? 0 : 2, cross = bp.box('beam', 'steel', x, H + 0.1, 0, 0.7, 0.24, Z * 2 + 0.85, { tint: C, skin: 'plate' }); for (const [j, z] of [[i, -Z], [i + 1, Z]]) bp.connect(L(j, 2), cross, v3(x, H, z), v3(0, 1, 0), 0.7, 0.8, { cls: 'main:sill' }); for (const [r, z] of [[0, -1.7], [1, 1.7]]) bp.connect(cross, boom[r][x < 0 ? 1 : 3], v3(x - 0.15, H + 0.22, z), v3(0, 1, 0), 0.6, 0.55, { cls: 'main:sill' }); }
  for (const k of [0, 2, 4, 6]) { const x = (xs[k] + xs[k + 1]) / 2, b = bp.box('beam', 'steel', x, H + 0.75, 0, 0.35, 0.5, 2.85, { tint: C }); for (const r of [0, 1]) bp.connect(boom[r][k], b, v3(x, H + 0.75, r ? 1.42 : -1.42), v3(0, 0, r ? -1 : 1), 0.35, 0.5, { cls: 'main:diag' }); }
  // 塔架与前后拉杆
  const top = v3(X, H + 9, 0), mastL: number[] = [];
  for (const r of [0, 1]) { const z = r ? 1.7 : -1.7, id = bp.rod('post', 'steel', v3(X - 0.6, H + 1.3, z), v3(X, H + 9, z * 0.35), 0.5, 0.5, { tint: C, skin: 'plate' }); bp.connect(boom[r][3], id, v3(X - 0.6, H + 1.3, z), v3(0, 1, 0), 0.5, 0.5, { cls: 'main:mast' }); mastL.push(id); }
  const head = bp.box('beam', 'steel', top.x, top.y + 0.2, 0, 0.8, 0.5, 1.8, { tint: W, skin: 'plate' });
  for (const r of [0, 1]) { bp.connect(mastL[r], head, v3(X, H + 9, (r ? 1.7 : -1.7) * 0.35), v3(0, 1, 0), 0.4, 0.4, { cls: 'main:mast' }); for (const [k, x] of [[5, 13.5], [6, 20], [0, -13.5]]) { const p = v3(x, H + 1.3, r ? 1.7 : -1.7), q = v3(top.x, top.y, r ? 0.6 : -0.6), t = bp.rod('brace', 'steel', p, q, 0.16, 0.16, { tint: 0x5a5e62 }); gusset(bp, t, boom[r][k], p, 0.16, 'main:stay'); gusset(bp, t, head, q, 0.16, 'main:stay'); } }
  // 机房与司机室
  const house = bp.box('tank', 'panel', -7.5, H + 2.3, 0, 4.6, 1.9, 3.6, { skin: 'sheet', tint: 0xb9c0c2 });
  for (const r of [0, 1]) for (const k of [1]) bp.connect(boom[r][k], house, v3(-7.5, H + 1.3, r ? 1.7 : -1.7), v3(0, 1, 0), 3, 0.5, { cls: 'main:house' });
  const cab = bp.box('infill', 'glass', 8, H - 0.9, 0, 1.6, 1.7, 1.8, { skin: 'curtain' }), hang = bp.box('beam', 'steel', 8, H + 0.1, 0, 0.5, 0.2, 3.6, { tint: 0x3b3e41 });
  for (const r of [0, 1]) bp.connect(boom[r][4], hang, v3(8, H + 0.2, r ? 1.7 : -1.7), v3(0, -1, 0), 0.5, 0.4, { cls: 'main:house' });
  bp.connect(hang, cab, v3(8, H - 0.02, 0), v3(0, -1, 0), 0.5, 0.8, { cls: 'main:house' });
  for (let k = 0; k < 7; k++) for (const r of [0, 1]) bp.decor.push({ kind: 'rail', member: boom[r][k], x: (xs[k] + xs[k + 1]) / 2, y: H + 1.3, z: r ? 1.95 : -1.95, sx: xs[k + 1] - xs[k] });
  for (let k = 0; k < 3; k++) bp.decor.push({ kind: 'ladder', member: legs[1][k], x: -X, y: 0.9 + (k * (H - 0.9)) / 3, z: Z + 0.43, sy: (H - 0.9) / 3 });
  grow(bp, 1.8);
  // 陆侧调度楼、场内堆箱
  block(bp, { x: -27, z: -19, w: 9, d: 7, floors: 3, h: 3, mat: 'panel', tint: 0xd9dcd6, group: 'dispatch' });
  const g = bp.group; bp.group = 'cargo';
  for (const [x, z, n] of [[-8, -21, 3], [-1, -21, 2], [6, -21, 1]]) for (let k = 0; k < n; k++) { const id = bp.box('wall', 'steel', x, 1.25 + k * 2.5, z, 6, 2.5, 2.4, { skin: 'sheet', tint: [0x2f6d9c, 0x4c7a56, 0xa3472c][(k + x) % 3 < 0 ? 0 : Math.abs(Math.round(k + x)) % 3] }); if (!k) bp.connect(id, -1, v3(x, 0, z), v3(0, -1, 0), 5, 2, { t1: v3(1, 0, 0) }); else bp.connect(id - 1, id, v3(x, k * 2.5, z), v3(0, 1, 0), 5, 2, { t1: v3(1, 0, 0) }); }
  bp.group = g;
  return { bp, key, minor: [cab], targets: { foot: 0.36, leg: 0.36, sill: 0.4, diag: 0.35, boom: 0.42, mast: 0.35, stay: 0.35, house: 0.25, 'ground-leg': 0.2 } };
}

/** 高炉：八柱托着炉体，外围框架平台，两座热风炉，一条上料斜桥 */
export function blastFurnace(): Built {
  const bp = new Blueprint(), RUST = 0x7a4a38, GR = 0x6b7076, key: number[] = [];
  // 炉柱与托圈
  const N = 8, r0 = 3.1, cols: number[] = [];
  const hearth = bp.box('slab', 'concrete', 0, 5.3, 0, 7.4, 0.6, 7.4, { skin: 'disc', tint: 0x8d8579 });
  for (let i = 0; i < N; i++) { const p = polar(r0, (TAU * (i + 0.5)) / N, 0), id = bp.box('column', 'concrete', p.x, 2.5, p.z, 0.62, 5, 0.62, { q: yaw((-TAU * (i + 0.5)) / N), tint: 0x9b958a }); bp.connect(id, -1, p, v3(0, -1, 0), 0.62, 0.62); bp.connect(id, hearth, v3(p.x, 5, p.z), v3(0, 1, 0), 0.62, 0.62); cols.push(id); }
  key.push(...cols.filter((_, i) => Math.cos((TAU * (i + 0.5)) / N) > -0.5));
  const prof = (y: number): number => (y < 9 ? 3 + (y - 5.6) * 0.12 : y < 11 ? 3.4 : 3.4 - (y - 11) * 0.2);
  const S = shell(bp, { N: 12, ys: [5.6, 7.3, 9, 10.75, 12.5, 14.25, 16], R: prof, t: 0.34, mat: 'steel', kind: 'tank', tint: (k) => (k === 1 ? 0x5a3b30 : RUST), ground: false, name: 'shaft' });
  S[0].forEach((id, i) => { const p = polar(prof(5.6), (TAU * (i + 0.5)) / 12, 5.6); bp.connect(hearth, id, p, v3(0, 1, 0), 0.34, 1.4, { t1: polar(1, (TAU * (i + 0.5)) / 12, 0), cls: 'main:shaft-seam' }); });
  const cap = lid(bp, S[5], 0, 0, prof(16) + 0.15, 16, 0.3, 'steel', RUST, 'shaft');
  // 环形风管、上升管
  const up: number[] = [];
  for (let i = 0; i < 4; i++) { const a = (TAU * (i + 0.5)) / 4, p = polar(1.5, a, 16.3), q = polar(1.0, a, 20.4), id = bp.rod('post', 'steel', p, q, 0.55, 0.55, { skin: 'pipe', tint: RUST }); bp.connect(cap, id, p, v3(0, 1, 0), 0.5, 0.5, { cls: 'main:uptake' }); up.push(id); }
  const hood = bp.box('tank', 'steel', 0, 20.9, 0, 3.1, 1, 3.1, { skin: 'disc', tint: 0x6a4234 });
  up.forEach((id, i) => bp.connect(id, hood, polar(1.0, (TAU * (i + 0.5)) / 4, 20.4), v3(0, 1, 0), 0.5, 0.5, { cls: 'main:uptake' }));
  // 外围钢框架
  const F = 5.2, lv = [0, 5.4, 9.4, 13.4, 17], fr: number[][] = [];
  for (const [x, z] of [[-F, -F], [F, -F], [F, F], [-F, F]]) { const c: number[] = []; for (let k = 0; k < 4; k++) { const id = bp.rod('column', 'steel', v3(x, lv[k], z), v3(x, lv[k + 1], z), 0.46, 0.46, { tint: GR }); if (k) bp.connect(c[k - 1], id, v3(x, lv[k], z), v3(0, 1, 0), 0.46, 0.46, { cls: 'main:frame' }); else bp.connect(id, -1, v3(x, 0, z), v3(0, -1, 0), 0.46, 0.46, { cls: 'main:frame' }); c.push(id); } fr.push(c); }
  key.push(fr[1][0], fr[2][0]);
  for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4, A = bp.members[fr[i][k]].pos, B = bp.members[fr[j][k]].pos, y = lv[k + 1] - 0.25, d = v3(Math.sign(B.x - A.x), 0, Math.sign(B.z - A.z));
    const p = v3(A.x + d.x * 0.23, y, A.z + d.z * 0.23), q = v3(B.x - d.x * 0.23, y, B.z - d.z * 0.23), b = bp.rod('beam', 'steel', p, q, 0.36, 0.28, { tint: GR });
    bp.connect(fr[i][k], b, p, d, 0.36, 0.28, { cls: 'main:frame' }); bp.connect(b, fr[j][k], q, d, 0.36, 0.28, { cls: 'main:frame' });
    const u = v3(A.x + d.x * 0.2, lv[k] + 0.4, A.z + d.z * 0.2), w = v3(B.x - d.x * 0.2, y - 0.4, B.z - d.z * 0.2), s = bp.rod('brace', 'steel', u, w, 0.17, 0.17, { tint: GR }); gusset(bp, s, fr[i][k], u, 0.17, 'main:web'); gusset(bp, s, fr[j][k], w, 0.17, 'main:web');
    // 走道平台
    if (k > 0) { const o = v3(-d.z, 0, d.x), px = (A.x + B.x) / 2 - o.x * -0.55, pz = (A.z + B.z) / 2 - o.z * -0.55, along = Math.abs(d.x) > 0.5, pl = bp.box('slab', 'steel', px, lv[k + 1] - 0.02, pz, along ? 9.6 : 1.2, 0.08, along ? 1.2 : 9.6, { tint: 0x565b5e }); bp.connect(b, pl, v3((A.x + B.x) / 2, lv[k + 1] - 0.06, (A.z + B.z) / 2), v3(0, 1, 0), along ? 8 : 0.3, along ? 0.3 : 8, { t1: v3(1, 0, 0), cls: 'main:deck' }); for (let t = -2; t <= 2; t++) bp.decor.push({ kind: 'rail', member: pl, x: px + (along ? t * 1.9 : -o.x * 0.55), y: lv[k + 1], z: pz + (along ? -o.z * 0.55 : t * 1.9), ry: along ? 0 : Math.PI / 2, sx: 1.9 }); }
  }
  // 上料斜桥：地面到炉顶
  const sk: number[] = [], A0 = v3(17, 0.6, 0), A1 = v3(5.0, 17.3, 0), M = 4;
  const at = (t: number): V3 => v3(A0.x + (A1.x - A0.x) * t, A0.y + (A1.y - A0.y) * t, 0);
  for (let k = 0; k < M; k++) { const id = lattice(bp, 'beam', at(k / M), at((k + 1) / M), 1.5, 0x7d5a40); if (k) bp.connect(sk[k - 1], id, at(k / M), v3(A1.x - A0.x, A1.y - A0.y, 0), 1.3, 1.3, { cls: 'main:skip' }); sk.push(id); }
  bp.connect(sk[0], -1, v3(A0.x, 0, 0), v3(0, -1, 0), 1.3, 1.3, { cls: 'main:skip' });
  const topBeam = bp.members.findIndex((m) => m.kind === 'beam' && Math.abs(m.pos.x - F) < 0.1 && m.pos.y > 16 && Math.abs(m.pos.z) < 0.1);
  bp.connect(sk[M - 1], topBeam, v3(5.2, 16.95, 0), v3(-1, 0, 0), 1.0, 1.0, { cls: 'main:skip' });
  // 斜桥支架
  { const c = at(0.5), id = bp.rod('column', 'steel', v3(c.x, 0, 0), v3(c.x, c.y - 0.7, 0), 0.5, 0.9, { tint: GR, skin: 'plate' }); bp.connect(id, -1, v3(c.x, 0, 0), v3(0, -1, 0), 0.5, 0.9, { cls: 'main:skip' }); bp.connect(id, sk[1], v3(c.x, c.y - 0.7, 0), v3(0, 1, 0), 0.5, 0.9, { cls: 'main:skip' }); bp.connect(id, sk[2], v3(c.x, c.y - 0.7, 0), v3(0, 1, 0), 0.5, 0.9, { cls: 'main:skip' }); }
  // 热风炉
  for (const [i, z] of [-4.2, 4.2].entries()) { const s = shell(bp, { x: -11.5, z, N: 10, ys: steps(0, 12, 6), R: () => 1.7, t: 0.11, mat: 'steel', kind: 'tank', tint: (k) => (k === 5 ? 0x5f3d31 : 0x86533e), name: 'stove' }); lid(bp, s[5], -11.5, z, 1.75, 12, 0.5, 'steel', 0x5f3d31, 'stove'); if (i) s[0].forEach((id, k) => { if (Math.cos((TAU * (k + 0.5)) / 10) > 0) key.push(id); }); s.forEach((ring, k) => bp.decor.push({ kind: 'ladder', member: ring[5], x: -11.5 - 1.75, y: k * 2, z: z - 0.3, ry: -Math.PI / 2, sy: 2 })); }
  grow(bp, 2);
  block(bp, { x: -6, z: 36, w: 18, d: 8, floors: 3, h: 3.4, mat: 'brick', tint: 0xb98566, group: 'museum' });
  return { bp, key, minor: [bp.members.findIndex((m) => m.kind === 'brace')], targets: { 'column-ground': 0.36, 'column-slab': 0.36, 'shaft-seam': 0.2, 'shaft-hoop': 0.2, 'shaft-lid': 0.25, uptake: 0.25, frame: 0.36, web: 0.3, deck: 0.3, skip: 0.35, 'stove-foot': 0.14, 'stove-seam': 0.14, 'stove-hoop': 0.14, 'stove-lid': 0.15 } };
}

/** 双曲线冷却塔：四十八根斜柱托着薄壳 */
export function coolingTower(): Built {
  const bp = new Blueprint();
  const N = 24, y0 = 4.2, H = 36, yt = 27, rt = 7.6, b = 23;
  const R = (y: number): number => rt * Math.sqrt(1 + ((y - yt) / b) ** 2 * 1.9);
  const S = shell(bp, { N, ys: steps(y0, H, 12), R, t: 0.3, mat: 'concrete', tint: (k, i) => ((i * 7 + k * 3) % 11 === 0 ? 0xb3aea4 : 0xc3beb3), ground: false, name: 'shell' });
  const legs: number[] = [], rb = R(0) + 0.5;
  // 人字柱：每块壳板下面两根，柱脚相邻成对
  for (let i = 0; i < N; i++) for (const s of [-1, 1]) {
    const a = (TAU * (i + 0.5)) / N, da = (TAU / N) * 0.5;
    const p = polar(rb, a + s * da * 0.86, 0), q = polar(R(y0), a + s * da * 0.3, y0), id = bp.rod('leg', 'concrete', p, q, 0.42, 0.42, { tint: 0xaea99e });
    bp.connect(id, -1, p, v3(0, -1, 0), 0.42, 0.42); bp.connect(id, S[0][i], q, v3(0, 1, 0), 0.42, 0.42, { cls: 'main:leg-top' }); legs.push(id);
  }
  // 顶部加劲环、检修梯
  S[11].forEach((id, i) => { const a = (TAU * (i + 0.5)) / N; bp.decor.push({ kind: 'rail', member: id, x: Math.cos(a) * (R(H) + 0.1), y: H, z: Math.sin(a) * (R(H) + 0.1), ry: Math.PI / 2 - a, sx: 2 * R(H) * Math.tan(Math.PI / N) }); });
  grow(bp, 2.2);
  block(bp, { x: -57, z: -5, w: 10, d: 18, floors: 3, h: 3.2, mat: 'brick', tint: 0xb7896d, group: 'pump' });
  block(bp, { x: 56, z: -9, w: 9, d: 13, floors: 2, h: 3.6, mat: 'panel', tint: 0xcfd5d2, group: 'switch' });
  // 朝 +Z 一侧的柱子占整圈六成
  const key = legs.filter((_, i) => Math.sin((TAU * (Math.floor(i / 2) + 0.5)) / N) > -0.35);
  return { bp, key, minor: [legs[30]], targets: { 'ground-leg': 0.36, 'leg-top': 0.36, 'shell-seam': 0.2, 'shell-hoop': 0.2 } };
}

/** 风机塔筒朝东歪的角度（弧度） */
const LEAN = 0.06;
/** 风力发电机：锥形钢塔筒、机舱、三片叶子。机舱烧过、基础下沉，整座塔已经朝东歪了三度多 */
export function windTurbine(): Built {
  const bp = new Blueprint(), W = 0xe6e8e6;
  const H = 33, N = 10, R = (y: number): number => 1.65 - (y / H) * 0.75;
  const S = shell(bp, { N, ys: steps(0, H, 14), R, t: 0.1, mat: 'steel', tint: (k) => (k === 0 ? 0xb8bcba : W), name: 'tower', skin: 'paint' });
  const deck = bp.box('slab', 'steel', 0, H + 0.15, 0, 2.1, 0.3, 2.1, { skin: 'disc', tint: 0xb8bcba });
  S[13].forEach((id, i) => bp.connect(id, deck, polar(R(H), (TAU * (i + 0.5)) / N, H), v3(0, 1, 0), 0.1, 0.5, { t1: polar(1, (TAU * (i + 0.5)) / N, 0), cls: 'main:yaw' }));
  const nac = bp.box('tank', 'steel', -0.5, H + 1.35, 0, 5.6, 2.1, 2.1, { tint: W, skin: 'plate' });
  bp.connect(deck, nac, v3(0, H + 0.3, 0), v3(0, 1, 0), 1.6, 1.6, { cls: 'main:yaw' });
  const hub = bp.box('tank', 'steel', 2.95, H + 1.35, 0, 1.3, 1.3, 1.3, { tint: W, skin: 'plate' });
  bp.connect(nac, hub, v3(2.3, H + 1.35, 0), v3(1, 0, 0), 1, 1, { cls: 'main:hub' });
  for (let b = 0; b < 3; b++) {
    const a = (TAU * b) / 3 + 0.35, d = v3(0, Math.cos(a), Math.sin(a));
    let prev = hub;
    for (let k = 0; k < 3; k++) {
      const s0 = 0.62 + k * 4.3, p = v3(3.1, H + 1.35 + d.y * s0, d.z * s0), q = v3(3.1, H + 1.35 + d.y * (s0 + 4.3), d.z * (s0 + 4.3)), id = bp.rod('beam', 'wood', p, q, 0.24 - k * 0.05, 1.05 - k * 0.26, { tint: k === 2 ? 0xb8432c : W, skin: 'blade' });
      bp.connect(prev, id, p, d, 0.4 - k * 0.08, 0.8 - k * 0.15, { cls: 'main:blade' }); prev = id;
    }
  }
  bp.decor.push({ kind: 'door', member: S[0][2], x: Math.cos((TAU * 2.5) / N) * 1.7, y: 0.1, z: Math.sin((TAU * 2.5) / N) * 1.7, ry: Math.PI / 2 - (TAU * 2.5) / N, sx: 0.85 });
  grow(bp, 1.85);
  lean(bp, LEAN);
  block(bp, { x: -27, z: -11, w: 10, d: 7, floors: 1, h: 3.2, mat: 'brick', tint: 0xc08c68, group: 'farm' });
  block(bp, { x: -22, z: 17, w: 6, d: 5, floors: 1, h: 3.2, mat: 'panel', tint: 0xcfd5d2, group: 'trafo' });
  const key = S[0].filter((_, i) => Math.cos((TAU * (i + 0.5)) / N) > -0.15);
  return { bp, key, minor: [bp.members.length - 1].filter(() => false).concat(S[13][7]), targets: { 'tower-foot': 0.36, 'tower-seam': 0.16, 'tower-hoop': 0.16, yaw: 0.25, hub: 0.25, blade: 0.3 } };
}

/**
 * 粮库：四座滑模筒仓一字排开、几乎相贴，东头是工作塔，顶上一条轻钢输送廊。
 * 底层是一圈支墩，车从墩子之间开进去，在仓底的钢漏斗下面接粮。
 * 粉尘爆炸从工作塔和东头那座仓里炸出来：仓顶掀没了，朝南的筒壁炸开一个大口子，廊子东段只剩骨架，工作塔上面两层的墙也飞了；整排往北歪了两度，背着磨坊的方向。
 */
export function silos(): Built {
  const bp = new Blueprint(), key: number[] = [], H = 15, r = 2.5, tops: number[] = [], wear: Record<number, number> = {}, rng = new Rng(15), rnd = (): number => rng.next();
  const rings: number[][][] = [], HOLE = [[], [], [], [3], [2, 3, 4], [1, 2, 3, 4], [2, 3], [3, 4]]; // 每圈缺哪几块
  let broken: number[][] = [];
  for (let n = 0; n < 4; n++) {
    const x = -8.1 + n * 5.4, last = n === 3, S = shell(bp, { x, N: 12, ys: steps(0, H, 8), R: () => r, t: 0.24, mat: 'concrete', tint: () => (last ? 0xaaa496 : [0xb9b4a6, 0xb4afa2, 0xbbb6a9][n]), name: 'silo',
      skin: last ? 'slipchar' : 'slip', skip: (k, i) => (k ? last && HOLE[k].includes(i) : i % 2 === 1) });
    if (!last) tops.push(lid(bp, S[7], x, 0, r + 0.1, H, 0.3, 'concrete', 0xa39d90, 'silo'));
    S[0].forEach((id, i) => { if (id >= 0 && Math.sin((TAU * (i + 0.5)) / 12) < 0.3) key.push(id); });
    rings.push(S);
    if (last) { for (const id of [...S[2], ...S[3], ...S[4], ...S[5], ...S[6], ...S[7]]) if (id >= 0) wear[id] = 0.12; broken = S; }
    if (n === 1) S.forEach((ring, k) => bp.decor.push({ kind: 'ladder', member: ring[2], x, y: (H * k) / 8, z: r + 0.18, sy: H / 8 }));
  }
  // 输送廊：西边两跨完整，第三跨掀了屋面和南墙，再往东断在半空
  const g: number[] = [];
  for (let k = 0; k < 3; k++) {
    const x = -8.1 + k * 5.4, f = bp.box('slab', 'steel', x, H + 0.4, 0, 5.38, 0.16, 2.2, { tint: 0x6f7577 });
    bp.connect(tops[k], f, v3(x, H + 0.3, 0), v3(0, 1, 0), 3, 2, { t1: v3(1, 0, 0), cls: 'main:gallery' });
    const w = k < 2 ? [-1, 1] : [-1], side = w.map((s) => { const id = bp.box('wall', 'steel', x, H + 1.35, s * 1.04, 5.36, 1.7, 0.08, { skin: k === 2 ? 'char' : 'sheet', tint: 0xa7aba4 }); bp.connect(f, id, v3(x, H + 0.48, s * 1.04), v3(0, 1, 0), 5, 0.1, { t1: v3(1, 0, 0), cls: 'main:gallery' }); g.push(id); return id; });
    if (k < 2) { const t = bp.box('roof', 'steel', x, H + 2.25, 0, 5.38, 0.1, 2.36, { skin: 'sheet', tint: 0x8b918d }); for (const id of side) bp.connect(id, t, v3(x, H + 2.2, bp.members[id].pos.z), v3(0, 1, 0), 5, 0.1, { t1: v3(1, 0, 0), cls: 'main:gallery' }); }
    else for (const u of [-1.9, 0.1, 2.1]) { const id = bp.rod('post', 'steel', v3(x + u, H + 0.48, 0.98), v3(x + u * 1.12, H + 1.7 + 0.15 * u, 0.98 + 0.08 * u), 0.09, 0.09, { tint: 0x6b4a3a }); bp.connect(f, id, v3(x + u, H + 0.48, 0.98), v3(0, 1, 0), 0.1, 0.1, { cls: 'main:gallery' }); } // 掀掉外皮、被气浪推歪的立柱
  }
  // 工作塔：提升机、秤和清理设备都在里头，七层
  const LX = 12.7, HW = 2.0, LV = 3.05, F = 7, T = 0.2, blown = (k: number, i: number): boolean => (k === 5 && i === 1) || (k === 6 && (i === 1 || i === 2));
  const lift = well(bp, LX, 0, HW, LV, F, T, 'lift', (k) => (k % 2 ? 0xaea99c : 0xb3aea1), (k, i) => (k >= 3 ? 'formchar' : k > 0 && i !== 2 && (k + i) % 2 ? 'strip' : 'form'), blown);
  const deck = (k: number, th: number, tint: number): number => {
    const y = k * LV, top = k === F, id = bp.box(top ? 'roof' : 'slab', 'concrete', LX, top ? y + th / 2 : y - th / 2, 0, top ? HW * 2 + 0.2 : HW * 2 - T * 2 - 0.02, th, top ? HW * 2 + 0.2 : HW * 2 - T * 2 - 0.02, { tint });
    lift[k - 1].forEach((w, i) => { if (w < 0) return; const m = bp.members[w], nx = [1, 0, -1, 0][i], nz = [0, 1, 0, -1][i], q = HW - T;
      if (top) bp.connect(w, id, v3(m.pos.x, y, m.pos.z), v3(0, 1, 0), m.half.x * 2, m.half.z * 2, { t1: v3(1, 0, 0), cls: 'main:lift' });
      else bp.connect(w, id, v3(LX + nx * q, y - th / 2, nz * q), v3(-nx, 0, -nz), nx ? th : q * 1.9, nx ? q * 1.9 : th, { t1: v3(0, 1, 0), cls: 'main:liftfloor' }); });
    return id;
  };
  const cap = deck(F, 0.16, 0x9c968a);
  deck(6, 0.14, 0x8f897d); deck(5, 0.14, 0x948e82);
  key.push(lift[0][0], lift[0][2], lift[0][3]);
  grow(bp, 1.9);
  frayHoles(bp, broken, rnd, true);
  lift.forEach((row, k) => row.forEach((id, i) => { if (id < 0) return; const gone = (a: number, b: number): boolean => a < F && b >= 0 && lift[a]?.[(b + 4) % 4] < 0; if (gone(k + 1, i)) fray(bp, id, 1, rnd); }));
  // 设备：仓底出粮门、溜管、除尘器、通风百叶、大门
  const R = r * 1.9, D = bp.decor;
  for (let n = 0; n < 4; n++) D.push({ kind: 'hopper', member: rings[n][1][8], x: (-8.1 + n * 5.4) * 1.9, y: (H * 1.9) / 8 + 0.1, z: 0 });
  const lx = LX * 1.9, lw = HW * 1.9 + 0.01, lh = LV * 1.9;
  D.push({ kind: 'gate', member: lift[0][1], x: lx, y: 0, z: lw, sx: 3.2, sy: 3.7, sz: 1.2 }, { kind: 'cyclone', member: cap, x: lx + 1.6, y: F * lh + 0.3, z: 1.2, ry: 0.5 }, { kind: 'rail', member: cap, x: lx, y: F * lh + 0.3, z: lw - 0.1, sx: HW * 3.8 }, { kind: 'rail', member: cap, x: lx, y: F * lh + 0.3, z: -lw + 0.1, sx: HW * 3.8 }, { kind: 'rail', member: cap, x: lx + lw - 0.1, y: F * lh + 0.3, z: 0, ry: Math.PI / 2, sx: HW * 3.8 });
  // 筒身上刷的库名，第四个字跟筒壁一起炸没了
  for (let n = 0; n < 3; n++) { const a = (TAU * 3.5) / 12, cx = (-8.1 + n * 5.4) * 1.9; D.push({ kind: (['mark0', 'mark1', 'mark2'] as const)[n], member: rings[n][5][3], x: cx + Math.cos(a) * R, y: (5.5 * H * 1.9) / 8, z: Math.sin(a) * R, ry: Math.PI / 2 - a }); }
  for (let k = 0; k < 5; k++) D.push({ kind: 'spout', member: lift[k][1], x: lx + 2.9, y: k * lh, z: lw + 0.28, sy: lh, sx: 1.2, sz: 1.2 }, { kind: 'louver', member: lift[k][0], x: lx + lw, y: (k + 0.62) * lh, z: k % 2 ? -1.8 : 1.6, ry: Math.PI / 2, sx: 1.5, sy: 1.2 });
  for (let n = 0; n < 3; n++) for (let k = 0; k < 6; k++) { const a = -0.9 + (k / 6) * TAU, m = (-8.1 + n * 5.4) * 1.9, q = R + 0.02; D.push({ kind: 'rail', member: tops[n], x: m + Math.cos(a) * q * 0.866, y: H * 1.9 + 0.57, z: Math.sin(a) * q * 0.866, ry: Math.PI / 2 - a, sx: q }); }
  lean(bp, 0.035, -Math.PI / 2);
  block(bp, { x: 6, z: 31, w: 18, d: 8, floors: 2, h: 3.4, mat: 'brick', tint: 0xb67f5e, group: 'mill' });
  return { bp, key, minor: [g[0]], wear, targets: { 'silo-foot': 0.16, 'silo-seam': 0.16, 'silo-hoop': 0.16, 'silo-lid': 0.2, gallery: 0.2, lift: 0.16, liftfoot: 0.16, liftedge: 0.2, liftfloor: 0.2 } };
}
