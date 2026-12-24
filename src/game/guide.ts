import { type V3, v3 } from '../core/math';
import type { Mound } from '../levels';
import type { Simulation } from '../sim/simulation';

/**
 * 去皮卡的路线：把地面划成 1 米格子，废墟、墙体占住的格子代价很高，
 * 用 A* 找一条绕得开的路，再把能直线走到的点合并掉。
 * 四面都被堵死时仍会给出穿过最薄处的路线，不会没有指引。
 */
export function truckPath(sim: Simulation, from: V3, to: V3, mounds: readonly Mound[] = []): V3[] {
  const pad = 38;
  const x0 = Math.floor(Math.min(from.x, to.x) - pad), z0 = Math.floor(Math.min(from.z, to.z) - pad);
  const W = Math.ceil(Math.max(from.x, to.x) + pad) - x0 + 1, H = Math.ceil(Math.max(from.z, to.z) + pad) - z0 + 1;
  const cost = new Uint8Array(W * H).fill(1);
  for (const pc of sim.pieces) {
    if (pc.dead >= 0 || pc.skin === 'item' || pc.skin === 'vehicle') continue;
    const h = pc.half;
    if (h.x * h.y * h.z < 0.002) continue;
    const p = sim.piecePos(pc), q = sim.pieceRot(pc);
    const ext = (ax: number, ay: number, az: number): number => Math.abs(ax) * h.x + Math.abs(ay) * h.y + Math.abs(az) * h.z;
    const ey = ext(2 * (q.x * q.y + q.w * q.z), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z - q.w * q.x));
    if (p.y - ey > 1.7 || p.y + ey < 0.42) continue; // 头顶上的和跨得过去的不算挡路
    const ex = ext(1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.y - q.w * q.z), 2 * (q.x * q.z + q.w * q.y)) + 0.35;
    const ez = ext(2 * (q.x * q.z - q.w * q.y), 2 * (q.y * q.z + q.w * q.x), 1 - 2 * (q.x * q.x + q.y * q.y)) + 0.35;
    const i0 = Math.max(0, Math.round(p.x - ex - x0)), i1 = Math.min(W - 1, Math.round(p.x + ex - x0));
    const j0 = Math.max(0, Math.round(p.z - ez - z0)), j1 = Math.min(H - 1, Math.round(p.z + ez - z0));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (Math.abs(i + x0 - p.x) <= ex && Math.abs(j + z0 - p.z) <= ez) cost[j * W + i] = 40;
  }
  for (const m of mounds) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (Math.hypot((i + x0 - m.x) / (m.rx + 0.6), (j + z0 - m.z) / (m.rz + 0.6)) < 1) cost[j * W + i] = 60;
  const cell = (p: V3): number => Math.round(p.z - z0) * W + Math.round(p.x - x0);
  const S = cell(from), T = cell(to), tx = T % W, tz = (T - tx) / W;
  const g = new Float32Array(W * H).fill(Infinity), prev = new Int32Array(W * H).fill(-1), done = new Uint8Array(W * H);
  // 二叉堆
  const heap: number[] = [], key: number[] = [];
  const push = (n: number, k: number): void => { let i = heap.length; heap.push(n); key.push(k); while (i > 0) { const p = (i - 1) >> 1; if (key[p] <= k) break; heap[i] = heap[p]; key[i] = key[p]; i = p; } heap[i] = n; key[i] = k; };
  const pop = (): number => {
    const r = heap[0], n = heap.pop()!, k = key.pop()!;
    if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && key[c + 1] < key[c]) c++; if (key[c] >= k) break; heap[i] = heap[c]; key[i] = key[c]; i = c; } heap[i] = n; key[i] = k; }
    return r;
  };
  g[S] = 0; push(S, 0);
  while (heap.length) {
    const c = pop();
    if (done[c]) continue;
    done[c] = 1;
    if (c === T) break;
    const cx = c % W, cz = (c - cx) / W;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx, nz = cz + dz;
      if ((!dx && !dz) || nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const n = nz * W + nx;
      const w = dx && dz ? Math.max(cost[n], cost[cz * W + nx], cost[nz * W + cx]) * 1.414 : cost[n];
      if (g[c] + w < g[n]) { g[n] = g[c] + w; prev[n] = c; push(n, g[n] + Math.hypot(nx - tx, nz - tz)); }
    }
  }
  const cells: number[] = [];
  for (let c = T; c >= 0; c = prev[c]) cells.push(c);
  cells.reverse();
  // 拉直：两点之间一路畅通就跳过中间点
  const at = (c: number): V3 => v3((c % W) + x0, 0, Math.floor(c / W) + z0);
  const clear = (a: V3, b: V3): boolean => { const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) * 2); for (let i = 0; i <= n; i++) if (cost[cell(v3(a.x + ((b.x - a.x) * i) / n, 0, a.z + ((b.z - a.z) * i) / n))] > 1) return false; return true; };
  const pts: V3[] = [v3(from.x, 0, from.z)];
  let i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    while (j > i + 1 && !clear(at(cells[i]), at(cells[j]))) j--;
    pts.push(at(cells[j]));
    i = j;
  }
  pts[pts.length - 1] = v3(to.x, 0, to.z);
  return pts;
}
