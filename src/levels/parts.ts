import { type V3, add, mul, norm, qAxis, qMul, qRot, sub, v3 } from '../core/math';
import type { MatId } from '../core/materials';
import type { Blueprint, Kind } from '../sim/blueprint';

export interface Opening { from: number; to: number; sill: number }

/**
 * 沿 x 或 z 方向的承重砖墙：洞口之间是墙垛，窗下是窗台墙。
 * 返回墙垛下标。
 */
export function pierWall(bp: Blueprint, axis: 'x' | 'z', c: number, from: number, to: number, height: number, t: number, mat: MatId, openings: Opening[], tint?: number): number[] {
  const ids: number[] = [];
  const put = (kind: 'wall' | 'infill', a: number, b: number, h: number): number => {
    if (b - a < 0.05) return -1;
    const m = (a + b) / 2, w = b - a;
    const id = axis === 'x' ? bp.box(kind, mat, m, h / 2, c, w, h, t, { tint }) : bp.box(kind, mat, c, h / 2, m, t, h, w, { tint });
    if (kind === 'wall') ids.push(id);
    return id;
  };
  let at = from;
  for (const o of openings) {
    const pier = put('wall', at, o.from, height);
    const sill = o.sill > 0 ? put('infill', o.from, o.to, o.sill) : pier;
    // 木窗框、门框
    const m = (o.from + o.to) / 2;
    if (sill >= 0) bp.decor.push({ kind: 'frame', member: sill, x: axis === 'x' ? m : c, y: o.sill, z: axis === 'x' ? c : m, ry: axis === 'x' ? 0 : Math.PI / 2, sx: o.to - o.from, sy: height - o.sill });
    at = o.to;
  }
  put('wall', at, to, height);
  return ids;
}

/** 圈梁：按给定断点分段，便于在墙垛之间折断 */
export function ringBeam(bp: Blueprint, axis: 'x' | 'z', c: number, stops: number[], y: number, h: number, t: number, mat: MatId, tint?: number): number[] {
  const ids: number[] = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const m = (stops[i] + stops[i + 1]) / 2, w = stops[i + 1] - stops[i];
    ids.push(axis === 'x' ? bp.box('beam', mat, m, y + h / 2, c, w, h, t, { tint }) : bp.box('beam', mat, c, y + h / 2, m, t, h, w, { tint }));
    // 圈梁相邻段纵向连接（autoConnect 会跳过梁—梁）
    if (i > 0) {
      const p = axis === 'x' ? v3(stops[i], y + h / 2, c) : v3(c, y + h / 2, stops[i]);
      bp.connect(ids[i - 1], ids[i], p, axis === 'x' ? v3(1, 0, 0) : v3(0, 0, 1), h, t, { t1: v3(0, 1, 0), cls: `${bp.group}:ring-ring` });
    }
  }
  return ids;
}

let alone = false;
/** 只取主体：f 里的 block() 一律不生成邻楼 */
export function bare<T>(f: () => T): T { alone = true; try { return f(); } finally { alone = false; } }

/** 小体量承重墙结构（邻楼、泵房等），每层 8 片墙 + 2 块楼板 */
export function block(bp: Blueprint, o: { x: number; z: number; w: number; d: number; floors: number; h: number; mat: MatId; tint?: number; group: string; roofTint?: number }): void {
  if (alone) return;
  const from = bp.members.length;
  const g = bp.group;
  bp.group = o.group;
  const t = 0.28, st = 0.2;
  for (let f = 0; f < o.floors; f++) {
    const y = f * o.h;
    const wh = o.h - st;
    const cy = y + wh / 2;
    const skin = 'window';
    for (const s of [-1, 1]) {
      for (const k of [-1, 1]) {
        const lx = o.w / 2;
        bp.box('wall', o.mat, o.x + (k * lx) / 2, cy, o.z + s * (o.d / 2 - t / 2), lx, wh, t, { tint: o.tint, skin });
        const lz = (o.d - 2 * t) / 2;
        bp.box('wall', o.mat, o.x + s * (o.w / 2 - t / 2), cy, o.z + (k * lz) / 2, t, wh, lz, { tint: o.tint, skin });
      }
    }
    for (const k of [-1, 1]) bp.box('slab', 'concrete', o.x + (k * o.w) / 4, y + o.h - st / 2, o.z, o.w / 2, st, o.d, { tint: f === o.floors - 1 ? o.roofTint : undefined });
  }
  bp.autoConnect(from);
  bp.group = g;
}

/** 把目前为止的整座结构等比放大 s 倍；栏杆、爬梯只拉长不变粗。邻楼要在放大之后再加 */
export function grow(bp: Blueprint, s: number): void {
  for (const m of bp.members) {
    m.pos = mul(m.pos, s); m.half = mul(m.half, s);
    if (m.arc) m.arc = { r: m.arc.r * s, slope: m.arc.slope, u: m.arc.u * s };
    if (m.trimTop) m.trimTop *= s;
    if (m.trimPlan) m.trimPlan *= s;
  }
  for (const j of bp.joints) { j.p = mul(j.p, s); j.w *= s; j.h *= s; j.L *= s; }
  for (const d of bp.decor) {
    d.x *= s; d.y *= s; d.z *= s;
    if (d.kind === 'rail') { if (d.sx) d.sx *= s; } else if (d.kind === 'ladder') { if (d.sy) d.sy *= s; } else if (d.kind !== 'door') { if (d.sx) d.sx *= s; if (d.sy) d.sy *= s; if (d.sz) d.sz *= s; }
  }
}

