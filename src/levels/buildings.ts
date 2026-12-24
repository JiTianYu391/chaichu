import { norm, sub, v3 } from '../core/math';
import { Blueprint, type FrameIndex, buildFrame, gableRoof } from '../sim/blueprint';
import { block, grow, lean, gusset, pierWall, polar, ringBeam, yaw } from './parts';

export interface Built {
  bp: Blueprint;
  /** 供测试与提示使用：关键承重构件 / 次要构件 */
  key: number[];
  minor: number[];
  targets?: Record<string, number>;
  fixed?: Record<string, number>;
  /** 开工前就有的损伤：构件下标 → 0..1 */
  wear?: Record<number, number>;
}

/** 1. 小砖房：砖墙垛 + 圈梁 + 木屋架 */
export function brickHouse(): Built {
  const bp = new Blueprint();
  const H = 2.4, t = 0.24, X = 3.4, Z = 2.5;
  const front = pierWall(bp, 'x', Z, -X, X, H, t, 'brick', [
    { from: -2.4, to: -1.0, sill: 0.9 }, { from: 0.1, to: 1.2, sill: 0 }, { from: 1.9, to: 2.7, sill: 0.9 },
  ]);
  const back = pierWall(bp, 'x', -Z, -X, X, H, t, 'brick', [
    { from: -2.2, to: -0.7, sill: 0.9 }, { from: 0.7, to: 2.2, sill: 0.9 },
  ]);
  const zi = Z - t / 2;
  pierWall(bp, 'z', -X + t / 2, -zi, zi, H, t, 'brick', [{ from: -0.6, to: 0.6, sill: 0.9 }]);
  pierWall(bp, 'z', X - t / 2, -zi, zi, H, t, 'brick', [{ from: -0.7, to: 0.5, sill: 0.9 }]);
  const rb = 0.22;
  const rf = ringBeam(bp, 'x', Z, [-X, -0.45, 1.55, X], H, rb, t, 'concrete');
  const rk = ringBeam(bp, 'x', -Z, [-X, 0, X], H, rb, t, 'concrete');
  const rl = ringBeam(bp, 'z', -X + t / 2, [-zi, zi], H, rb, t, 'concrete');
  const rr = ringBeam(bp, 'z', X - t / 2, [-zi, zi], H, rb, t, 'concrete');
  // 室内轻质隔墙
  const p1 = bp.box('infill', 'panel', -0.5, 1.05, -0.9, 0.12, 2.1, 2.6);
  const p2 = bp.box('infill', 'panel', -2.3, 1.05, 0.4, 1.4, 2.1, 0.12);
  // 木搁栅
  const joists: number[] = [];
  for (const x of [-1.7, 0.3, 2.2]) joists.push(bp.box('beam', 'wood', x, H + rb / 2, 0, 0.16, 0.2, zi * 2));
  bp.autoConnect();
  // 搁栅两端搭在圈梁侧面（梁—梁不自动连接）
  for (const j of joists) {
    const x = bp.members[j].pos.x;
    for (const [list, s] of [[rf, 1], [rk, -1]] as const) {
      const r = list.find((i) => Math.abs(bp.members[i].pos.x - x) <= bp.members[i].half.x);
      if (r !== undefined) bp.connect(j, r, v3(x, H + rb / 2, s * zi), v3(0, 0, s), 0.16, 0.2, { t1: v3(1, 0, 0), cls: 'main:joist-ring' });
    }
  }
  // 转角：侧向圈梁与纵向圈梁
  for (const [side, x] of [[rl[0], -X + t / 2], [rr[0], X - t / 2]] as const) {
    for (const [r, s] of [[x < 0 ? rf[0] : rf[2], 1], [x < 0 ? rk[0] : rk[1], -1]] as const) {
      bp.connect(side, r, v3(x, H + rb / 2, s * zi), v3(0, 0, s), t, rb, { t1: v3(1, 0, 0), cls: 'main:ring-ring' });
    }
  }
  gableRoof(bp, 0, 0, X * 2 + 0.5, Z * 2, H + rb, 1.5, [...rf, ...rk, ...rl, ...rr, joists[1]], 4);
  return {
    bp, key: [front[1], front[2], front[3], back[1]], minor: [p1, p2],
    targets: { 'ground-wall': 0.3, 'beam-wall': 0.3, 'wall-wall': 0.3, 'ring-ring': 0.35 },
  };
}

