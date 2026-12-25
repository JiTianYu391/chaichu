// 承重求解的共轭梯度内核（AssemblyScript，编译：npm run kernel → src/sim/kernelWasm.ts）。
// 每次把两条连接打包进一个 f64x2 一起算，写回仍按原来的先后次序，
// 点积分四路累加——与 loadSystem.ts 里的 JS 版逐位一致，只是快。

/** 每条连接 20 个量，两条一组交错存放 */
const F: usize = 20;
export function base(): usize { return __heap_base; }

@inline function at(p: usize, i: usize): v128 { return v128.load(p + (i << 4)); }
@inline function pick(x: usize, a: usize, b: usize, i: usize): v128 { return v128.load64_lane(x + b + (i << 3), v128.load64_zero(x + a + (i << 3)), 1); }
@inline function mul(a: v128, b: v128): v128 { return f64x2.mul(a, b); }
@inline function add(a: v128, b: v128): v128 { return f64x2.add(a, b); }
@inline function sub(a: v128, b: v128): v128 { return f64x2.sub(a, b); }
@inline function lo(a: v128, b: v128): v128 { return i64x2.shuffle(a, b, 0, 2); }
@inline function hi(a: v128, b: v128): v128 { return i64x2.shuffle(a, b, 1, 3); }
@inline function acc(y: usize, a: v128, b: v128, c: v128): void { v128.store(y, add(v128.load(y), a)); v128.store(y + 16, add(v128.load(y + 16), b)); v128.store(y + 32, add(v128.load(y + 32), c)); }
@inline function dec(y: usize, a: v128, b: v128, c: v128): void { v128.store(y, sub(v128.load(y), a)); v128.store(y + 16, sub(v128.load(y + 16), b)); v128.store(y + 32, sub(v128.load(y + 32), c)); }

/** idx：每条连接两个 i32，节点的字节偏移（接地的一端指向末尾的空节点） */
function matvec(np: i32, n: i32, d: usize, idx: usize, x: usize, y: usize): void {
  memory.fill(y, 0, ((n + 1) * 48) as usize);
  for (let k = 0; k < np; k++) {
    const a0 = load<u32>(idx) as usize, b0 = load<u32>(idx, 4) as usize, a1 = load<u32>(idx, 8) as usize, b1 = load<u32>(idx, 12) as usize; idx += 16;
    const ax = at(d, 9), ay = at(d, 10), az = at(d, 11), bx = at(d, 12), by = at(d, 13), bz = at(d, 14);
    let px = f64x2.neg(pick(x, a0, a1, 3)), py = f64x2.neg(pick(x, a0, a1, 4)), pz = f64x2.neg(pick(x, a0, a1, 5));
    let dx = sub(add(f64x2.neg(pick(x, a0, a1, 0)), mul(py, az)), mul(pz, ay));
    let dy = sub(add(f64x2.neg(pick(x, a0, a1, 1)), mul(pz, ax)), mul(px, az));
    let dz = sub(add(f64x2.neg(pick(x, a0, a1, 2)), mul(px, ay)), mul(py, ax));
    const tx = pick(x, b0, b1, 3), ty = pick(x, b0, b1, 4), tz = pick(x, b0, b1, 5);
    dx = add(dx, sub(add(pick(x, b0, b1, 0), mul(ty, bz)), mul(tz, by)));
    dy = add(dy, sub(add(pick(x, b0, b1, 1), mul(tz, bx)), mul(tx, bz)));
    dz = add(dz, sub(add(pick(x, b0, b1, 2), mul(tx, by)), mul(ty, bx)));
    px = add(px, tx); py = add(py, ty); pz = add(pz, tz);
    const nx = at(d, 0), ny = at(d, 1), nz = at(d, 2), ux = at(d, 3), uy = at(d, 4), uz = at(d, 5), vx = at(d, 6), vy = at(d, 7), vz = at(d, 8), ks = at(d, 16);
    const dn = mul(add(add(mul(dx, nx), mul(dy, ny)), mul(dz, nz)), sub(at(d, 15), ks));
    const fx = add(mul(ks, dx), mul(dn, nx)), fy = add(mul(ks, dy), mul(dn, ny)), fz = add(mul(ks, dz), mul(dn, nz));
    const m1 = mul(add(add(mul(px, ux), mul(py, uy)), mul(pz, uz)), at(d, 17)), m2 = mul(add(add(mul(px, vx), mul(py, vy)), mul(pz, vz)), at(d, 18)), mt = mul(add(add(mul(px, nx), mul(py, ny)), mul(pz, nz)), at(d, 19));
    const mx = add(add(mul(m1, ux), mul(m2, vx)), mul(mt, nx)), my = add(add(mul(m1, uy), mul(m2, vy)), mul(mt, ny)), mz = add(add(mul(m1, uz), mul(m2, vz)), mul(mt, nz));
    const a3 = add(sub(mul(ay, fz), mul(az, fy)), mx), a4 = add(sub(mul(az, fx), mul(ax, fz)), my), a5 = add(sub(mul(ax, fy), mul(ay, fx)), mz);
    const b3 = add(sub(mul(by, fz), mul(bz, fy)), mx), b4 = add(sub(mul(bz, fx), mul(bx, fz)), my), b5 = add(sub(mul(bx, fy), mul(by, fx)), mz);
    dec(y + a0, lo(fx, fy), lo(fz, a3), lo(a4, a5)); acc(y + b0, lo(fx, fy), lo(fz, b3), lo(b4, b5));
    dec(y + a1, hi(fx, fy), hi(fz, a3), hi(a4, a5)); acc(y + b1, hi(fx, fy), hi(fz, b3), hi(b4, b5));
    d += F << 4;
  }
}

