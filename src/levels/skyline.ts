import { type V3, v3 } from '../core/math';
import { Blueprint, type FrameIndex, buildFrame } from '../sim/blueprint';
import type { Built } from './buildings';
import { block, grow, gusset, lean } from './parts';

/** 在矩形平面内加一段格构：长轴由两端点决定 */
export function lattice(bp: Blueprint, kind: 'column' | 'beam' | 'post', a: V3, b: V3, w: number, tint: number): number { return bp.rod(kind, 'steel', a, b, w, w, { skin: 'lattice', tint }); }

/** 烂尾楼：只有框架和零星砌体，外围挂着破安全网 */
export function unfinished(): Built {
  const bp = new Blueprint();
  const xs = [-15.5, -9.3, -3.1, 3.1, 9.3, 15.5], zs = [-6.6, 0, 6.6], h = 3.3, floors = 10;
  const f = buildFrame(bp, {
    x: 0, z: 0, xs, zs, floors, h, col: 0.7, beamW: 0.36, beamH: 0.6, slabT: 0.18, colMat: 'concrete', beamMat: 'concrete',
    facade: (fl, side, bay) => {
      const k = (fl * 7 + bay * 3 + side.charCodeAt(0) + side.charCodeAt(1)) % 9;
      if (side === 'z+' && fl > 1 && fl < 8) return k < 6 ? { mat: 'panel', skin: 'net', tint: 0x3f7d52 } : null;
      if (side === 'x-' && fl > 1) return k < 5 ? { mat: 'panel', skin: 'net', tint: 0x3f7d52 } : null;
      return fl < 3 && k < 4 && !(side === 'z+' && fl === 0) ? { mat: 'brick', tint: 0xb9a894, height: k === 0 ? 0.55 : 1 } : null;
    },
  });
  // 顶上还没浇完的一层：只有柱子
  for (let i = 0; i < xs.length; i++) for (let k = 0; k < zs.length; k++) {
    if ((i + k) % 3 === 2) continue;
    const hh = 1.6 + ((i * 5 + k * 3) % 4) * 0.35;
    const id = bp.box('post', 'concrete', xs[i], floors * h + hh / 2, zs[k], 0.6, hh, 0.6);
    bp.connect(f.cols[floors - 1][i][k], id, v3(xs[i], floors * h, zs[k]), v3(0, 1, 0), 0.6, 0.6);
    for (const [dx, dz] of [[-0.14, -0.14], [0.14, -0.14], [0.14, 0.14], [-0.14, 0.14]]) bp.decor.push({ kind: 'flange', member: id, x: xs[i] + dx, y: floors * h + hh + 0.35, z: zs[k] + dz, sx: 0.028, sy: 6, sz: 0.028, tint: 0x8a5a3a });
  }
  // 临边护栏
  const B = bp.members;
  for (const s of f.slabs) {
    const m = B[s], y = m.pos.y + m.half.y;
    if (m.pos.z > 0 && m.pos.y > 25) for (let q = -1; q <= 1; q++) bp.decor.push({ kind: 'rail', member: s, x: m.pos.x + q * 2, y, z: m.pos.z + m.half.z - 0.08, sx: 2 });
    if (m.pos.x > 9) for (let q = -1; q <= 1; q++) bp.decor.push({ kind: 'rail', member: s, x: m.pos.x + m.half.x - 0.08, y, z: m.pos.z + q * 2.1, ry: Math.PI / 2, sx: 2.1 });
  }
  block(bp, { x: 28, z: -1, w: 10, d: 12, floors: 3, h: 3.2, mat: 'panel', tint: 0xdfe3e0, group: 'model' });
  return { bp, key: [f.cols[0][1][1], f.cols[0][2][1], f.cols[0][1][2], f.cols[0][2][2]], minor: f.infill.slice(0, 5), targets: { 'column-ground': 0.34, 'column-column': 0.34, 'beam-column': 0.45 }, fixed: { 'beam-slab': 0.1 } };
}