/** 2. 立体车库：三层型钢框架 */
export function garage(): Built {
  const bp = new Blueprint();
  const f = buildFrame(bp, {
    x: 0, z: 0, xs: [-11.2, -5.6, 0, 5.6, 11.2], zs: [-5.6, 0, 5.6], floors: 3, h: 3, col: 0.36,
    beamW: 0.28, beamH: 0.42, slabT: 0.2, colMat: 'steel', beamMat: 'steel',
    facade: (fl, side) => (side === 'z+' && fl === 0 ? null : { mat: 'panel', height: fl === 0 ? 0.42 : 0.4, tint: 0xd9b44a }),
  });
  return {
    bp, key: [f.cols[0][1][1], f.cols[0][2][1], f.cols[0][3][1]], minor: f.infill.slice(0, 4),
    targets: { 'column-ground': 0.25, 'column-column': 0.25, 'beam-column': 0.3 }, fixed: { 'beam-slab': 0.05 },
  };
}

/** 3. 办公楼：五层混凝土框架 + 窗墙，东侧紧邻一栋小楼 */
export function office(): Built {
  const bp = new Blueprint();
  const f = buildFrame(bp, {
    x: 0, z: 0, xs: [-11.2, -5.6, 0, 5.6, 11.2], zs: [-5.2, 0, 5.2], floors: 5, h: 3.2, col: 0.52,
    beamW: 0.32, beamH: 0.48, slabT: 0.18, colMat: 'concrete', beamMat: 'concrete',
    facade: (fl, side, bay) => (fl === 0 && side === 'z+' && (bay === 1 || bay === 2) ? null
      : side === 'x-' || side === 'x+' ? { mat: 'panel', skin: 'window' } : { mat: 'glass', skin: 'curtain' }),
  });
  block(bp, { x: 22, z: 0, w: 8, d: 11, floors: 4, h: 3, mat: 'brick', tint: 0xd9c3a0, group: 'north' });
  return {
    bp, key: [f.cols[0][1][1], f.cols[0][2][1], f.cols[0][3][1]], minor: f.infill.slice(0, 5),
    targets: { 'column-ground': 0.25, 'column-column': 0.25, 'beam-column': 0.35 }, fixed: { 'beam-slab': 0.1 },
  };
}