/** z = 对角块⁻¹ r + 粗网格修正；顺手把 r·z 算好返回 */
function precond(n: i32, m: i32, D: usize, X: usize, agg: usize, C: usize, r: usize, z: usize, rc: usize, zc: usize): f64 {
  memory.fill(rc, 0, (m << 3) as usize);
  for (let i = 0, o = r, w = z, q = D; i < n; i++, o += 48, w += 48, q += 288) {
    let a = f64x2.splat(load<f64>(o)), s0 = mul(v128.load(q), a), s1 = mul(v128.load(q, 16), a), s2 = mul(v128.load(q, 32), a);
    a = f64x2.splat(load<f64>(o, 8)); s0 = add(s0, mul(v128.load(q, 48), a)); s1 = add(s1, mul(v128.load(q, 64), a)); s2 = add(s2, mul(v128.load(q, 80), a));
    a = f64x2.splat(load<f64>(o, 16)); s0 = add(s0, mul(v128.load(q, 96), a)); s1 = add(s1, mul(v128.load(q, 112), a)); s2 = add(s2, mul(v128.load(q, 128), a));
    a = f64x2.splat(load<f64>(o, 24)); s0 = add(s0, mul(v128.load(q, 144), a)); s1 = add(s1, mul(v128.load(q, 160), a)); s2 = add(s2, mul(v128.load(q, 176), a));
    a = f64x2.splat(load<f64>(o, 32)); s0 = add(s0, mul(v128.load(q, 192), a)); s1 = add(s1, mul(v128.load(q, 208), a)); s2 = add(s2, mul(v128.load(q, 224), a));
    a = f64x2.splat(load<f64>(o, 40)); s0 = add(s0, mul(v128.load(q, 240), a)); s1 = add(s1, mul(v128.load(q, 256), a)); s2 = add(s2, mul(v128.load(q, 272), a));
    v128.store(w, s0); v128.store(w, s1, 16); v128.store(w, s2, 32);
    const g = rc + (load<u32>(agg + (i << 2)) as usize), l = X + (i * 24) as usize, lx = load<f64>(l), ly = load<f64>(l, 8), lz = load<f64>(l, 16), fx = load<f64>(o), fy = load<f64>(o, 8), fz = load<f64>(o, 16);
    store<f64>(g, load<f64>(g) + fx); store<f64>(g, load<f64>(g, 8) + fy, 8); store<f64>(g, load<f64>(g, 16) + fz, 16);
    store<f64>(g, load<f64>(g, 24) + (load<f64>(o, 24) + ly * fz - lz * fy), 24); store<f64>(g, load<f64>(g, 32) + (load<f64>(o, 32) + lz * fx - lx * fz), 32); store<f64>(g, load<f64>(g, 40) + (load<f64>(o, 40) + lx * fy - ly * fx), 40);
  }
  // 粗网格逆阵对称：按列累加，等价于逐行点积
  memory.fill(zc, 0, (m << 3) as usize);
  const row = (m << 3) as usize;
  for (let b = 0; b < m; b += 6) {
    const c0 = C + (b as usize) * row, c1 = c0 + row, c2 = c1 + row, c3 = c2 + row, c4 = c3 + row, c5 = c4 + row, q = rc + (b << 3);
    const v0 = f64x2.splat(load<f64>(q)), v1 = f64x2.splat(load<f64>(q, 8)), v2 = f64x2.splat(load<f64>(q, 16)), v3 = f64x2.splat(load<f64>(q, 24)), v4 = f64x2.splat(load<f64>(q, 32)), v5 = f64x2.splat(load<f64>(q, 40));
    for (let a: usize = 0; a < row; a += 16) v128.store(zc + a, add(add(add(add(add(add(v128.load(zc + a), mul(v128.load(c0 + a), v0)), mul(v128.load(c1 + a), v1)), mul(v128.load(c2 + a), v2)), mul(v128.load(c3 + a), v3)), mul(v128.load(c4 + a), v4)), mul(v128.load(c5 + a), v5)));
  }
  for (let i = 0, w = z; i < n; i++, w += 48) {
    const g = zc + (load<u32>(agg + (i << 2)) as usize), l = X + (i * 24) as usize, lx = load<f64>(l), ly = load<f64>(l, 8), lz = load<f64>(l, 16), tx = load<f64>(g, 24), ty = load<f64>(g, 32), tz = load<f64>(g, 40);
    store<f64>(w, load<f64>(w) + (load<f64>(g) + ty * lz - tz * ly)); store<f64>(w, load<f64>(w, 8) + (load<f64>(g, 8) + tz * lx - tx * lz), 8); store<f64>(w, load<f64>(w, 16) + (load<f64>(g, 16) + tx * ly - ty * lx), 16);
    store<f64>(w, load<f64>(w, 24) + tx, 24); store<f64>(w, load<f64>(w, 32) + ty, 32); store<f64>(w, load<f64>(w, 40) + tz, 40);
  }
  return dot(n, r, z);
}
/** 四路累加的点积；长度为 6n，末尾不足四个的两个并进前两路 */
function dot(n: i32, a: usize, b: usize): f64 {
  let s = f64x2.splat(0), t = f64x2.splat(0); const e = a + (n * 48) as usize, f = e - 16;
  for (; a < f; a += 32, b += 32) { s = add(s, mul(v128.load(a), v128.load(b))); t = add(t, mul(v128.load(a, 16), v128.load(b, 16))); }
  if (a < e) s = add(s, mul(v128.load(a), v128.load(b)));
  s = add(s, t); return f64x2.extract_lane(s, 0) + f64x2.extract_lane(s, 1);
}

