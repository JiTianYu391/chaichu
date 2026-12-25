/**
 * 承重求解器：刚体弹簧网络（Rigid Body Spring Network）。
 *
 * 每个构件是一个 6 自由度刚体（3 平动 + 3 转动），所有柔度集中在连接上。
 * 每个连接按截面给出轴向、剪切、弯曲、扭转刚度。给定重力和外荷载后求解
 *     K · u = f
 * 得到每个连接真实的轴力 / 剪力 / 弯矩，再换算成应力与强度比较。
 *
 * 线性方程组用预条件共轭梯度（PCG）求解：块 Jacobi + 按楼层聚合的粗网格修正。
 * 支持热启动与分帧迭代，所以结构变化后可以在几帧内重新分配荷载而不卡顿。
 *
 * 本文件不依赖渲染与物理引擎，可单独测试。
 */
import { type KernelJob, kernelReady, kernelRun, kernelStart } from './kernel';
import type { V3 } from '../core/math';

export const G = 9.81;

export interface LoadNode {
  /** 质心世界坐标 */
  pos: V3;
  mass: number;
  /** 附加外力（冲击、压在上面的废墟），N */
  ext: V3;
}

export interface LoadJoint {
  /** 节点下标；b = -1 表示地基 */
  a: number;
  b: number;
  p: V3;
  /** 接触面法线（单位向量）与两个切向 */
  n: V3;
  t1: V3;
  t2: V3;
  /** 接触面沿 t1 / t2 的尺寸 */
  w: number;
  h: number;
  E: number;
  fc: number;
  ft: number;
  fv: number;
  /** 0..1 有效截面系数（连接损伤 × 构件损伤） */
  eff: number;
  /** 传力长度，决定刚度 */
  L: number;
  /** 刚度折减（非承重填充墙用小值） */
  k: number;
  /** 抗弯刚度系数：1 = 固结，接近 0 = 铰接（楼板简支在梁上） */
  bend: number;
}

export type StressMode = 'compression' | 'tension' | 'shear';

export interface JointStress {
  /** 轴力，拉为正 */
  N: number;
  V: number;
  M: number;
  /** 利用率 = 应力 / 强度，>1 即超载 */
  util: number;
  mode: StressMode;
}

/** 就地 Cholesky 分解（行主序，n×n），失败的主元用大数替代以保证稳健 */
function cholesky(A: Float64Array, n: number): void {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j];
    for (let k = 0; k < j; k++) d -= A[j * n + k] * A[j * n + k];
    const piv = d > 1e-9 ? Math.sqrt(d) : 1e30;
    A[j * n + j] = piv;
    for (let i = j + 1; i < n; i++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = s / piv;
    }
  }
}

/** 由 Cholesky 因子求显式逆矩阵（对称），后续每次迭代只需一次矩阵乘。单位向量前 c 个分量的前代恒为零，直接跳过 */
const inv = { n: 0, U: new Float64Array(0), x: new Float64Array(0) };
function invertFromChol(L: Float64Array, n: number, out: Float64Array): void {
  if (inv.n < n) { inv.n = n; inv.U = new Float64Array(n * n); inv.x = new Float64Array(n); }
  const { U, x } = inv;
  for (let i = 0; i < n; i++) for (let k = i; k < n; k++) U[i * n + k] = L[k * n + i]; // 转置一份，回代时顺着内存读
  for (let c = 0; c < n; c++) {
    for (let i = 0; i < c; i++) x[i] = 0;
    for (let i = c, q = c * n; i < n; i++, q += n) {
      let s = i === c ? 1 : 0;
      for (let k = c; k < i; k++) s -= L[q + k] * x[k];
      x[i] = s / L[q + i];
    }
    for (let i = n - 1, q = i * n; i >= 0; i--, q -= n) {
      let s = x[i];
      for (let k = i + 1; k < n; k++) s -= U[q + k] * x[k];
      x[i] = s / U[q + i];
    }
    for (let r = 0, q = c; r < n; r++, q += n) out[q] = x[r];
  }
}

