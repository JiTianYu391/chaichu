/**
 * 承重求解内核的 WASM 版（SIMD，两条连接一起算）。与 loadSystem.ts 里的 JS 写法逐位一致：
 * 浏览器不支持 SIMD 时退回 JS，结果相同，只是慢。内存只有一份，谁迭代谁把数据搬进来。
 */
import { KERNEL } from './kernelWasm';

interface Exports {
  memory: WebAssembly.Memory;
  rz: WebAssembly.Global;
  iter: WebAssembly.Global;
  base(): number;
  start(...a: number[]): void;
  run(...a: number[]): number;
}

/** 求解器交给内核的全部数据。ver 变了才重搬刚度 */
export interface KernelJob {
  n: number; nj: number; m: number; ver: number;
  ja: Int32Array; jb: Int32Array; jd: Float64Array; stride: number;
  diag: Float64Array; off: Float64Array; agg: Int32Array; inv: Float64Array;
  u: Float64Array; r: Float64Array; p: Float64Array;
}

let W: Exports | null = null, F = new Float64Array(0), I = new Int32Array(0);
let owner: KernelJob | null = null, ver = -1;
/** 各数组在内存里的字节偏移，次序同 run() 的后 12 个参数 */
let at: number[] = [];

export async function initKernel(): Promise<boolean> {
  if (W) return true;
  try {
    const b = Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0));
    const { instance } = await WebAssembly.instantiate(b, { env: { abort() { throw new Error('kernel'); } } });
    W = instance.exports as unknown as Exports;
  } catch { W = null; }
  return !!W;
}
export const kernelReady = (): boolean => !!W;
/** 测试用：关掉 WASM，走 JS */
export function dropKernel(): void { W = null; owner = null; }

function load(J: KernelJob): void {
  const { n, m, nj } = J, np = (nj + 1) >> 1;
  if (owner !== J || ver !== J.ver) {
    let q = (W!.base() + 15) & ~15;
    const take = (bytes: number): number => { const o = q; q += (bytes + 15) & ~15; return o; };
    at = [take(np * 320), take(np * 16), take(n * 288), take(n * 24), take(n * 4), take(m * m * 8), take(n * 48 + 48), take(n * 48), take(n * 48), take(n * 48 + 48), take(n * 48 + 48), take(m * 8), take(m * 8)];
    const mem = W!.memory;
    if (q > mem.buffer.byteLength) mem.grow(Math.ceil((q - mem.buffer.byteLength) / 65536));
    if (F.buffer !== mem.buffer) { F = new Float64Array(mem.buffer); I = new Int32Array(mem.buffer); }
    const [d, idx, D, X, agg, C, u, , , p] = at;
    // 连接两条一组交错；凑不满的一条、接地的一端都指向末尾那个永远为零的空节点
    if (nj & 1) F.fill(0, (d >> 3) + (np - 1) * 40, (d >> 3) + np * 40);
    I.fill(n * 48, idx >> 2, (idx >> 2) + np * 4);
    for (let j = 0, s = 0; j < nj; j++, s += J.stride) {
      const o = (d >> 3) + (j >> 1) * 40 + (j & 1), k = (idx >> 2) + j * 2;
      for (let i = 0; i < 20; i++) F[o + i * 2] = J.jd[s + i];
      I[k] = J.ja[j] * 48; if (J.jb[j] >= 0) I[k + 1] = J.jb[j] * 48;
    }
    for (let i = 0, s = 0, o = D >> 3; i < n; i++, s += 36, o += 36) for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) F[o + b * 6 + a] = J.diag[s + a * 6 + b];
    F.set(J.off, X >> 3); F.set(J.inv, C >> 3);
    for (let i = 0; i < n; i++) I[(agg >> 2) + i] = J.agg[i] * 48;
    F.fill(0, (u >> 3) + n * 6, (u >> 3) + n * 6 + 6); F.fill(0, (p >> 3) + n * 6, (p >> 3) + n * 6 + 6);
    owner = J; ver = J.ver;
  }
  F.set(J.u, at[6] >> 3); F.set(J.r, at[7] >> 3); F.set(J.p, at[9] >> 3);
}
const copy = (o: number, a: Float64Array): void => { a.set(F.subarray(o >> 3, (o >> 3) + a.length)); };

/** J.r 里放外荷载，返回 r·z；J.r、J.p 就位 */
export function kernelStart(J: KernelJob): number {
  load(J);
  W!.start(J.n, (J.nj + 1) >> 1, J.m, ...at);
  copy(at[7], J.r); copy(at[9], J.p);
  return W!.rz.value as number;
}
export function kernelRun(J: KernelJob, k: number, rz: number, iter: number, cap: number, stop: number): { done: boolean; rz: number; iter: number } {
  load(J);
  const done = W!.run(k, J.n, (J.nj + 1) >> 1, J.m, rz, iter, cap, stop, ...at) === 1;
  copy(at[6], J.u); copy(at[7], J.r); copy(at[9], J.p);
  return { done, rz: W!.rz.value as number, iter: W!.iter.value as number };
}
