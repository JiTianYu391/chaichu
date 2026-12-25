import { Rng, type V3, qAxis, v3 } from '../core/math';
import { Blueprint, buildFrame } from '../sim/blueprint';
import type { Built } from './buildings';
import { fray, gusset, polar, shell, well } from './parts';
import { lattice } from './skyline';

const TAU = Math.PI * 2;
/** 各部分的平面位置（米），场景与任务布点共用 */
export const PLANT = { X: 20, N: -27, S: 4, core: { x: 0, z: -12, r: 6.5 }, stack: { x: 30, z: -11 }, hall: { x: 33, z0: 12, z1: 34 } };

/**
 * 白礁电站四号厂房。格局取自真实的石墨水冷机组事故厂房，尺寸约为其三分之二：
 * 南边一条长汽机厂房，中间除氧间，北边是炸开的反应堆厂房（北墙没了、楼板露在外面），
 * 东侧通风楼上立着近百米的红白排气塔，西墙外是抢修时顶上去的黄色钢架。
 * 坑底的内层安全壳单独成组，受保护。
 */
export function reactor(): Built {
  const bp = new Blueprint(), wear: Record<number, number> = {}, key: number[] = [], r = new Rng(4);
  const G = 0xa8a499, h = 6.5, t = 0.9;
  const { X, N, S } = PLANT, dx = (X * 2) / 6;

  // ── 反应堆厂房：分块厚墙，每列残存的层数由南往北、由边往中间递减 ──
  const W = new Map<string, number>(), cuts: [number, number][] = [];
  const wall = (name: string, along: 'x' | 'z', c: number, from: number, step: number, tall: number[], th = t): void => {
    const top = Math.max(...tall);
    for (let k = 0; k < top; k++) tall.forEach((n, i) => {
      if (k >= n) return;
      const a = from + (i + 0.5) * step, y = h * (k + 0.5), ax = along === 'x', x = ax ? a : c, z = ax ? c : a, edge = k >= n - 1;
      const id = bp.box('wall', 'concrete', x, y, z, ax ? step - 0.02 : th, h, ax ? th : step - 0.02, { tint: edge ? 0x9a958a : (i + k) % 2 ? G : 0xb0aca1, skin: 'formchar' });
      W.set(`${name}${i}-${k}`, id);
      const lo = W.get(`${name}${i}-${k - 1}`), side = W.get(`${name}${i - 1}-${k}`);
      if (k === 0) bp.connect(id, -1, v3(x, 0, z), v3(0, -1, 0), ax ? step : th, ax ? th : step, { t1: v3(1, 0, 0), cls: 'main:wallfoot' });
      else if (lo !== undefined) bp.connect(lo, id, v3(x, h * k, z), v3(0, 1, 0), ax ? step : th, ax ? th : step, { t1: v3(1, 0, 0), cls: 'main:wallseam' });
      if (side !== undefined) bp.connect(side, id, v3(ax ? a - step / 2 : c, y, ax ? c : a - step / 2), v3(ax ? 1 : 0, 0, ax ? 0 : 1), h, th, { t1: v3(0, 1, 0), cls: 'main:wallseam' });
      if (edge) wear[id] = r.range(0.05, 0.35);
      // 断边：顶上没有了、或旁边那列矮一截的，边缘参差、钢筋外露
      const gone = (j: number): boolean => j >= 0 && j < tall.length && tall[j] <= k;
      cuts.push([id, (edge && n < 7 ? 1 : 0) | (gone(i - 1) ? 4 : 0) | (gone(i + 1) ? 8 : 0)]);
      if (k === 0) key.push(id);
    });
  };
  wall('s', 'x', S, -X, dx, [7, 7, 6, 6, 5, 6]);
  wall('n', 'x', N, -X, dx, [4, 2, 0, 0, 1, 3]);
  const e0 = N + t / 2 + 0.02, ez = (S - N - t - 0.04) / 5;
  wall('w', 'z', -X + t / 2, e0, ez, [4, 6, 6, 7, 7]);
  wall('e', 'z', X - t / 2, e0, ez, [3, 5, 6, 6, 6]);
  // 坑室两侧的内墙，顶着各层楼板
  const Q = 9.2;
  wall('p', 'z', -Q, e0, ez, [2, 4, 5, 6, 6], 0.7);
  wall('q', 'z', Q, e0, ez, [2, 3, 5, 5, 6], 0.7);
  const tie = (a: string, b: string, x: number, z: number, s: number, th: number): void => { for (let k = 0; k < 7; k++) { const p = W.get(`${a}-${k}`), q = W.get(`${b}-${k}`); if (p !== undefined && q !== undefined) bp.connect(p, q, v3(x, h * (k + 0.5), z), v3(0, 0, s), th, h, { t1: v3(1, 0, 0), cls: 'main:wallseam' }); } };
  for (const [n, x, nx, th] of [['w', -X + t / 2, 0, t], ['e', X - t / 2, 5, t], ['p', -Q, 1, 0.7], ['q', Q, 4, 0.7]] as const) { tie(`${n}4`, `s${nx}`, x, S - t / 2, 1, th); tie(`${n}0`, `n${nx}`, x, N + t / 2, -1, th); }
  for (const [id, c] of cuts) fray(bp, id, c, () => r.next());
  // 两侧的泵房、汽鼓间楼板：北端几块已经没了，断面露在外面
  const floors: number[] = [];
  for (const [a, b, s] of [['w', 'p', -1], ['e', 'q', 1]] as const) for (let i = 0; i < 5; i++) for (let k = 0; k < 6; k++) {
    const A = W.get(`${a}${i}-${k}`), B = W.get(`${b}${i}-${k}`);
    if (A === undefined || B === undefined || (i === 0 && k > 0) || (i * 3 + k * 5 + (s > 0 ? 2 : 0)) % 13 === 4) continue;
    const x0 = Q + 0.35, x1 = X - t, z = e0 + (i + 0.5) * ez, y = h * (k + 1) - 0.3, id = bp.box('slab', 'concrete', (s * (x0 + x1)) / 2, y, z, x1 - x0 - 0.02, 0.5, ez - 0.05, { tint: 0x99958b });
    bp.connect(id, A, v3(s * x1, y, z), v3(s, 0, 0), ez, 0.5, { t1: v3(0, 0, 1), cls: 'main:floor' }); bp.connect(id, B, v3(s * x0, y, z), v3(-s, 0, 0), ez, 0.5, { t1: v3(0, 0, 1), cls: 'main:floor' });
    floors.push(id);
    if (i < 3) for (let q = 0; q < 5; q++) bp.decor.push({ kind: 'flange', member: id, x: s * (x0 + 1 + q * 2), y: y + 0.1, z: z - ez / 2 - 0.25, rx: Math.PI / 2 + 0.25, sx: 0.035, sy: 6, sz: 0.035, tint: 0x7a4a34 });
  }
  // 中央大厅只剩两榀歪着的屋架，西高东低
  const sheets: number[] = [];
  const truss: number[][] = [];
  for (const i of [3, 4]) {
    const z = e0 + (i + 0.5) * ez, a = W.get(`w${i}-6`)!, b = W.get(`e${i}-5`)!, p = v3(-X + t / 2, h * 7 + 0.62, z), q = v3(X - t / 2, h * 6 + 0.62, z), at = (u: number): V3 => v3(p.x + (q.x - p.x) * u, p.y + (q.y - p.y) * u, z), row: number[] = [];
    for (let k = 0; k < 4; k++) { const id = lattice(bp, 'beam', at(k / 4), at((k + 1) / 4), 1.15, 0x6b4a3a); if (k) bp.connect(row[k - 1], id, at(k / 4), v3(q.x - p.x, q.y - p.y, 0), 1.1, 1.1, { cls: 'main:truss' }); row.push(id); }
    bp.connect(a, row[0], v3(p.x, h * 7, z), v3(0, 1, 0), 0.9, 1, { cls: 'main:truss' }); bp.connect(b, row[3], v3(q.x, h * 6, z), v3(0, 1, 0), 0.9, 1, { cls: 'main:truss' }); truss.push(row);
  }
  for (const k of [0, 1, 3]) { const A = bp.members[truss[0][k]], B = bp.members[truss[1][k]], tilt = Math.atan2(-h, X * 2 - t), id = bp.box('roof', 'steel', (A.pos.x + B.pos.x) / 2, A.pos.y + 0.72, (A.pos.z + B.pos.z) / 2, 9.2, 0.14, ez + 1.2, { q: qAxis(v3(0, 0, 1), tilt), skin: 'char', tint: 0x6e5d50 }); for (const m of [A, B]) bp.connect(m === A ? truss[0][k] : truss[1][k], id, v3(m.pos.x, m.pos.y + 0.62, m.pos.z), v3(0, 1, 0), 6, 0.3, { t1: v3(1, 0, 0), cls: 'main:sheet' }); sheets.push(id); }

  // ── 除氧间：四层框架，东半边烧过 ──
  const bay = (PLANT.hall.x * 2) / 8, cx = Array.from({ length: 9 }, (_, i) => -PLANT.hall.x + i * bay), Z0 = PLANT.hall.z0;
  const F = buildFrame(bp, {
    x: 0, z: 0, xs: cx, zs: [5.7, Z0], floors: 4, h, col: 1.0, beamW: 0.5, beamH: 0.9, slabT: 0.3, colMat: 'concrete', beamMat: 'concrete', tint: 0xa5a196,
    facade: (fl, side, b) => (side === 'z+' && fl === 3 && (b * 7) % 5 !== 1 ? { mat: 'panel', skin: 'strip', tint: 0xb9b8ae } : side === 'z-' && fl > 1 && (b < 2 || b > 6) && (b + fl) % 3 ? { mat: 'panel', tint: 0x9f9c92 } : side[0] === 'x' && fl > 0 && (fl + (side === 'x+' ? 1 : 0)) % 3 ? { mat: 'panel', skin: 'strip', tint: 0xb3b1a7 } : null),
  });
  F.cols[0].forEach((c, i) => { key.push(...c); if (i > 3 && i < 7) { wear[c[0]] = 0.15; wear[F.cols[2][i][0]] = 0.3; } });

  // ── 汽机厂房：南排柱、二十多米跨的屋架，中段屋面砸穿了 ──
  const Z1 = PLANT.hall.z1, eave = 17, out: number[] = [];
  for (const x of cx) {
    let prev = -1;
    for (let k = 0; k < 2; k++) { const id = bp.box('column', 'concrete', x, (eave / 2) * (k + 0.5), Z1, 0.9, eave / 2, 1.1, { tint: 0xa8a498 }); if (k) bp.connect(prev, id, v3(x, eave / 2, Z1), v3(0, 1, 0), 0.9, 1.1, { t1: v3(1, 0, 0), cls: 'main:hallcol' }); else { bp.connect(id, -1, v3(x, 0, Z1), v3(0, -1, 0), 0.9, 1.1, { t1: v3(1, 0, 0), cls: 'main:hallcol' }); key.push(id); } prev = id; }
    out.push(prev);
  }
  const down = (i: number): boolean => i === 5 || i === 6; // 这两榀已经塌了
  const rows: (number[] | null)[] = cx.map((x, i) => {
    if (down(i)) return null;
    const p = v3(x, 18.6, Z0 + 0.5), m = v3(x, 18.3, (Z0 + Z1) / 2), q = v3(x, 17.55, Z1), a = lattice(bp, 'beam', p, m, 1.0, 0x5f666a), b = lattice(bp, 'beam', m, q, 1.0, 0x5f666a);
    bp.connect(F.cols[2][i][1], a, p, v3(0, 0, 1), 0.9, 0.9, { cls: 'main:truss' }); bp.connect(a, b, m, v3(0, 0, 1), 1, 1, { cls: 'main:truss' }); bp.connect(out[i], b, v3(x, eave, Z1 - 0.1), v3(0, 1, 0), 0.9, 0.8, { cls: 'main:truss' });
    return [a, b];
  });
  for (let i = 0; i + 1 < cx.length; i++) {
    const x = cx[i] + bay / 2, wd = bay - 0.94;
    // 檐口连系梁、吊车梁
    for (const [y, w] of [[eave - 0.5, 0.8], [11.2, 1.0]]) { const id = bp.box('beam', 'concrete', x, y, Z1, wd, w, 0.6, { tint: 0x9d998e }); for (const [j, s] of [[i, -1], [i + 1, 1]]) bp.connect(out[j], id, v3(x + (s * wd) / 2, y, Z1), v3(-s, 0, 0), w, 0.6, { t1: v3(0, 1, 0), cls: 'main:eave' }); }
    // 南立面：下面砖墙，上面一整条高窗
    if (i !== 5) { const b = bp.box('infill', 'brick', x, 2, Z1, wd, 4, 0.34, { tint: 0xa58a72, skin: i === 4 || i === 6 ? 'char' : undefined }); bp.connect(b, -1, v3(x, 0, Z1), v3(0, -1, 0), wd, 0.34, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:infill-ground' }); }
    if (i !== 3 && i !== 5 && i !== 6) { const g = bp.box('infill', 'glass', x, 7.4, Z1, wd, 6.4, 0.14, { skin: 'sash' }), e = bp.members.findIndex((m) => m.kind === 'beam' && m.pos.y === 11.2 && Math.abs(m.pos.x - x) < 0.01); bp.connect(e, g, v3(x, 10.65, Z1), v3(0, -1, 0), wd, 0.14, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:glass' }); }
    // 屋面板：横跨两榀屋架
    const L = rows[i], R = rows[i + 1];
    if (!L || !R) continue;
    for (let k = 0; k < 4; k++) {
      if ((i * 5 + k * 3) % 11 === 2 || (i === 4 && k < 2)) continue;
      const half = k < 2 ? 0 : 1, m = bp.members[L[half]], z = Z0 + 0.5 + ((k + 0.5) * (Z1 - Z0 - 0.5)) / 4, y = m.pos.y + 0.6 - (z - m.pos.z) * (half ? 0.068 : 0.028), id = bp.box('roof', 'steel', x, y, z, bay - 0.04, 0.16, 5.2, { q: qAxis(v3(1, 0, 0), half ? 0.068 : 0.028), skin: (i + k) % 4 === 1 ? 'char' : 'sheet', tint: (i + k) % 4 === 1 ? 0x7a6a5c : 0x8b9698 });
      for (const [j, s] of [[L[half], -1], [R[half], 1]]) bp.connect(j, id, v3(x + s * (bay / 2 - 0.25), y - 0.08, z), v3(0, 1, 0), 0.5, 4.5, { t1: v3(1, 0, 0), cls: 'main:sheet' });
      sheets.push(id);
    }
  }
  // 西山墙；塌下来的两榀屋架一头还搭在柱顶
  for (const z of [17.4, 28.4]) { const id = bp.box('infill', 'brick', -PLANT.hall.x, 4, z, 0.4, 8, 10.4, { tint: 0xa58a72 }); bp.connect(id, -1, v3(-PLANT.hall.x, 0, z), v3(0, -1, 0), 0.4, 10.4, { t1: v3(1, 0, 0), k: 0.05, cls: 'main:infill-ground' }); }
  for (const i of [5, 6]) { const x = cx[i], p = v3(x + (i === 5 ? 0.6 : -0.9), 0.45, 15.5 + i), q = v3(x, 16.2, Z1 - 0.85), id = lattice(bp, 'beam', p, q, 0.95, 0x6b4a3a); bp.connect(id, -1, v3(p.x, 0, p.z), v3(0, -1, 0), 0.9, 0.9, { cls: 'main:fallen' }); bp.connect(id, out[i], v3(x, 16, Z1 - 0.55), v3(0, 0, 1), 0.8, 0.8, { cls: 'main:fallen' }); }

  // ── 通风楼与排气塔 ──
  const { x: vx, z: vz } = PLANT.stack, V = well(bp, vx, vz, 6.2, h, 3, 0.7, 'vent', (k) => (k === 2 ? 0xa19d92 : 0xb3afa4), (k, i) => (k === 1 && i !== 2 ? 'strip' : 'form')), vy = h * 3 + 0.9;
  key.push(...V[0]);
  const deck = bp.box('slab', 'concrete', vx, vy - 0.45, vz, 13, 0.9, 13, { tint: 0x98948a });
  V[2].forEach((id) => { const m = bp.members[id]; bp.connect(id, deck, v3(m.pos.x, h * 3, m.pos.z), v3(0, 1, 0), m.half.x * 2, m.half.z * 2, { t1: v3(1, 0, 0), cls: 'main:vent' }); });
  const rings = 13, top = 95, rr = (y: number): number => 2.75 - ((y - vy) / top) * 0.5;
  const T = shell(bp, { x: vx, z: vz, N: 8, ys: Array.from({ length: rings + 1 }, (_, i) => vy + ((top - vy) * i) / rings), R: rr, t: 0.18, mat: 'steel', kind: 'tank', tint: (k) => (k > 5 ? (k % 2 ? 0xcfcac0 : 0xb23a2a) : 0xbab5aa), name: 'stack', skin: 'paint', ground: false });
  T[0].forEach((id, i) => { const a = (TAU * (i + 0.5)) / 8; bp.connect(deck, id, v3(vx + Math.cos(a) * rr(vy), vy, vz + Math.sin(a) * rr(vy)), v3(0, 1, 0), 0.22, 2, { t1: polar(1, a, 0), cls: 'main:stack-foot' }); });
  // 外套格构架：四根角柱往里收，三层横杆与斜杆
  const lvY = [vy, vy + 13, vy + 25, vy + 36], off = (y: number): number => 5.4 - ((y - vy) / 36) * 1.7, RED = 0x9c3f30, post: number[][] = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { const col: number[] = [], at = (y: number): V3 => v3(vx + sx * off(y), y, vz + sz * off(y)); for (let k = 0; k < 3; k++) { const id = bp.rod('leg', 'steel', at(lvY[k]), at(lvY[k + 1]), 0.62, 0.62, { tint: RED, skin: 'pipe' }); bp.connect(k ? col[k - 1] : deck, id, at(lvY[k]), v3(0, 1, 0), 0.6, 0.6, { cls: 'main:cage' }); col.push(id); } post.push(col); }
  for (let k = 0; k < 3; k++) for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4, s = (n: number): [number, number] => [[1, 1], [-1, 1], [-1, -1], [1, -1]][n] as [number, number], at = (n: number, y: number): V3 => v3(vx + s(n)[0] * off(y), y, vz + s(n)[1] * off(y)), y1 = lvY[k + 1] - 0.3;
    const b = bp.rod('beam', 'steel', at(i, y1), at(j, y1), 0.4, 0.4, { tint: RED, skin: 'pipe' }); gusset(bp, b, post[i][k], at(i, y1), 0.42, 'main:cage'); gusset(bp, b, post[j][k], at(j, y1), 0.42, 'main:cage');
    const c = bp.rod('brace', 'steel', at(k % 2 ? j : i, lvY[k] + 0.6), at(k % 2 ? i : j, y1 - 0.5), 0.3, 0.3, { tint: RED, skin: 'pipe' }); gusset(bp, c, post[k % 2 ? j : i][k], at(k % 2 ? j : i, lvY[k] + 0.6), 0.32, 'main:cage'); gusset(bp, c, post[k % 2 ? i : j][k], at(k % 2 ? i : j, y1 - 0.5), 0.32, 'main:cage');
    // 横杆中点撑住塔筒
    const mx = Math.abs(at(i, y1).x - at(j, y1).x) > 1, o = mx ? v3(0, 0, Math.sign(at(i, y1).z - vz)) : v3(Math.sign(at(i, y1).x - vx), 0, 0), ring = Math.min(rings - 1, Math.floor(((y1 - vy) / (top - vy)) * rings)), a = Math.atan2(o.z, o.x), pc = Math.floor(((a + TAU) % TAU) / (TAU / 8)) % 8;
    const p = v3(vx + o.x * (off(y1) - 0.2), y1, vz + o.z * (off(y1) - 0.2)), q = v3(vx + o.x * rr(y1), y1, vz + o.z * rr(y1)), g = bp.rod('brace', 'steel', p, q, 0.3, 0.3, { tint: RED }); gusset(bp, g, b, p, 0.32, 'main:cage'); gusset(bp, g, T[ring][pc], q, 0.32, 'main:cage');
  }
  T.forEach((ring, k) => { const y0 = vy + ((top - vy) * k) / rings; bp.decor.push({ kind: 'ladder', member: ring[1], x: vx + Math.cos((TAU * 1.5) / 8) * (rr(y0) + 0.12), y: y0, z: vz + Math.sin((TAU * 1.5) / 8) * (rr(y0) + 0.12), ry: Math.PI / 2 - (TAU * 1.5) / 8, sy: (top - vy) / rings }); });

  // ── 西墙外的黄色抢修钢架：两座格构柱伸臂顶住墙 ──
  const YEL = 0xd8a62a, tw: number[][] = [], hx = -X - 8.5;
  for (const i of [1, 3]) {
    const z = e0 + (i + 0.5) * ez, c: number[] = [];
    for (let k = 0; k < 3; k++) { const y = k * 12, id = lattice(bp, 'column', v3(hx, y, z), v3(hx, y + 12, z), 1.9, YEL); bp.connect(k ? c[k - 1] : id, k ? id : -1, v3(hx, y, z), v3(0, k ? 1 : -1, 0), 1.7, 1.7, { cls: 'main:prop' }); c.push(id); }
    for (const [k, y] of [[0, 10.5], [1, 23], [2, 35]]) { const a = W.get(`w${i}-${Math.floor(y / h)}`)!, id = lattice(bp, 'beam', v3(hx + 0.95, y, z), v3(-X - 0.02, y, z), 1.1, YEL); bp.connect(c[k], id, v3(hx + 0.95, y, z), v3(1, 0, 0), 1, 1, { cls: 'main:prop' }); bp.connect(id, a, v3(-X, y, z), v3(1, 0, 0), 1, 1, { cls: 'main:prop' }); }
    const p = v3(hx - 9, 0, z), q = v3(hx - 0.6, 21, z), s = bp.rod('brace', 'steel', p, q, 0.6, 0.6, { tint: YEL, skin: 'pipe' }); bp.connect(s, -1, p, v3(0, -1, 0), 0.6, 0.6, { cls: 'main:prop' }); gusset(bp, s, c[1], q, 0.6, 'main:prop'); tw.push(c);
  }
  for (const [k, y] of [[0, 9], [1, 21.5], [2, 33.5]]) { const A = bp.members[tw[0][k]].pos, B = bp.members[tw[1][k]].pos, id = lattice(bp, 'beam', v3(hx, y, A.z + 0.95), v3(hx, y, B.z - 0.95), 1.0, YEL); bp.connect(tw[0][k], id, v3(hx, y, A.z + 0.95), v3(0, 0, 1), 0.9, 0.9, { cls: 'main:prop' }); bp.connect(id, tw[1][k], v3(hx, y, B.z - 0.95), v3(0, 0, 1), 0.9, 0.9, { cls: 'main:prop' }); }

  // ── 坑底的内层安全壳：受保护。顶上是被掀起来又落回去的上盖，斜着，还带着一把断管 ──
  const g = bp.group; bp.group = 'core';
  const { x: ox, z: oz, r: Rc } = PLANT.core;
  const C = shell(bp, { x: ox, z: oz, N: 12, ys: [0, 3.6, 7.2, 10.8], R: () => Rc, t: 1.6, mat: 'concrete', kind: 'wall', tint: (k) => (k === 2 ? 0xc9b44a : 0xb7b4aa), name: 'core' });
  const plate = bp.box('slab', 'concrete', ox, 11.95, oz, Rc * 2 + 1.8, 2.3, Rc * 2 + 1.8, { skin: 'disc', tint: 0xaaa69b });
  C[2].forEach((id, i) => { const a = (TAU * (i + 0.5)) / 12; bp.connect(id, plate, v3(ox + Math.cos(a) * Rc, 10.8, oz + Math.sin(a) * Rc), v3(0, 1, 0), 1.6, 3.2, { t1: polar(1, a, 0), cls: 'core:lid' }); });
  const tilt = 0.2, lift = 13.1 + Math.sin(tilt) * 4.6 + 0.8, el = bp.box('slab', 'steel', ox + 0.4, lift, oz, 9.6, 1.5, 9.6, { skin: 'disc', tint: 0x6d6257, q: qAxis(v3(0, 0, 1), tilt) });
  bp.connect(plate, el, v3(ox - 3.6, 13.2, oz), v3(0, 1, 0), 2.4, 5, { cls: 'core:lid' });
  const wedge = bp.box('wall', 'concrete', ox + 3.6, 13.85, oz, 1.2, 1.5, 4, { tint: 0x8f8b80 }); bp.connect(plate, wedge, v3(ox + 3.6, 13.1, oz), v3(0, 1, 0), 1.2, 4, { t1: v3(1, 0, 0), cls: 'core:lid' }); bp.connect(wedge, el, v3(ox + 3.6, 14.5, oz), v3(0, 1, 0), 1.2, 3.6, { cls: 'core:lid' });
  for (let i = 0; i < 40; i++) { const a = r.range(0, TAU), q = 4.3 * Math.sqrt(r.next()), x = Math.cos(a) * q, l = r.range(1.2, 3.4); bp.decor.push({ kind: 'flange', member: el, x: ox + 0.4 + x, y: lift + x * Math.sin(tilt) + 0.6 + l / 2, z: oz + Math.sin(a) * q, rx: r.range(-0.25, 0.25), rz: tilt + r.range(-0.25, 0.25), sx: 0.13, sy: l * 8.3, sz: 0.13, tint: 0x5b4f45 }); }
  for (const m of bp.members) if (m.group === 'core') m.hard = 1.8;
  bp.group = g;
  return {
    bp, key, minor: sheets.slice(3, 5), wear,
    targets: { wallfoot: 0.26, wallseam: 0.3, floor: 0.25, truss: 0.32, sheet: 0.25, 'column-ground': 0.3, 'column-column': 0.3, 'beam-column': 0.4, hallcol: 0.28, eave: 0.3, fallen: 0.3, vent: 0.22, ventfoot: 0.22, ventedge: 0.25, 'stack-foot': 0.22, 'stack-seam': 0.22, 'stack-hoop': 0.2, cage: 0.32, prop: 0.28 },
    // 安全壳配筋很密，接缝按绝对强度给，压上几百吨碎块也撑得住
    fixed: { 'beam-slab': 0.1, glass: 0.3, 'core:core-foot': 3, 'core:core-seam': 3, 'core:core-hoop': 3, 'core:lid': 3 },
  };
}
