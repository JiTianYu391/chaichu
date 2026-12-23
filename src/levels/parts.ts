import { type V3, add, mul, norm, qAxis, sub, v3 } from '../core/math';
import type { MatId } from '../core/materials';
import { type Blueprint } from '../sim/blueprint';

export interface Opening { from: number; to: number; sill: number }

/**
 * 沿 x 或 z 方向的承重砖墙：洞口之间是墙垛，窗下是窗台墙。
 * 返回墙垛下标。
 */
export function pierWall(bp: Blueprint, axis: 'x' | 'z', c: number, from: number, to: number, height: number, t: number, mat: MatId, openings: Opening[], tint?: number): number[] {
  const ids: number[] = [];
  const put = (kind: 'wall' | 'infill', a: number, b: number, h: number): void => {
    if (b - a < 0.05) return;
    const m = (a + b) / 2, w = b - a;
    const id = axis === 'x' ? bp.box(kind, mat, m, h / 2, c, w, h, t, { tint }) : bp.box(kind, mat, c, h / 2, m, t, h, w, { tint });
    if (kind === 'wall') ids.push(id);
  };
  let at = from;
  for (const o of openings) {
    put('wall', at, o.from, height);
    if (o.sill > 0) put('infill', o.from, o.to, o.sill);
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

/** 小体量承重墙结构（邻楼、泵房等），每层 8 片墙 + 2 块楼板 */
export function block(bp: Blueprint, o: { x: number; z: number; w: number; d: number; floors: number; h: number; mat: MatId; tint?: number; group: string; roofTint?: number }): void {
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

/** 两个任意姿态构件之间的节点板连接 */
export function gusset(bp: Blueprint, a: number, b: number, p: V3, size: number, cls?: string): void {
  const A = bp.members[a].pos, B = bp.members[b].pos;
  bp.connect(a, b, p, norm(sub(B, A)), size, size, cls ? { cls } : {});
}

export const polar = (r: number, a: number, y: number): V3 => v3(r * Math.cos(a), y, r * Math.sin(a));
export const yaw = (a: number) => qAxis(v3(0, 1, 0), a);
export const mid = (a: V3, b: V3): V3 => mul(add(a, b), 0.5);