/** 塔吊：锚固基础节、标准节塔身、爬升架、回转机构、塔帽、三角截面起重臂、平衡臂与拉杆 */
export function towerCrane(): Built {
  // 尺寸参照六十米臂长的塔帽式塔机：标准节 2×2×2.8 米，独立高度五十三米，起重臂五十米，平衡臂十四米
  const bp = new Blueprint();
  const YEL = 0xd8a01c, GREY = 0x6d7276, W = 2, y0 = 3, SEC = 5.6, n = 9, X = W / 2 - 0.14;
  const legs: number[] = [], mast: number[] = [];
  bp.decor.push({ kind: 'pad', member: -1, x: 0, y: 0, z: 0 });
  // 加强基础节：四根主弦直接锚在混凝土承台上
  for (const [x, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const a = v3(x * X, 0, z * X), id = bp.rod('leg', 'steel', a, v3(x * X, y0, z * X), 0.28, 0.28, { tint: YEL });
    legs.push(id);
    bp.connect(id, -1, a, v3(0, -1, 0), 0.28, 0.28);
  }
  for (let i = 0; i < 4; i++) {
    const A = bp.members[legs[i]].pos, C = bp.members[legs[(i + 1) % 4]].pos, br = bp.rod('brace', 'steel', v3(A.x, 0.45, A.z), v3(C.x, y0 - 0.3, C.z), 0.11, 0.11, { tint: YEL });
    gusset(bp, br, legs[i], v3(A.x, 0.45, A.z), 0.12); gusset(bp, br, legs[(i + 1) % 4], v3(C.x, y0 - 0.3, C.z), 0.12);
  }
  let y = y0;
  for (let k = 0; k < n; k++) {
    const id = bp.rod('column', 'steel', v3(0, y, 0), v3(0, y + SEC, 0), W, W, { skin: 'mast', tint: YEL, fill: 0.075 });
    if (k) bp.connect(mast[k - 1], id, v3(0, y, 0), v3(0, 1, 0), 1.8, 1.8, { cls: 'main:mast' });
    else for (const l of legs) bp.connect(l, id, v3(bp.members[l].pos.x, y, bp.members[l].pos.z), v3(0, 1, 0), 0.28, 0.28, { cls: 'main:mast' });
    bp.decor.push({ kind: 'ladder', member: id, x: 0.35, y, z: -0.55, sy: SEC });
    mast.push(id); y += SEC;
  }
  bp.decor.push({ kind: 'climb', member: mast[n - 1], x: 0, y: y - 5.5, z: 0 });
  // 回转机构、回转塔身、塔帽
  const turn = bp.box('slab', 'steel', 0, y + 0.85, 0, 2.2, 1.7, 2.2, { tint: GREY, skin: 'slew', fill: 0.4 });
  bp.connect(mast[n - 1], turn, v3(0, y, 0), v3(0, 1, 0), 1.8, 1.8, { cls: 'main:mast' });
  y += 1.7;
  const neck = bp.rod('column', 'steel', v3(0, y, 0), v3(0, y + 2.8, 0), 1.7, 1.7, { skin: 'mast', tint: YEL, fill: 0.09 });
  bp.connect(turn, neck, v3(0, y, 0), v3(0, 1, 0), 1.6, 1.6, { cls: 'main:mast' });
  const cap = bp.rod('post', 'steel', v3(0, y + 2.8, 0), v3(0, y + 9.8, 0), 1.7, 1.7, { skin: 'head', tint: YEL, fill: 0.06 }), tip = v3(0, y + 9.6, 0);
  bp.connect(neck, cap, v3(0, y + 2.8, 0), v3(0, 1, 0), 1.6, 1.6, { cls: 'main:mast' });
  bp.decor.push({ kind: 'beacon', member: cap, x: 0, y: y + 10, z: 0 });
  const cab = bp.box('infill', 'steel', 0.95, y + 1.25, 1.85, 1.35, 2.2, 1.35, { skin: 'cab', tint: 0xe3e0d6, fill: 0.12 });
  bp.connect(neck, cab, v3(0.6, y + 1.2, 1.0), v3(0, 0, 1), 0.8, 1.2, { cls: 'main:cab' });
  bp.decor.push({ kind: 'cabglass', member: cab, x: 0.95, y: y + 1.25, z: 1.85 });
  // 起重臂朝 +X：三角形截面，小车走在两根下弦上
  const jy = y + 2, L = 7.1, r0 = 0.95, jib: number[] = [];
  let at = neck;
  for (let k = 0; k < 7; k++) {
    const a = v3(r0 + k * L, jy, 0), id = bp.rod('beam', 'steel', a, v3(r0 + (k + 1) * L, jy, 0), 1.2, 1.3, { skin: k === 6 ? 'jibtip' : 'jib', tint: YEL, fill: 0.07 });
    bp.connect(at, id, a, v3(1, 0, 0), 1.1, 1.1, { cls: 'main:jib' });
    jib.push(id); at = id;
  }
  // 平衡臂朝 -X：走道、起升机构、电控柜，臂尾插着配重
  const dy = y + 1.6, D = 6.5, cj: number[] = [];
  at = neck;
  for (let k = 0; k < 2; k++) {
    const x = -r0 - k * D, id = bp.rod('beam', 'steel', v3(x - D, dy, 0), v3(x, dy, 0), 0.36, 1.7, { skin: 'deck', tint: YEL, fill: 0.4 });
    bp.connect(at, id, v3(x, dy, 0), v3(-1, 0, 0), 0.36, 1.5, { cls: 'main:jib' });
    cj.push(id); at = id;
  }
  bp.decor.push({ kind: 'winch', member: cj[1], x: -8.6, y: dy + 0.18, z: 0 }, { kind: 'ebox', member: cj[0], x: -4.6, y: dy + 0.18, z: 0 });
  // 五块配重被人拆走三块，重心偏到了起重臂一侧：空载的塔吊本来会往配重那边倒
  const cw = bp.box('tank', 'concrete', -13, dy - 0.95, 0, 0.9, 2.6, 1.5, { tint: 0xa19d94, skin: 'slabs' });
  bp.connect(cj[1], cw, v3(-13, dy - 0.1, 0), v3(0, -1, 0), 0.9, 1.3, { cls: 'main:jib' });
  // 拉杆：塔帽顶拉住起重臂两处、平衡臂尾
  const tie = (id: number, p: V3): void => { const t = bp.rod('brace', 'steel', p, tip, 0.09, 0.09, { tint: 0x4a4d50, fill: 0.8 }); gusset(bp, t, id, p, 0.12, 'main:tie'); gusset(bp, t, cap, tip, 0.12, 'main:tie'); };
  tie(jib[2], v3(r0 + 2.35 * L, jy + 0.6, 0)); tie(jib[5], v3(r0 + 5.3 * L, jy + 0.6, 0));
  for (const z of [-0.8, 0.8]) tie(cj[1], v3(-10.9, dy + 0.18, z));
  // 小车、钢丝绳、吊钩
  const hx = r0 + 3.4 * L, top = jy - 0.95, low = jy - 10;
  bp.decor.push({ kind: 'trolley', member: jib[3], x: hx, y: jy - 0.6, z: 0 });
  const rope = bp.rod('brace', 'steel', v3(hx, low, 0), v3(hx, top, 0), 0.5, 0.16, { tint: 0x26282a, skin: 'ropes', fill: 0.02 });
  const hook = bp.box('tank', 'steel', hx, low - 0.6, 0, 0.9, 1.2, 0.42, { tint: 0xc4702a, skin: 'hook', fill: 0.6 });
  gusset(bp, rope, jib[3], v3(hx, top + 0.3, 0), 0.12, 'main:tie'); gusset(bp, hook, rope, v3(hx, low, 0), 0.12, 'main:tie');
  lean(bp, 0.02);
  // 封顶的教学楼与南侧工棚都不能碰
  block(bp, { x: -21, z: -1, w: 11, d: 22, floors: 4, h: 3.3, mat: 'brick', tint: 0xd2a27f, group: 'school' });
  block(bp, { x: 2, z: -21, w: 16, d: 6, floors: 2, h: 3, mat: 'panel', tint: 0xe2ddd0, group: 'dorm' });
  return {
    bp, key: [legs[0], legs[3]], minor: [cab, hook],
    targets: { 'ground-leg': 0.42, 'leg-slab': 0.3, 'brace-leg': 0.3, mast: 0.28, jib: 0.35, tie: 0.35, cab: 0.15 },
  };
}

/** 双子楼：两座九层框架，六层高处由钢桁架连廊相连 */
export function twins(): Built {
  const bp = new Blueprint();
  const h = 3.4, floors = 13, X = 12.5, HB = 4.8, xs = [-HB, HB], zs = [-9, -3, 3, 9], C = 0.84;
  const F: FrameIndex[] = [];
  for (const s of [-1, 1]) F.push(buildFrame(bp, {
    x: s * X, z: 0, xs, zs, floors, h, col: C, beamW: 0.42, beamH: 0.7, slabT: 0.22, colMat: 'concrete', beamMat: 'concrete',
    facade: (fl, side, bay) => {
      const inner = side === (s < 0 ? 'x+' : 'x-');
      if (fl === 0) return side === 'z+' ? null : { mat: 'panel', tint: 0x8d9298 };
      if (inner && (fl === 7 || fl === 8)) return null;
      return side[0] === 'z' ? { mat: 'glass', skin: 'curtain' } : (fl + bay) % 6 === 5 ? null : { mat: 'panel', skin: 'window', tint: 0xc9ced2 };
    },
  }));
  // 连廊：两道钢梁托着三块板，两侧玻璃
  const y = 7 * h, x0 = -X + HB + C / 2, x1 = X - HB - C / 2, W = x1 - x0, ty = h - 0.2;
  const girders: number[] = [];
  for (const z of [-2.2, 2.2]) {
    for (const yy of [y - 0.55, y + h - 0.55]) {
      const g = bp.box('beam', 'steel', 0, yy, z, W, 0.5, 0.42, { tint: 0x5b6d7a });
      girders.push(g);
      for (const [t, sx] of [[0, x0], [1, x1]] as const) {
        const beams = F[t].beams.filter((b) => { const m = bp.members[b]; return m.half.z > m.half.x && Math.abs(m.pos.x - (t ? X - HB : -X + HB)) < 0.1 && Math.abs(m.pos.z - z) < 2.9 && Math.abs(m.pos.y - yy) < 0.7; });
        if (beams[0] !== undefined) bp.connect(g, beams[0], v3(sx, yy, z), v3(t ? 1 : -1, 0, 0), 0.5, 0.42, { t1: v3(0, 1, 0), cls: 'main:bridge' });
      }
    }
    for (let k = 0; k < 4; k++) { // 斜腹杆
      const a = x0 + (W * k) / 4, b = x0 + (W * (k + 1)) / 4, up = k % 2 === 0;
      const p = v3(a, up ? y - 0.35 : y + ty - 0.5, z), q = v3(b, up ? y + ty - 0.5 : y - 0.35, z), r = bp.rod('brace', 'steel', p, q, 0.22, 0.22, { tint: 0x5b6d7a });
      const lo = girders[girders.length - 2], hi = girders[girders.length - 1];
      gusset(bp, r, up ? lo : hi, p, 0.2, 'main:web'); gusset(bp, r, up ? hi : lo, q, 0.2, 'main:web');
    }
  }
  for (let k = 0; k < 3; k++) {
    const w = W / 3, cx = x0 + w * (k + 0.5);
    for (const [yy, gs] of [[y - 0.2, [girders[0], girders[2]]], [y + h - 0.2, [girders[1], girders[3]]]] as const) {
      const s = bp.box('slab', 'concrete', cx, yy, 0, w - 0.02, 0.2, 5);
      for (const g of gs) bp.connect(s, g, v3(cx, yy - 0.1, bp.members[g].pos.z), v3(0, -1, 0), w, 0.42, { t1: v3(1, 0, 0), cls: 'main:beam-slab' });
      if (yy < y) for (const z of [-2.4, 2.4]) { const p = bp.box('infill', 'glass', cx, y + 1.2, z, w - 0.05, 2.4, 0.1, { skin: 'curtain' }); bp.connect(s, p, v3(cx, y - 0.1, z), v3(0, 1, 0), w, 0.08, { t1: v3(1, 0, 0), k: 0.05 }); }
    }
  }
  block(bp, { x: 0, z: -32, w: 22, d: 8, floors: 2, h: 3.4, mat: 'brick', tint: 0xc79a78, group: 'market' });
  block(bp, { x: -40, z: 0, w: 8, d: 16, floors: 4, h: 3.1, mat: 'panel', tint: 0xb9c7d2, group: 'west' });
  return {
    bp, key: [...F[0].cols[0].flat(), ...F[1].cols[0][0]].slice(0, 10), minor: F[0].infill.slice(0, 5),
    targets: { 'column-ground': 0.36, 'column-column': 0.36, 'beam-column': 0.5, 'beam-beam': 0.4 }, fixed: { 'beam-slab': 0.1, bridge: 0.6, web: 1 },
  };
}

/** 云顶中心：十七段、每段两层，巨柱加核心筒，顶上一根桅杆 */
export function supertall(): Built {
  const bp = new Blueprint();
  const n = 17, h = 5.4, g = 6.4, xs = [-g, 0, g], zs = [-g, 0, g];
  const f = buildFrame(bp, {
    x: 0, z: 0, xs, zs, floors: n, h, col: 1.2, beamW: 0.5, beamH: 0.8, slabT: 0.26, colMat: 'concrete', beamMat: 'concrete',
    facade: (fl, side, bay) => (fl === 0 ? (side === 'z+' ? null : { mat: 'panel', tint: 0x74797f }) : fl === 8 ? { mat: 'panel', skin: 'sheet', tint: 0x7d868c } : (fl * 5 + bay) % 23 === 9 ? null : { mat: 'glass', skin: 'curtain' }),
  });
  // 核心筒围着中柱
  const core: number[][] = [];
  for (let k = 0; k < n; k++) { core.push([]); for (const x of [-1.9, 1.9]) core[k].push(bp.box('wall', 'concrete', x, k * h + (h - 0.26) / 2, -2.9, 0.4, h - 0.26, 3.4)); }
  for (let k = 0; k < n; k++) core[k].forEach((id, s) => {
    const p = bp.members[id].pos, slab = f.slabs[k * 4 + s * 2];
    if (k === 0) bp.connect(id, -1, v3(p.x, 0, p.z), v3(0, -1, 0), 0.4, 3.4, { t1: v3(1, 0, 0) });
    bp.connect(id, slab, v3(p.x, (k + 1) * h - 0.26, p.z), v3(0, 1, 0), 0.4, 3.4, { t1: v3(1, 0, 0), cls: 'main:core' });
    if (k + 1 < n) bp.connect(slab, core[k + 1][s], v3(p.x, (k + 1) * h, p.z), v3(0, 1, 0), 0.4, 3.4, { t1: v3(1, 0, 0), cls: 'main:core' });
  });
  // 塔冠与桅杆
  let y = n * h, prev = f.cols[n - 1][1][1];
  for (const [w, l] of [[2.2, 3.5], [1.3, 3.5], [0.7, 4]] as const) {
    const id = lattice(bp, 'post', v3(0, y, 0), v3(0, y + l, 0), w, 0xc9ccce);
    bp.connect(prev, id, v3(0, y, 0), v3(0, 1, 0), w * 0.8, w * 0.8, { cls: 'main:spire' });
    prev = id; y += l;
  }
  grow(bp, 1.6);
  // 邻楼净距约 31 米：再近的话，塔笔直坐下去，滚出来的楼板也会把整栋撞塌，成败全看运气
  block(bp, { x: -48, z: -3, w: 11, d: 20, floors: 6, h: 3.1, mat: 'brick', tint: 0xb98d6e, group: 'west' });
  block(bp, { x: 48, z: -3, w: 11, d: 20, floors: 5, h: 3.1, mat: 'panel', tint: 0xc2cbd2, group: 'east' });
  return {
    bp, key: f.cols[0].flat(), minor: f.infill.slice(0, 6),
    targets: { 'column-ground': 0.4, 'column-column': 0.4, 'beam-column': 0.45, 'ground-wall': 0.4 }, fixed: { 'beam-slab': 0.12, core: 0.6, spire: 0.5 },
  };
}