/** 4. 水塔：六根钢腿 + 交叉撑 + 满水的水箱 */
export function waterTower(): Built {
  const bp = new Blueprint();
  const N = 6, tiers = 3, th = 4.4;
  const rAt = (k: number): number => 3.4 - k * 0.32;
  const ang = (i: number): number => (Math.PI * 2 * i) / N;
  const legs: number[][] = [];
  const braces: number[] = [];
  for (let k = 0; k < tiers; k++) {
    legs.push([]);
    for (let i = 0; i < N; i++) {
      const a = polar(rAt(k), ang(i), k * th), b = polar(rAt(k + 1), ang(i), (k + 1) * th);
      const id = bp.rod('leg', 'steel', a, b, 0.32, 0.32, { tint: 0xb8c4c9 });
      legs[k].push(id);
      if (k === 0) bp.connect(id, -1, a, v3(0, -1, 0), 0.32, 0.32);
      else bp.connect(legs[k - 1][i], id, a, norm(sub(b, a)), 0.32, 0.32);
    }
  }
  for (let k = 0; k < tiers; k++) {
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      // 横杆
      const y = (k + 1) * th - 0.15;
      const p = polar(rAt(k + 1), ang(i), y), q = polar(rAt(k + 1), ang(j), y);
      const h = bp.rod('beam', 'steel', p, q, 0.2, 0.2, { tint: 0xb8c4c9 });
      gusset(bp, h, legs[k][i], p, 0.2);
      gusset(bp, h, legs[k][j], q, 0.2);
      // 斜撑（方向交替）
      const s = (i + k) % 2 === 0;
      const a = polar(rAt(k), ang(s ? i : j), k * th + 0.3), b = polar(rAt(k + 1), ang(s ? j : i), (k + 1) * th - 0.35);
      const br = bp.rod('brace', 'steel', a, b, 0.12, 0.12, { tint: 0x8fa3ad });
      gusset(bp, br, legs[k][s ? i : j], a, 0.12);
      gusset(bp, br, legs[k][s ? j : i], b, 0.12);
      braces.push(br);
    }
  }
  // 平台与水箱
  const top = tiers * th;
  const deck = bp.box('slab', 'concrete', 0, top + 0.2, 0, 5.9, 0.4, 5.9, { q: yaw(0), skin: 'disc' });
  for (let i = 0; i < N; i++) bp.connect(legs[tiers - 1][i], deck, polar(rAt(tiers), ang(i), top), v3(0, 1, 0), 0.32, 0.32);
  const M = 10, R = 2.75, wh = 3.4, seg = 2 * R * Math.tan(Math.PI / M);
  // 水体按等效质量并入箱底混凝土块
  const water = bp.box('tank', 'concrete', 0, top + 0.4 + 0.55, 0, 3.6, 1.1, 3.6, { tint: 0x5aa9c9 });
  bp.connect(deck, water, v3(0, top + 0.4, 0), v3(0, 1, 0), 3.6, 3.6);
  const walls: number[] = [];
  for (let i = 0; i < M; i++) {
    const a = (Math.PI * 2 * i) / M;
    const c = polar(R, a, top + 0.4 + wh / 2);
    const id = bp.box('tank', 'steel', c.x, c.y, c.z, 0.12, wh, seg, { q: yaw(-a), tint: 0xd98a5c, arc: { r: R, slope: 0, u: -a * R } });
    walls.push(id);
    bp.connect(deck, id, v3(c.x, top + 0.4, c.z), v3(0, 1, 0), 0.12, seg, { t1: polar(1, a, 0) });
  }
  for (let i = 0; i < M; i++) {
    const a = (Math.PI * 2 * (i + 0.5)) / M;
    const p = polar(R / Math.cos(Math.PI / M), a, top + 0.4 + wh / 2);
    bp.connect(walls[i], walls[(i + 1) % M], p, polar(1, a + Math.PI / 2, 0), wh, 0.12, { t1: v3(0, 1, 0) });
  }
  const cap = bp.box('roof', 'steel', 0, top + 0.4 + wh + 0.09, 0, 5.7, 0.18, 5.7, { tint: 0xc9603a, skin: 'disc' });
  for (const w of walls) {
    const p = bp.members[w].pos;
    bp.connect(w, cap, v3(p.x * 0.95, top + 0.4 + wh, p.z * 0.95), v3(0, 1, 0), 0.3, 0.3);
  }
  // 西侧泵房与南侧温室不能砸
  grow(bp, 1.25);
  block(bp, { x: -15.8, z: 0, w: 7, d: 9, floors: 1, h: 3.2, mat: 'brick', tint: 0xcfa98a, group: 'pump' });
  block(bp, { x: 0, z: 18.6, w: 13, d: 7, floors: 1, h: 3, mat: 'panel', tint: 0xdfe8dc, group: 'green' });
  // 东侧三条腿：正东一条，两侧各一条
  const east = legs[0].filter((_, i) => Math.cos(ang(i)) > 0.2);
  return {
    bp, key: east, minor: [braces[12], braces[14]],
    // 支腿根部最弱，其余部位更强：切断东侧支腿后沿柱脚整体转倒，而不是水箱先从平台上滑落
    targets: { 'ground-leg': 0.4, 'leg-leg': 0.06, 'leg-slab': 0.06 },
    fixed: { 'beam-leg': 0.0225, 'brace-leg': 0.0225, 'slab-tank': 0.45, 'tank-tank': 0.45, 'roof-tank': 0.45 },
  };
}