/** 四路累加的点积，次序与 WASM 内核相同，两边结果才逐位一致。长度是 6 的倍数，末尾可能剩两个 */
function dot(a: Float64Array, b: Float64Array): number {
  const N = a.length;
  let s0 = 0, s1 = 0, t0 = 0, t1 = 0, i = 0;
  for (; i + 4 <= N; i += 4) { s0 += a[i] * b[i]; s1 += a[i + 1] * b[i + 1]; t0 += a[i + 2] * b[i + 2]; t1 += a[i + 3] * b[i + 3]; }
  if (i < N) { s0 += a[i] * b[i]; s1 += a[i + 1] * b[i + 1]; }
  return (s0 + t0) + (s1 + t1);
}

const STRIDE = 24;

export class LoadSystem {
  readonly n: number;
  readonly nj: number;
  /** 位移解（平动 + 转动） */
  readonly u: Float64Array;
  /** 上一次收敛所用迭代数，供性能观察 */
  lastIterations = 0;
  converged = false;
  /** 沿 -Y 的重力；空中刚体的荷载全部写在 ext 里，设为 0 */
  gravity = G;

  private f: Float64Array;
  private r: Float64Array;
  private z: Float64Array;
  private p: Float64Array;
  private Ap: Float64Array;
  private ja: Int32Array;
  private jb: Int32Array;
  /** 每连接：n t1 t2 ra rb kn ks kb1 kb2 kt … */
  private jd: Float64Array;
  private diag: Float64Array;
  private agg: Int32Array;
  private nAgg = 0;
  private aggC: Float64Array;
  private off: Float64Array;
  private Ac: Float64Array;
  private AcInv: Float64Array;
  private blk = new Float64Array(36);
  private rc: Float64Array;
  private zc: Float64Array;
  private rz = 0;
  private fnorm = 1;
  private iter = 0;
  private started = false;
  private tmp = new Float64Array(6);