export let rz: f64 = 0;
export let iter: i32 = 0;
/** 起步：r 里先放外荷载 f，算 r = f − K·u、z = M⁻¹r、p = z */
export function start(n: i32, np: i32, m: i32, d: usize, idx: usize, D: usize, X: usize, agg: usize, C: usize, u: usize, r: usize, z: usize, p: usize, Ap: usize, rc: usize, zc: usize): void {
  matvec(np, n, d, idx, u, Ap); const N = (n * 48) as usize;
  for (let i: usize = 0; i < N; i += 16) v128.store(r + i, sub(v128.load(r + i), v128.load(Ap + i)));
  rz = precond(n, m, D, X, agg, C, r, z, rc, zc);
  memory.copy(p, z, N);
}
/** 最多迭代 k 次，收敛返回 1。stop：残差范数平方的门槛 */
export function run(k: i32, n: i32, np: i32, m: i32, rz0: f64, iter0: i32, cap: i32, stop: f64, d: usize, idx: usize, D: usize, X: usize, agg: usize, C: usize, u: usize, r: usize, z: usize, p: usize, Ap: usize, rc: usize, zc: usize): i32 {
  rz = rz0; iter = iter0; const N = (n * 48) as usize;
  for (let it = 0; it < k; it++) {
    matvec(np, n, d, idx, p, Ap);
    const pAp = dot(n, p, Ap);
    if (!(pAp > 1e-30)) return 1;
    const al = f64x2.splat(rz / pAp); let s = f64x2.splat(0), t = f64x2.splat(0), i: usize = 0;
    for (; i + 16 < N; i += 32) {
      v128.store(u + i, add(v128.load(u + i), mul(al, v128.load(p + i)))); v128.store(u + i, add(v128.load(u + i, 16), mul(al, v128.load(p + i, 16))), 16);
      const a = sub(v128.load(r + i), mul(al, v128.load(Ap + i))), b = sub(v128.load(r + i, 16), mul(al, v128.load(Ap + i, 16)));
      v128.store(r + i, a); v128.store(r + i, b, 16); s = add(s, mul(a, a)); t = add(t, mul(b, b));
    }
    if (i < N) { v128.store(u + i, add(v128.load(u + i), mul(al, v128.load(p + i)))); const a = sub(v128.load(r + i), mul(al, v128.load(Ap + i))); v128.store(r + i, a); s = add(s, mul(a, a)); }
    s = add(s, t); const rr = f64x2.extract_lane(s, 0) + f64x2.extract_lane(s, 1);
    iter++;
    if (rr < stop || iter > cap) return 1;
    const nz = precond(n, m, D, X, agg, C, r, z, rc, zc), be = f64x2.splat(nz / rz); rz = nz;
    for (i = 0; i < N; i += 16) v128.store(p + i, add(v128.load(z + i), mul(be, v128.load(p + i))));
  }
  return 0;
}