/** 5. 砖烟囱：逐圈砌筑，东侧是唯一可倒的空地 */
export function chimney(rings = 17, scale = 1.45): Built {
  const bp = new Blueprint();
  const N = 12, rh = 1.8, t = 0.36;
  const R = (k: number): number => 2.1 - (k * 0.85) / rings;
  const ids: number[][] = [];
  for (let k = 0; k < rings; k++) {
    ids.push([]);
    const r = R(k), seg = 2 * r * Math.tan(Math.PI / N);
    const band = k >= rings - 4 && (k - rings) % 2 === 0;
    for (let i = 0; i < N; i++) {
      const a = (Math.PI * 2 * (i + 0.5)) / N;
      const c = polar(r, a, rh * (k + 0.5));
      const id = bp.box('ring', 'brick', c.x, c.y, c.z, t, rh, seg, { q: yaw(-a), tint: band ? 0xe8e2d6 : k % 2 ? 0xb9593c : 0xc16445, arc: { r, slope: 0, u: -a * r } });
      ids[k].push(id);
      const p = v3(c.x, rh * k, c.z);
      if (k === 0) bp.connect(id, -1, p, v3(0, -1, 0), t, seg, { t1: polar(1, a, 0) });
      else bp.connect(ids[k - 1][i], id, p, v3(0, 1, 0), t, seg, { t1: polar(1, a, 0), ...(k === 1 ? { cls: 'main:base-seam' } : {}) });
    }
    for (let i = 0; i < N; i++) {
      const a = (Math.PI * 2 * (i + 1)) / N;
      const p = polar(r / Math.cos(Math.PI / N), a, rh * (k + 0.5));
      bp.connect(ids[k][i], ids[k][(i + 1) % N], p, polar(1, a + Math.PI / 2, 0), rh, t, { t1: v3(0, 1, 0), cls: 'main:hoop' });
    }
  }
  grow(bp, scale);
  lean(bp, 0.05);
  block(bp, { x: -16, z: 0, w: 8, d: 11, floors: 3, h: 3, mat: 'brick', tint: 0xd8b48c, group: 'west' });
  block(bp, { x: 0, z: -17, w: 13, d: 7, floors: 3, h: 3, mat: 'panel', tint: 0xc9d3dc, group: 'northside' });
  block(bp, { x: 0, z: 17, w: 13, d: 7, floors: 2, h: 3.2, mat: 'brick', tint: 0xcf9f7a, group: 'south' });
  // 东侧六块（缺口位置）：全部去掉后支撑边缘退到重心后方约 0.6 m，必然向东倾倒
  const east = ids[0].filter((_, i) => Math.cos((Math.PI * 2 * (i + 0.5)) / N) > -0.1);
  return {
    bp, key: east, minor: [ids[rings - 1][3]],
    // 底圈上沿的砖缝承受全部自重与倾覆弯矩，是最先开裂的薄弱面；
    // 上部筒身有环向钢箍，基础有锚固，都更强。底圈开缺口后就沿这道缝整体倾倒
    targets: { 'base-seam': 0.25 }, fixed: { 'ground-ring': 8, 'ring-ring': 0.8 * scale, hoop: scale, mono: 4 },
  };
}

/** 6. 高层楼：十三层框架 + 核心筒，两侧都是邻楼 */
export function tower(): Built {
  const bp = new Blueprint();
  const floors = 13, h = 3.2, cw = 4;
  const xs = [-9, -3, 3, 9], zs = [-5.6, 0, 5.6];
  const f: FrameIndex = buildFrame(bp, {
    x: 0, z: 0, xs, zs, floors, h, col: 0.76, beamW: 0.38, beamH: 0.56, slabT: 0.2,
    colMat: 'concrete', beamMat: 'concrete',
    facade: (fl, side, bay) => (fl === 0 ? (side === 'z+' ? null : { mat: 'panel', tint: 0x8a8f98 })
      : side === 'x-' || side === 'x+' ? { mat: 'panel', skin: 'window', tint: 0xcfd4da }
        : (fl + bay) % 5 === 4 ? null : { mat: 'glass', skin: 'curtain' }),
  });
  // 核心筒：中间跨两道剪力墙，逐层上下连接
  const core: number[][] = [];
  for (let k = 0; k < floors; k++) {
    core.push([]);
    for (const x of [-1.6, 1.6]) core[k].push(bp.box('wall', 'concrete', x, k * h + (h - 0.2) / 2, -2.8, 0.3, h - 0.2, cw));
  }
  for (let k = 0; k < floors; k++) {
    core[k].forEach((id, s) => {
      const p = bp.members[id].pos;
      if (k === 0) bp.connect(id, -1, v3(p.x, 0, p.z), v3(0, -1, 0), 0.3, cw, { t1: v3(1, 0, 0) });
      const slab = f.slabs[k * 6 + 2]; // 中跨、北侧楼板
      bp.connect(id, slab, v3(p.x, (k + 1) * h - 0.2, p.z), v3(0, 1, 0), 0.3, cw, { t1: v3(1, 0, 0) });
      if (k + 1 < floors) bp.connect(slab, core[k + 1][s], v3(p.x, (k + 1) * h, p.z), v3(0, 1, 0), 0.3, cw, { t1: v3(1, 0, 0) });
    });
  }
  block(bp, { x: -26, z: 0, w: 9, d: 13, floors: 5, h: 3, mat: 'brick', tint: 0xc98f6d, group: 'west' });
  block(bp, { x: 26, z: 0, w: 9, d: 13, floors: 4, h: 3, mat: 'panel', tint: 0xb9c7d2, group: 'east' });
  return {
    bp, key: [f.cols[0][1][1], f.cols[0][2][1], f.cols[0][1][2], f.cols[0][2][2]], minor: f.infill.slice(0, 5),
    targets: { 'column-ground': 0.38, 'column-column': 0.38, 'beam-column': 0.5 }, fixed: { 'beam-slab': 0.1 },
  };
}