/** 两个任意姿态构件之间的节点板连接 */
export function gusset(bp: Blueprint, a: number, b: number, p: V3, size: number, cls?: string): void {
  const A = bp.members[a].pos, B = bp.members[b].pos;
  bp.connect(a, b, p, norm(sub(B, A)), size, size, cls ? { cls } : {});
}

export const polar = (r: number, a: number, y: number): V3 => v3(r * Math.cos(a), y, r * Math.sin(a));
export const yaw = (a: number) => qAxis(v3(0, 1, 0), a);

export interface ShellSpec {
  x?: number; z?: number;
  /** 一圈几块；各圈的分界高度 */
  N: number; ys: number[];
  R: (y: number) => number;
  t: number; mat: MatId; kind?: Kind;
  tint?: (k: number, i: number) => number | undefined;
  skin?: string | ((k: number, i: number) => string | undefined);
  /** 缺掉的块 */
  skip?: (k: number, i: number) => boolean;
  /** 底圈是否直接落地 */
  ground?: boolean;
  /** 连接分组前缀：<name>-seam 为水平缝，<name>-hoop 为竖缝，<name>-foot 为底座 */
  name: string;
}
/** 旋转壳体：烟囱、冷却塔、储罐、塔筒。返回 ids[圈][块]，缺口为 -1 */
export function shell(bp: Blueprint, s: ShellSpec): number[][] {
  const { N } = s, ox = s.x ?? 0, oz = s.z ?? 0, ids: number[][] = [], g = bp.group;
  const at = (r: number, a: number, y: number): V3 => v3(ox + r * Math.cos(a), y, oz + r * Math.sin(a));
  for (let k = 0; k + 1 < s.ys.length; k++) {
    ids.push([]);
    const y0 = s.ys[k], y1 = s.ys[k + 1], r0 = s.R(y0), r1 = s.R(y1), h = y1 - y0, r = (r0 + r1) / 2, slope = (r1 - r0) / h;
    const seg = 2 * r * Math.tan(Math.PI / N), L = Math.hypot(h, r1 - r0), tilt = Math.atan(slope);
    for (let i = 0; i < N; i++) {
      if (s.skip?.(k, i)) { ids[k].push(-1); continue; }
      const a = (Math.PI * 2 * (i + 0.5)) / N, c = at(r, a, (y0 + y1) / 2);
      const id = bp.box(s.kind ?? 'ring', s.mat, c.x, c.y, c.z, s.t, L, seg, { q: qMul(yaw(-a), qAxis(v3(0, 0, 1), -tilt)), tint: s.tint?.(k, i), skin: typeof s.skin === 'function' ? s.skin(k, i) : s.skin, arc: { r, slope, u: a * r } });
      ids[k].push(id);
      const p = at(r0, a, y0), w = 2 * r0 * Math.tan(Math.PI / N);
      if (k === 0) { if (s.ground !== false) bp.connect(id, -1, p, v3(0, -1, 0), s.t, w, { t1: v3(Math.cos(a), 0, Math.sin(a)), cls: `${g}:${s.name}-foot` }); }
      else if (ids[k - 1][i] >= 0) bp.connect(ids[k - 1][i], id, p, v3(0, 1, 0), s.t, w, { t1: v3(Math.cos(a), 0, Math.sin(a)), cls: `${g}:${s.name}-seam` });
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, a = (Math.PI * 2 * (i + 1)) / N;
      if (ids[k][i] < 0 || ids[k][j] < 0) continue;
      bp.connect(ids[k][i], ids[k][j], at(r / Math.cos(Math.PI / N), a, (y0 + y1) / 2), v3(-Math.sin(a), 0, Math.cos(a)), L, s.t, { t1: v3(0, 1, 0), cls: `${g}:${s.name}-hoop` });
    }
  }
  return ids;
}

/** 把已经搭好的部分绕地面整体歪过去（to 为平面方位角，0 = +X）：倾斜以后重心偏过去，缺口开对了就会朝那边倒 */
export function lean(bp: Blueprint, a: number, to = 0): void {
  const wx = a * Math.sin(to), wz = -a * Math.cos(to), R = qAxis(v3(Math.sin(to), 0, -Math.cos(to)), a);
  for (const m of bp.members) { m.pos = qRot(R, m.pos); m.q = qMul(R, m.q); }
  for (const j of bp.joints) { j.p = qRot(R, j.p); j.n = qRot(R, j.n); j.t1 = qRot(R, j.t1); j.t2 = qRot(R, j.t2); }
  for (const d of bp.decor) { const p = qRot(R, d); d.x = p.x; d.y = p.y; d.z = p.z; const c = Math.cos(d.ry ?? 0), s = Math.sin(d.ry ?? 0); d.rx = (d.rx ?? 0) + wx * c - wz * s; d.rz = (d.rz ?? 0) + wx * s + wz * c; }
}