  constructor(readonly nodes: LoadNode[], readonly joints: LoadJoint[], warm?: Float64Array) {
    const n = (this.n = nodes.length);
    const nj = (this.nj = joints.length);
    const N = n * 6;
    this.u = warm && warm.length === N ? warm : new Float64Array(N);
    this.f = new Float64Array(N);
    this.r = new Float64Array(N);
    this.z = new Float64Array(N);
    this.p = new Float64Array(N);
    this.Ap = new Float64Array(N);
    this.ja = new Int32Array(nj);
    this.jb = new Int32Array(nj);
    this.jd = new Float64Array(nj * STRIDE);
    this.diag = new Float64Array(n * 36);
    for (let j = 0; j < nj; j++) {
      const J = joints[j];
      this.ja[j] = J.a;
      this.jb[j] = J.b;
      const o = j * STRIDE;
      const d = this.jd;
      const ca = nodes[J.a].pos;
      d[o] = J.n.x; d[o + 1] = J.n.y; d[o + 2] = J.n.z;
      d[o + 3] = J.t1.x; d[o + 4] = J.t1.y; d[o + 5] = J.t1.z;
      d[o + 6] = J.t2.x; d[o + 7] = J.t2.y; d[o + 8] = J.t2.z;
      d[o + 9] = J.p.x - ca.x; d[o + 10] = J.p.y - ca.y; d[o + 11] = J.p.z - ca.z;
      if (J.b >= 0) {
        const cb = nodes[J.b].pos;
        d[o + 12] = J.p.x - cb.x; d[o + 13] = J.p.y - cb.y; d[o + 14] = J.p.z - cb.z;
      }
    }
    this.agg = new Int32Array(n);
    this.buildAggregates();
    this.aggC = this.computeAggCenters();
    this.off = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = nodes[i].pos, g = this.agg[i] * 3;
      this.off[i * 3] = p.x - this.aggC[g];
      this.off[i * 3 + 1] = p.y - this.aggC[g + 1];
      this.off[i * 3 + 2] = p.z - this.aggC[g + 2];
    }
    const m = this.nAgg * 6;
    this.Ac = new Float64Array(m * m);
    this.AcInv = new Float64Array(m * m);
    this.rc = new Float64Array(m);
    this.zc = new Float64Array(m);
    this.refreshStiffness();
  }

  /** 按高度分层、水平方向二分，形成粗网格的刚体聚合块 */
  private buildAggregates(): void {
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const nd of this.nodes) {
      y0 = Math.min(y0, nd.pos.y); y1 = Math.max(y1, nd.pos.y);
      x0 = Math.min(x0, nd.pos.x); x1 = Math.max(x1, nd.pos.x);
      z0 = Math.min(z0, nd.pos.z); z1 = Math.max(z1, nd.pos.z);
    }
    const H = Math.max(0.1, y1 - y0);
    const ny = Math.max(1, Math.min(12, Math.round(H / 3)));
    // 粗网格保持在十来块以内：高层只按楼层分，矮而宽的再做水平二分
    const nx = ny <= 5 && x1 - x0 > 8 && this.n > 24 ? 2 : 1;
    const nz = ny <= 3 && z1 - z0 > 8 && this.n > 24 ? 2 : 1;
    const map = new Map<number, number>();
    for (let i = 0; i < this.n; i++) {
      const p = this.nodes[i].pos;
      const iy = Math.min(ny - 1, Math.floor(((p.y - y0) / H) * ny));
      const ix = nx === 1 ? 0 : p.x > (x0 + x1) / 2 ? 1 : 0;
      const iz = nz === 1 ? 0 : p.z > (z0 + z1) / 2 ? 1 : 0;
      const key = iy * 4 + ix * 2 + iz;
      let g = map.get(key);
      if (g === undefined) { g = map.size; map.set(key, g); }
      this.agg[i] = g;
    }
    this.nAgg = Math.max(1, map.size);
  }

  private computeAggCenters(): Float64Array {
    const c = new Float64Array(this.nAgg * 3);
    const cnt = new Float64Array(this.nAgg);
    for (let i = 0; i < this.n; i++) {
      const g = this.agg[i];
      const p = this.nodes[i].pos;
      c[g * 3] += p.x; c[g * 3 + 1] += p.y; c[g * 3 + 2] += p.z;
      cnt[g]++;
    }
    for (let g = 0; g < this.nAgg; g++) {
      const k = 1 / Math.max(1, cnt[g]);
      c[g * 3] *= k; c[g * 3 + 1] *= k; c[g * 3 + 2] *= k;
    }
    return c;
  }

  /** 损伤改变截面后调用：更新刚度、预条件器，并从当前解热启动 */
  refreshStiffness(): void {
    const d = this.jd;
    this.diag.fill(0);
    this.Ac.fill(0);
    const m = this.nAgg * 6;
    for (let j = 0; j < this.nj; j++) {
      const J = this.joints[j];
      const o = j * STRIDE;
      const eff = Math.max(1e-3, J.eff);
      const A = J.w * J.h * eff;
      const L = Math.max(0.5, J.L);
      const Ek = J.E * J.k;
      const I1 = (J.w * J.h * J.h * J.h * eff) / 12; // 绕 t1（截面高度沿 t2）
      const I2 = (J.h * J.w * J.w * J.w * eff) / 12; // 绕 t2
      d[o + 15] = (Ek * A) / L;
      d[o + 16] = (0.4 * Ek * A) / L;
      d[o + 17] = (Ek * I1 * J.bend) / L;
      d[o + 18] = (Ek * I2 * J.bend) / L;
      d[o + 19] = (0.4 * Ek * (I1 + I2) * J.bend) / L;
      this.addBlock(j, this.ja[j], o + 9);
      if (this.jb[j] >= 0) this.addBlock(j, this.jb[j], o + 12);
      this.addCoarse(j, m);
    }
    for (let i = 0; i < this.n; i++) {
      const o = i * 36;
      let mx = 0;
      for (let k = 0; k < 6; k++) mx = Math.max(mx, this.diag[o + k * 7]);
      for (let k = 0; k < 6; k++) this.diag[o + k * 7] += 1e-9 * mx + 1e-6;
      const B = this.diag.subarray(o, o + 36);
      cholesky(B, 6);
      invertFromChol(B, 6, this.blk);
      B.set(this.blk);
    }
    let mx = 0;
    for (let k = 0; k < m; k++) mx = Math.max(mx, this.Ac[k * m + k]);
    for (let k = 0; k < m; k++) this.Ac[k * m + k] += 1e-9 * mx + 1e-6;
    cholesky(this.Ac, m);
    invertFromChol(this.Ac, m, this.AcInv);
    this.ver++;
    this.started = false;
    this.converged = false;
  }

  /** 对单位位移 e_c 求该连接对节点的恢复力，累加到 6×6 对角块 */
  private addBlock(j: number, node: number, ro: number): void {
    const d = this.jd;
    const o = j * STRIDE;
    const rx = d[ro], ry = d[ro + 1], rz = d[ro + 2];
    const base = node * 36;
    const e = this.tmp;
    for (let c = 0; c < 6; c++) {
      e.fill(0);
      e[c] = 1;
      const dx = e[0] + e[4] * rz - e[5] * ry;
      const dy = e[1] + e[5] * rx - e[3] * rz;
      const dz = e[2] + e[3] * ry - e[4] * rx;
      const F = this.localForce(o, dx, dy, dz, e[3], e[4], e[5]);
      this.diag[base + c] += F[0];
      this.diag[base + 6 + c] += F[1];
      this.diag[base + 12 + c] += F[2];
      this.diag[base + 18 + c] += ry * F[2] - rz * F[1] + F[3];
      this.diag[base + 24 + c] += rz * F[0] - rx * F[2] + F[4];
      this.diag[base + 30 + c] += rx * F[1] - ry * F[0] + F[5];
    }
  }

  private lf = new Float64Array(6);
  private localForce(o: number, dx: number, dy: number, dz: number, px: number, py: number, pz: number): Float64Array {
    const d = this.jd;
    const nx = d[o], ny = d[o + 1], nz = d[o + 2];
    const ax = d[o + 3], ay = d[o + 4], az = d[o + 5];
    const bx = d[o + 6], by = d[o + 7], bz = d[o + 8];
    const kn = d[o + 15], ks = d[o + 16];
    const dn = (dx * nx + dy * ny + dz * nz) * (kn - ks);
    const m1 = (px * ax + py * ay + pz * az) * d[o + 17];
    const m2 = (px * bx + py * by + pz * bz) * d[o + 18];
    const mt = (px * nx + py * ny + pz * nz) * d[o + 19];
    const F = this.lf;
    F[0] = ks * dx + dn * nx;
    F[1] = ks * dy + dn * ny;
    F[2] = ks * dz + dn * nz;
    F[3] = m1 * ax + m2 * bx + mt * nx;
    F[4] = m1 * ay + m2 * by + mt * ny;
    F[5] = m1 * az + m2 * bz + mt * nz;
    return F;
  }

  private addCoarse(j: number, m: number): void {
    const ga = this.agg[this.ja[j]];
    const gb = this.jb[j] >= 0 ? this.agg[this.jb[j]] : -1;
    if (ga === gb) return; // 同一聚合块内没有相对运动
    const p = this.joints[j].p;
    const o = j * STRIDE;
    const c = this.aggC;
    const sides: [number, number][] = [[ga, -1]];
    if (gb >= 0) sides.push([gb, 1]);
    const e = this.tmp;
    for (const [gc, sc] of sides) {
      const rx = p.x - c[gc * 3], ry = p.y - c[gc * 3 + 1], rz = p.z - c[gc * 3 + 2];
      for (let k = 0; k < 6; k++) {
        e.fill(0);
        e[k] = sc;
        const F = this.localForce(
          o,
          e[0] + e[4] * rz - e[5] * ry,
          e[1] + e[5] * rx - e[3] * rz,
          e[2] + e[3] * ry - e[4] * rx,
          e[3], e[4], e[5],
        );
        for (const [gr, sr] of sides) {
          const qx = p.x - c[gr * 3], qy = p.y - c[gr * 3 + 1], qz = p.z - c[gr * 3 + 2];
          const col = gc * 6 + k;
          const row = gr * 6;
          this.Ac[row * m + col] += sr * F[0];
          this.Ac[(row + 1) * m + col] += sr * F[1];
          this.Ac[(row + 2) * m + col] += sr * F[2];
          this.Ac[(row + 3) * m + col] += sr * (qy * F[2] - qz * F[1] + F[3]);
          this.Ac[(row + 4) * m + col] += sr * (qz * F[0] - qx * F[2] + F[4]);
          this.Ac[(row + 5) * m + col] += sr * (qx * F[1] - qy * F[0] + F[5]);
        }
      }
    }
  }

  private matvec(x: Float64Array, y: Float64Array): void {
    y.fill(0);
    const d = this.jd, ja = this.ja, jb = this.jb;
    for (let j = 0, o = 0; j < this.nj; j++, o += STRIDE) {
      const a = ja[j] * 6;
      const b = jb[j] * 6;
      const ax = d[o + 9], ay = d[o + 10], az = d[o + 11];
      let px = -x[a + 3], py = -x[a + 4], pz = -x[a + 5];
      let dx = -x[a] + py * az - pz * ay;
      let dy = -x[a + 1] + pz * ax - px * az;
      let dz = -x[a + 2] + px * ay - py * ax;
      let bx = 0, by = 0, bz = 0;
      if (b >= 0) {
        bx = d[o + 12]; by = d[o + 13]; bz = d[o + 14];
        const tx = x[b + 3], ty = x[b + 4], tz = x[b + 5];
        dx += x[b] + ty * bz - tz * by;
        dy += x[b + 1] + tz * bx - tx * bz;
        dz += x[b + 2] + tx * by - ty * bx;
        px += tx; py += ty; pz += tz;
      }
      const nx = d[o], ny = d[o + 1], nz = d[o + 2];
      const ux = d[o + 3], uy = d[o + 4], uz = d[o + 5];
      const vx = d[o + 6], vy = d[o + 7], vz = d[o + 8];
      const ks = d[o + 16];
      const dn = (dx * nx + dy * ny + dz * nz) * (d[o + 15] - ks);
      const fx = ks * dx + dn * nx, fy = ks * dy + dn * ny, fz = ks * dz + dn * nz;
      const m1 = (px * ux + py * uy + pz * uz) * d[o + 17];
      const m2 = (px * vx + py * vy + pz * vz) * d[o + 18];
      const mt = (px * nx + py * ny + pz * nz) * d[o + 19];
      const mx = m1 * ux + m2 * vx + mt * nx;
      const my = m1 * uy + m2 * vy + mt * ny;
      const mz = m1 * uz + m2 * vz + mt * nz;
      y[a] -= fx; y[a + 1] -= fy; y[a + 2] -= fz;
      y[a + 3] -= ay * fz - az * fy + mx;
      y[a + 4] -= az * fx - ax * fz + my;
      y[a + 5] -= ax * fy - ay * fx + mz;
      if (b >= 0) {
        y[b] += fx; y[b + 1] += fy; y[b + 2] += fz;
        y[b + 3] += by * fz - bz * fy + mx;
        y[b + 4] += bz * fx - bx * fz + my;
        y[b + 5] += bx * fy - by * fx + mz;
      }
    }
  }

  private precond(): void {
    const { r, z, rc, zc, agg } = this;
    const D = this.diag, X = this.off;
    for (let i = 0, o = 0, q = 0; i < this.n; i++, o += 6, q += 36) {
      const a = r[o], b = r[o + 1], c = r[o + 2], d = r[o + 3], e = r[o + 4], f = r[o + 5];
      z[o] = D[q] * a + D[q + 1] * b + D[q + 2] * c + D[q + 3] * d + D[q + 4] * e + D[q + 5] * f;
      z[o + 1] = D[q + 6] * a + D[q + 7] * b + D[q + 8] * c + D[q + 9] * d + D[q + 10] * e + D[q + 11] * f;
      z[o + 2] = D[q + 12] * a + D[q + 13] * b + D[q + 14] * c + D[q + 15] * d + D[q + 16] * e + D[q + 17] * f;
      z[o + 3] = D[q + 18] * a + D[q + 19] * b + D[q + 20] * c + D[q + 21] * d + D[q + 22] * e + D[q + 23] * f;
      z[o + 4] = D[q + 24] * a + D[q + 25] * b + D[q + 26] * c + D[q + 27] * d + D[q + 28] * e + D[q + 29] * f;
      z[o + 5] = D[q + 30] * a + D[q + 31] * b + D[q + 32] * c + D[q + 33] * d + D[q + 34] * e + D[q + 35] * f;
    }
    const m = this.nAgg * 6;
    rc.fill(0);
    for (let i = 0; i < this.n; i++) {
      const g = agg[i], o = i * 6, q = g * 6;
      const lx = X[i * 3], ly = X[i * 3 + 1], lz = X[i * 3 + 2];
      const fx = r[o], fy = r[o + 1], fz = r[o + 2];
      rc[q] += fx; rc[q + 1] += fy; rc[q + 2] += fz;
      rc[q + 3] += r[o + 3] + ly * fz - lz * fy;
      rc[q + 4] += r[o + 4] + lz * fx - lx * fz;
      rc[q + 5] += r[o + 5] + lx * fy - ly * fx;
    }
    const C = this.AcInv;
    zc.fill(0);
    for (let b = 0, q = 0; b < m; b++, q += m) {
      const v = rc[b];
      for (let a = 0; a < m; a++) zc[a] += C[q + a] * v;
    }
    for (let i = 0; i < this.n; i++) {
      const g = agg[i], o = i * 6, q = g * 6;
      const lx = X[i * 3], ly = X[i * 3 + 1], lz = X[i * 3 + 2];
      const tx = zc[q + 3], ty = zc[q + 4], tz = zc[q + 5];
      z[o] += zc[q] + ty * lz - tz * ly;
      z[o + 1] += zc[q + 1] + tz * lx - tx * lz;
      z[o + 2] += zc[q + 2] + tx * ly - ty * lx;
      z[o + 3] += tx; z[o + 4] += ty; z[o + 5] += tz;
    }
  }

  private kj: KernelJob | null = null;
  private ver = 0;
  private job(): KernelJob {
    const J = (this.kj ??= { n: this.n, nj: this.nj, m: this.nAgg * 6, ver: 0, ja: this.ja, jb: this.jb, jd: this.jd, stride: STRIDE, diag: this.diag, off: this.off, agg: this.agg, inv: this.AcInv, u: this.u, r: this.r, p: this.p });
    J.ver = this.ver;
    return J;
  }

  /** 外荷载变化后调用 */
  restart(): void {
    this.started = false;
    this.converged = false;
  }

  private begin(): void {
    const { f, r, u, p, z } = this;
    let fn = 0;
    for (let i = 0; i < this.n; i++) {
      const nd = this.nodes[i];
      const o = i * 6;
      f[o] = nd.ext.x;
      f[o + 1] = nd.ext.y - nd.mass * this.gravity;
      f[o + 2] = nd.ext.z;
      f[o + 3] = f[o + 4] = f[o + 5] = 0;
      fn += f[o] * f[o] + f[o + 1] * f[o + 1] + f[o + 2] * f[o + 2];
    }
    this.fnorm = Math.sqrt(fn) || 1;
    if (kernelReady()) { r.set(f); this.rz = kernelStart(this.job()); }
    else {
      this.matvec(u, this.Ap);
      for (let i = 0; i < r.length; i++) r[i] = f[i] - this.Ap[i];
      this.precond();
      p.set(z);
      this.rz = dot(r, z);
    }
    this.iter = 0;
    this.started = true;
  }

  residual(): number {
    return Math.sqrt(dot(this.r, this.r)) / this.fnorm;
  }

  /** 最多迭代 k 次；收敛返回 true。迭代次数固定（与机器快慢无关），因此结果可复现 */
  iterate(k: number, tol = 1e-3): boolean {
    if (this.n === 0) return (this.converged = true);
    if (!this.started) this.begin();
    if (this.converged) return true;
    const { r, z, p, Ap, u } = this;
    const N = r.length;
    if (this.residual() < tol) { this.lastIterations = this.iter; return (this.converged = true); }
    const stop = (tol * this.fnorm) ** 2;
    if (kernelReady()) {
      const o = kernelRun(this.job(), k, this.rz, this.iter, 3000, stop);
      this.rz = o.rz; this.iter = this.lastIterations = o.iter;
      return (this.converged = o.done);
    }
    for (let it = 0; it < k; it++) {
      this.matvec(p, Ap);
      const pAp = dot(p, Ap);
      if (!(pAp > 1e-30)) { this.converged = true; break; }
      const alpha = this.rz / pAp;
      for (let i = 0; i < N; i++) {
        u[i] += alpha * p[i];
        r[i] -= alpha * Ap[i];
      }
      this.iter++;
      if (dot(r, r) < stop || this.iter > 3000) { this.converged = true; break; }
      this.precond();
      const rz = dot(r, z);
      const beta = rz / this.rz;
      this.rz = rz;
      for (let i = 0; i < N; i++) p[i] = z[i] + beta * p[i];
    }
    this.lastIterations = this.iter;
    return this.converged;
  }

  solve(tol = 1e-5): void {
    this.iterate(100000, tol);
  }

  /** 连接 j 的内力与利用率 */
  stress(j: number, out?: JointStress): JointStress {
    const J = this.joints[j];
    const d = this.jd;
    const o = j * STRIDE;
    const x = this.u;
    const a = this.ja[j] * 6;
    const b = this.jb[j] * 6;
    const ax = d[o + 9], ay = d[o + 10], az = d[o + 11];
    let px = -x[a + 3], py = -x[a + 4], pz = -x[a + 5];
    let dx = -x[a] + py * az - pz * ay;
    let dy = -x[a + 1] + pz * ax - px * az;
    let dz = -x[a + 2] + px * ay - py * ax;
    if (b >= 0) {
      const bx = d[o + 12], by = d[o + 13], bz = d[o + 14];
      const tx = x[b + 3], ty = x[b + 4], tz = x[b + 5];
      dx += x[b] + ty * bz - tz * by;
      dy += x[b + 1] + tz * bx - tx * bz;
      dz += x[b + 2] + tx * by - ty * bx;
      px += tx; py += ty; pz += tz;
    }
    // n 指向 a → b；b 相对 a 沿 n 远离为受拉
    const N = (dx * J.n.x + dy * J.n.y + dz * J.n.z) * d[o + 15];
    const v1 = (dx * J.t1.x + dy * J.t1.y + dz * J.t1.z) * d[o + 16];
    const v2 = (dx * J.t2.x + dy * J.t2.y + dz * J.t2.z) * d[o + 16];
    const M1 = (px * J.t1.x + py * J.t1.y + pz * J.t1.z) * d[o + 17];
    const M2 = (px * J.t2.x + py * J.t2.y + pz * J.t2.z) * d[o + 18];
    const eff = Math.max(1e-3, J.eff);
    const A = J.w * J.h * eff;
    const S1 = (J.w * J.h * J.h * eff) / 6;
    const S2 = (J.h * J.w * J.w * eff) / 6;
    const sN = N / A;
    const sB = Math.abs(M1) / S1 + Math.abs(M2) / S2;
    const V = Math.hypot(v1, v2);
    const ten = Math.max(0, sN + sB) / J.ft;
    const com = Math.max(0, sB - sN) / J.fc;
    // 受压面的摩擦会帮助抗剪
    const she = V / A / (J.fv + 0.5 * Math.max(0, -sN));
    const res = out ?? { N: 0, V: 0, M: 0, util: 0, mode: 'compression' as StressMode };
    res.N = N;
    res.V = V;
    res.M = Math.hypot(M1, M2);
    if (com >= ten && com >= she) { res.util = com; res.mode = 'compression'; }
    else if (ten >= she) { res.util = ten; res.mode = 'tension'; }
    else { res.util = she; res.mode = 'shear'; }
    return res;
  }

  /** 传到地基的竖向反力合计（N，向上为正），用于校验平衡 */
  groundReaction(): number {
    let sum = 0;
    const d = this.jd;
    for (let j = 0; j < this.nj; j++) {
      if (this.jb[j] >= 0) continue;
      const o = j * STRIDE;
      const a = this.ja[j] * 6;
      const x = this.u;
      const ax = d[o + 9], ay = d[o + 10], az = d[o + 11];
      const px = -x[a + 3], py = -x[a + 4], pz = -x[a + 5];
      const F = this.localForce(
        o,
        -x[a] + py * az - pz * ay,
        -x[a + 1] + pz * ax - px * az,
        -x[a + 2] + px * ay - py * ax,
        px, py, pz,
      );
      sum += F[1];
    }
    return sum;
  }
}