/** 四片墙围成的方井：提升塔、通风楼。返回 ids[层][东 南 西 北] */
export function well(bp: Blueprint, cx: number, cz: number, hw: number, lv: number, n: number, t: number, name: string, tint: (k: number, i: number) => number, skin?: (k: number, i: number) => string | undefined, skip?: (k: number, i: number) => boolean): number[][] {
  const out: number[][] = [], g = bp.group, f = hw - t / 2;
  for (let k = 0; k < n; k++) {
    out.push([]);
    const y = (k + 0.5) * lv;
    for (let i = 0; i < 4; i++) {
      if (skip?.(k, i)) { out[k].push(-1); continue; }
      const nx = [1, 0, -1, 0][i], nz = [0, 1, 0, -1][i], w = nz ? hw * 2 : hw * 2 - t * 2, x = cx + nx * f, z = cz + nz * f;
      const id = bp.box('wall', 'concrete', x, y, z, nz ? w : t, lv, nz ? t : w, { tint: tint(k, i), skin: skin?.(k, i) });
      if (!k || out[k - 1][i] >= 0) bp.connect(k ? out[k - 1][i] : id, k ? id : -1, v3(x, k * lv, z), v3(0, k ? 1 : -1, 0), nz ? w : t, nz ? t : w, { t1: v3(1, 0, 0), cls: `${g}:${name}${k ? '' : 'foot'}` });
      out[k].push(id);
    }
    for (const [i, j, sx, sz] of [[0, 1, 1, 1], [2, 1, -1, 1], [2, 3, -1, -1], [0, 3, 1, -1]]) if (out[k][i] >= 0 && out[k][j] >= 0) bp.connect(out[k][i], out[k][j], v3(cx + sx * f, y, cz + sz * (hw - t)), v3(0, 0, sz), t, lv, { t1: v3(1, 0, 0), cls: `${g}:${name}edge` });
  }
  return out;
}

/**
 * 把一块墙或筒壁标成炸裂的，断边上伸出弯钢筋。cut 见 MemberDef.cut。
 * 要在 grow() 之后调用：钢筋按真实尺寸摆。
 */
export function fray(bp: Blueprint, id: number, cut: number, r: () => number): void {
  const m = bp.members[id]; if (!cut) return;
  m.cut = cut;
  const thinX = !!m.arc || m.half.x < m.half.z, N = qRot(m.q, thinX ? v3(1, 0, 0) : v3(0, 0, 1)), U = qRot(m.q, thinX ? v3(0, 0, 1) : v3(1, 0, 0)), Y = qRot(m.q, v3(0, 1, 0)), hu = thinX ? m.half.z : m.half.x, hv = m.half.y;
  const amp = Math.min(1.5, 0.6 * Math.min(hu, hv)), ry = Math.atan2(N.x, N.z), s = U.x * N.z - U.z * N.x > 0 ? 1 : -1;
  const run = (along: V3, half: number, out: V3, reach: number, rz: number, lump: boolean): void => {
    const n = Math.max(1, Math.round((half * 2) / 1.05)), w = (half * 2) / n;
    for (let i = 0; i < n; i++) {
      if (r() < 0.16) continue; // 有几段钢筋齐根断了
      const p = add(add(m.pos, mul(along, -half + (i + 0.5) * w)), mul(out, reach - amp * (0.25 + 0.3 * r())));
      const hang = lump && r() < 0.3;
      bp.decor.push({ kind: hang ? 'dangle' : 'rebar', member: id, x: p.x, y: p.y, z: p.z, ry, rz: hang ? 0 : rz + (r() - 0.5) * 0.3, sx: hang ? 1 : w, sy: hang ? 0.8 + r() * 0.5 : 0.55 + r() * 0.8, sz: hang ? 1 : 0.7 + r() });
    }
  };
  if (cut & 1) run(U, hu, Y, hv, 0, false);
  if (cut & 2) run(U, hu, mul(Y, -1), hv, Math.PI, true);
  if (cut & 4) run(Y, hv, mul(U, -1), hu, (s * Math.PI) / 2, false);
  if (cut & 8) run(Y, hv, U, hu, (-s * Math.PI) / 2, false);
}
/** 一格格的壳体里，挨着缺口的那几边 */
export function frayHoles(bp: Blueprint, ids: number[][], r: () => number, top = false): void {
  const N = ids[0].length;
  ids.forEach((ring, k) => ring.forEach((id, i) => {
    if (id < 0) return;
    const gone = (a: number, b: number): boolean => ids[a] !== undefined && ids[a][(b + N) % N] < 0;
    fray(bp, id, (gone(k + 1, i) || (top && k === ids.length - 1) ? 1 : 0) | (gone(k - 1, i) ? 2 : 0) | (gone(k, i - 1) ? 4 : 0) | (gone(k, i + 1) ? 8 : 0), r);
  }));
}

export const mid = (a: V3, b: V3): V3 => mul(add(a, b), 0.5);
