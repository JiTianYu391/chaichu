import { type Q4, QID, type V3, add, dot, len, mul, norm, qAxis, qConj, qFromUp, qRot, sub, tangents, v3 } from '../core/math';
import { MATERIALS, type MatId } from '../core/materials';

export type Kind =
  | 'column' | 'beam' | 'slab' | 'wall' | 'infill' | 'brace' | 'roof' | 'tank' | 'ring' | 'post' | 'leg';

export const KIND_NAME: Record<Kind, string> = {
  column: '承重柱', beam: '梁', slab: '楼板', wall: '承重墙', infill: '填充墙',
  brace: '斜撑', roof: '屋面板', tank: '水箱壁', ring: '筒壁', post: '立柱', leg: '钢支腿',
};

/** 非承重构件：只挂在主体上，不参与主要传力 */
export const isInfill = (k: Kind): boolean => k === 'infill';

export interface MemberDef {
  kind: Kind;
  mat: MatId;
  pos: V3;
  half: V3;
  q: Q4;
  /** 归属：main 为合同目标，其余为受保护建筑 */
  group: string;
  tint?: number;
  /** 贴图样式：窗户等 */
  skin?: string;
  /** 圆筒的一段：半径、母线斜率（dr/dy）、沿弧长的起始位置；画面按真实弧面绘制，受力与碰撞仍按平板 */
  arc?: { r: number; slope: number; u: number };
  /** 炸裂的边：1 顶、2 底、4 左、8 右（筒壁看切向，平墙看长边）；只影响画面 */
  cut?: number;
  /** 实心率：格构件外包尺寸很大、里面是空的，重量按这个比例折算 */
  fill?: number;
  /** 抗撞倍数：配筋特别密的构件（安全壳） */
  hard?: number;
  /** 碰撞盒顶部缩短量：柱头与楼板体积重叠的部分不参与碰撞 */
  trimTop?: number;
  /** 楼板碰撞盒四边内收量：失去支座后柱子会冲切穿过，楼板落入跨内 */
  trimPlan?: number;
}

export interface JointDef {
  a: number;
  /** -1 = 地基 */
  b: number;
  p: V3;
  n: V3;
  t1: V3;
  t2: V3;
  w: number;
  h: number;
  L: number;
  /** 刚度系数与强度系数 */
  k: number;
  s: number;
  /** 抗弯刚度系数，见 LoadJoint.bend */
  bend: number;
  /** 强度校准分组 */
  cls: string;
}

export interface BoxOpts {
  q?: Q4;
  group?: string;
  tint?: number;
  skin?: string;
  arc?: { r: number; slope: number; u: number };
  fill?: number;
  cut?: number;
}

/** 断成几截后仍按桁架画的样式 */
export const TRUSS_SKINS: ReadonlySet<string> = new Set(['lattice', 'mast', 'jib', 'jibtip', 'head']);

const isAxisAligned = (q: Q4): boolean => Math.abs(q.w) > 0.99999;

/** 包围盒沿世界方向 n 的半长 */
export function supportHalf(m: MemberDef, n: V3): number {
  const l = qRot(qConj(m.q), n);
  return Math.abs(l.x) * m.half.x + Math.abs(l.y) * m.half.y + Math.abs(l.z) * m.half.z;
}

/** 外挂件种类，外形见 render/decor.ts；只影响画面 */
export type DecorKind = 'rebar' | 'dangle' | 'louver' | 'gate' | 'cyclone' | 'spout' | 'hopper' | 'mark0' | 'mark1' | 'mark2' | 'pad' | 'climb' | 'beacon' | 'cabglass' | 'winch' | 'ebox' | 'trolley' | 'sill' | 'cage' | 'ac' | 'awning' | 'pipe' | 'coping' | 'tank' | 'solar' | 'dish' | 'vent' | 'mullion' | 'balcony' | 'sign' | 'light' | 'cable' | 'door' | 'ladder' | 'rail' | 'duct' | 'flange' | 'frame' | 'laundry';
/** 挂在某个构件上的装饰件，位置为世界坐标；member 为 -1 时固定在地上 */
export interface DecorDef { kind: DecorKind; member: number; x: number; y: number; z: number; rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number; tint?: number }

/** 建筑蓝图：只有数据，描述构件与连接 */
export class Blueprint {
  readonly decor: DecorDef[] = [];
  members: MemberDef[] = [];
  joints: JointDef[] = [];
  group = 'main';

  /** 以中心与“全尺寸”添加一个盒形构件，返回下标 */
  box(kind: Kind, mat: MatId, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, o: BoxOpts = {}): number {
    this.members.push({
      kind, mat,
      pos: v3(cx, cy, cz),
      half: v3(sx / 2, sy / 2, sz / 2),
      q: o.q ?? QID,
      group: o.group ?? this.group,
      tint: o.tint,
      skin: o.skin,
      arc: o.arc,
      ...(o.fill !== undefined ? { fill: o.fill } : {}),
      ...(o.cut ? { cut: o.cut } : {}),
    });
    return this.members.length - 1;
  }

  /** 两点之间的杆件（局部 Y 轴沿杆） */
  rod(kind: Kind, mat: MatId, a: V3, b: V3, sx: number, sz: number, o: BoxOpts = {}): number {
    const d = sub(b, a);
    const c = mul(add(a, b), 0.5);
    return this.box(kind, mat, c.x, c.y, c.z, sx, len(d), sz, { ...o, q: qFromUp(d) });
  }

  /** 显式连接；n 指向 a → b */
  connect(a: number, b: number, p: V3, n: V3, w: number, h: number, o: { k?: number; s?: number; bend?: number; t1?: V3; cls?: string } = {}): number {
    const nn = norm(n);
    let t1: V3, t2: V3;
    if (o.t1) {
      const d = dot(o.t1, nn);
      t1 = norm(sub(o.t1, mul(nn, d)));
      t2 = norm(v3(nn.y * t1.z - nn.z * t1.y, nn.z * t1.x - nn.x * t1.z, nn.x * t1.y - nn.y * t1.x));
    } else [t1, t2] = tangents(nn);
    const A = this.members[a];
    const B = b >= 0 ? this.members[b] : null;
    const L = supportHalf(A, nn) + (B ? supportHalf(B, nn) : 0.2);
    this.joints.push({ a, b, p, n: nn, t1, t2, w, h, L, k: o.k ?? 1, s: o.s ?? 1, bend: o.bend ?? this.defaultBend(a, b), cls: o.cls ?? this.cls(a, b) });
    return this.joints.length - 1;
  }

  /** 楼板搁在梁/墙上按简支处理，其余连接按固结 */
  private defaultBend(a: number, b: number): number {
    if (b < 0) return 1;
    const s = (this.members[a].kind === 'slab') !== (this.members[b].kind === 'slab');
    return s ? 0.03 : 1;
  }

  private cls(a: number, b: number): string {
    const A = this.members[a];
    const B = b >= 0 ? this.members[b] : null;
    const kinds = [A.kind, B ? B.kind : 'ground'].sort().join('-');
    return `${A.group}:${kinds}`;
  }

  /** 把所有贴地构件接到地基，并把接触的轴对齐构件自动连接 */
  autoConnect(from = 0): void {
    const M = this.members;
    const eps = 0.03;
    for (let i = from; i < M.length; i++) {
      const a = M[i];
      if (!isAxisAligned(a.q)) continue;
      if (a.pos.y - a.half.y < eps) {
        const fill = isInfill(a.kind);
        this.connect(i, -1, v3(a.pos.x, 0, a.pos.z), v3(0, -1, 0), a.half.x * 2, a.half.z * 2, {
          t1: v3(1, 0, 0),
          k: fill ? 0.05 : 1,
        });
      }
      for (let j = i + 1; j < M.length; j++) {
        const b = M[j];
        if (b.group !== a.group || !isAxisAligned(b.q)) continue;
        this.autoPair(i, j, eps);
      }
    }
  }

  private autoPair(i: number, j: number, eps: number): void {
    const a = this.members[i], b = this.members[j];
    const lo = v3(
      Math.max(a.pos.x - a.half.x, b.pos.x - b.half.x),
      Math.max(a.pos.y - a.half.y, b.pos.y - b.half.y),
      Math.max(a.pos.z - a.half.z, b.pos.z - b.half.z),
    );
    const hi = v3(
      Math.min(a.pos.x + a.half.x, b.pos.x + b.half.x),
      Math.min(a.pos.y + a.half.y, b.pos.y + b.half.y),
      Math.min(a.pos.z + a.half.z, b.pos.z + b.half.z),
    );
    const o = sub(hi, lo);
    if (o.x < -eps || o.y < -eps || o.z < -eps) return;
    const rule = pairRule(a, b);
    if (!rule) return;
    const p = mul(add(lo, hi), 0.5);
    let n: V3, t1: V3, w: number, h: number;
    if (o.y <= o.x && o.y <= o.z) {
      n = v3(0, Math.sign(b.pos.y - a.pos.y) || 1, 0); t1 = v3(1, 0, 0); w = o.x; h = o.z;
    } else if (o.x <= o.z) {
      n = v3(Math.sign(b.pos.x - a.pos.x) || 1, 0, 0); t1 = v3(0, 1, 0); w = o.y; h = o.z;
    } else {
      n = v3(0, 0, Math.sign(b.pos.z - a.pos.z) || 1); t1 = v3(1, 0, 0); w = o.x; h = o.y;
    }
    if (w * h < 0.004 || w < 0.03 || h < 0.03) return;
    // 填充墙与上方构件之间留缝，只作弱拉结
    let { k, s } = rule;
    if (rule.fill) {
      const f = isInfill(a.kind) ? a : b;
      const other = f === a ? b : a;
      const sits = Math.abs(n.y) > 0.5 && other.pos.y < f.pos.y;
      if (!sits) { k *= 0.2; s *= 0.4; }
    }
    this.connect(i, j, p, n, w, h, { t1, k, s });
  }

  /** 顶点高度 */
  height(group = 'main'): number {
    let h = 0;
    for (const m of this.members) if (m.group === group) h = Math.max(h, m.pos.y + supportHalf(m, v3(0, 1, 0)));
    return h;
  }
}

function pairRule(a: MemberDef, b: MemberDef): { k: number; s: number; fill: boolean } | null {
  const fa = isInfill(a.kind), fb = isInfill(b.kind);
  if (fa && fb) return null;
  if (fa || fb) return { k: 0.05, s: 1, fill: true };
  const pair = [a.kind, b.kind].sort().join('-');
  // 楼板荷载走“板 → 梁 → 柱”，板与板、板与柱之间不直接传力
  if (pair === 'slab-slab' || pair === 'column-slab' || pair === 'beam-beam') return null;
  return { k: 1, s: 1, fill: false };
}

export const memberMass = (m: MemberDef): number => 8 * m.half.x * m.half.y * m.half.z * MATERIALS[m.mat].density * (m.fill ?? 1);

// ───────────────────────── 通用建筑生成 ─────────────────────────

export interface FrameSpec {
  x: number;
  z: number;
  /** 柱网相对坐标 */
  xs: number[];
  zs: number[];
  floors: number;
  h: number;
  /** 首层层高（可更高） */
  h0?: number;
  col: number;
  beamW: number;
  beamH: number;
  slabT: number;
  colMat: MatId;
  beamMat: MatId;
  slabMat?: MatId;
  /** 每层每跨外墙样式 */
  facade?: (floor: number, side: 'x-' | 'x+' | 'z-' | 'z+', bay: number) => { mat: MatId; skin?: string; tint?: number; height?: number } | null;
  tint?: number;
}

export interface FrameIndex {
  /** cols[floor][ix][iz] */
  cols: number[][][];
  beams: number[];
  slabs: number[];
  infill: number[];
}

/** 柱—梁—板框架，荷载路径：板 → 梁 → 柱 → 地基 */
export function buildFrame(bp: Blueprint, s: FrameSpec): FrameIndex {
  const out: FrameIndex = { cols: [], beams: [], slabs: [], infill: [] };
  const from = bp.members.length;
  let y = 0;
  for (let f = 0; f < s.floors; f++) {
    const h = f === 0 && s.h0 ? s.h0 : s.h;
    const top = y + h;
    const layer: number[][] = [];
    for (let i = 0; i < s.xs.length; i++) {
      layer.push([]);
      for (let k = 0; k < s.zs.length; k++) {
        layer[i].push(bp.box('column', s.colMat, s.x + s.xs[i], y + h / 2, s.z + s.zs[k], s.col, h, s.col, { tint: s.tint }));
        bp.members[layer[i][k]].trimTop = s.slabT;
      }
    }
    out.cols.push(layer);
    const by = top - s.slabT - s.beamH / 2;
    for (let i = 0; i < s.xs.length; i++) {
      for (let k = 0; k < s.zs.length; k++) {
        if (i + 1 < s.xs.length) {
          const a = s.xs[i], b = s.xs[i + 1];
          out.beams.push(bp.box('beam', s.beamMat, s.x + (a + b) / 2, by, s.z + s.zs[k], b - a - s.col, s.beamH, s.beamW, { tint: s.tint }));
        }
        if (k + 1 < s.zs.length) {
          const a = s.zs[k], b = s.zs[k + 1];
          out.beams.push(bp.box('beam', s.beamMat, s.x + s.xs[i], by, s.z + (a + b) / 2, s.beamW, s.beamH, b - a - s.col, { tint: s.tint }));
        }
        if (i + 1 < s.xs.length && k + 1 < s.zs.length) {
          const a = s.xs[i], b = s.xs[i + 1], c = s.zs[k], d = s.zs[k + 1];
          // 边跨楼板外挑到柱外皮，立面更整齐
          const x0 = a - (i === 0 ? s.col / 2 : 0), x1 = b + (i + 2 === s.xs.length ? s.col / 2 : 0);
          const z0 = c - (k === 0 ? s.col / 2 : 0), z1 = d + (k + 2 === s.zs.length ? s.col / 2 : 0);
          out.slabs.push(bp.box('slab', s.slabMat ?? 'concrete', s.x + (x0 + x1) / 2, top - s.slabT / 2, s.z + (z0 + z1) / 2, x1 - x0, s.slabT, z1 - z0, { tint: s.tint }));
          bp.members[bp.members.length - 1].trimPlan = s.col / 2 + 0.05;
        }
      }
    }
    if (s.facade) {
      const clear = h - s.slabT - s.beamH;
      const t = Math.min(0.16, s.col * 0.5);
      const put = (side: 'x-' | 'x+' | 'z-' | 'z+', bay: number, cx: number, cz: number, lx: number, lz: number): void => {
        const w = s.facade!(f, side, bay);
        if (!w) return;
        const hh = (w.height ?? 1) * clear;
        out.infill.push(bp.box('infill', w.mat, cx, y + hh / 2, cz, lx, hh, lz, { skin: w.skin, tint: w.tint }));
      };
      for (let i = 0; i + 1 < s.xs.length; i++) {
        const cx = s.x + (s.xs[i] + s.xs[i + 1]) / 2;
        const lx = s.xs[i + 1] - s.xs[i] - s.col;
        put('z-', i, cx, s.z + s.zs[0], lx, t);
        put('z+', i, cx, s.z + s.zs[s.zs.length - 1], lx, t);
      }
      for (let k = 0; k + 1 < s.zs.length; k++) {
        const cz = s.z + (s.zs[k] + s.zs[k + 1]) / 2;
        const lz = s.zs[k + 1] - s.zs[k] - s.col;
        put('x-', k, s.x + s.xs[0], cz, t, lz);
        put('x+', k, s.x + s.xs[s.xs.length - 1], cz, t, lz);
      }
    }
    y = top;
  }
  bp.autoConnect(from);
  return out;
}

/** 双坡屋面：檩条放在山墙/纵墙顶上，瓦板斜铺 */
export function gableRoof(bp: Blueprint, cx: number, cz: number, lenX: number, spanZ: number, y: number, rise: number, supports: number[], bays: number, mat: MatId = 'tile'): number[] {
  const ids: number[] = [];
  const over = 0.35;
  const half = spanZ / 2 + over;
  const slope = Math.atan2(rise, half);
  const L = Math.hypot(rise, half);
  const t = 0.14;
  // 屋脊梁由两端与中间的短柱支撑
  const ridge = bp.box('beam', 'wood', cx, y + rise - 0.1, cz, lenX, 0.2, 0.18);
  ids.push(ridge);
  for (let i = 0; i < bays; i++) {
    const w = lenX / bays;
    const x = cx - lenX / 2 + w * (i + 0.5);
    for (const sgn of [-1, 1]) {
      const q = qAxis(v3(1, 0, 0), sgn * slope);
      const c = v3(x, y + rise / 2 + t / 2 + 0.02, cz + (sgn * half) / 2);
      const id = bp.box('roof', mat, c.x, c.y, c.z, w - 0.02, t, L, { q });
      ids.push(id);
      bp.connect(id, ridge, v3(x, y + rise, cz + sgn * 0.05), v3(0, 0, -sgn), w * 0.9, t, { t1: v3(1, 0, 0) });
      // 檐口落在下方支座上
      const ez = cz + sgn * (spanZ / 2);
      for (const sid of supports) {
        const m = bp.members[sid];
        const ox = Math.min(x + w / 2, m.pos.x + m.half.x) - Math.max(x - w / 2, m.pos.x - m.half.x);
        if (ox < 0.1 || Math.abs(m.pos.z - ez) > m.half.z + 0.15) continue;
        const px = (Math.min(x + w / 2, m.pos.x + m.half.x) + Math.max(x - w / 2, m.pos.x - m.half.x)) / 2;
        bp.connect(id, sid, v3(px, m.pos.y + m.half.y, ez), v3(0, -1, 0), ox, 0.18, { t1: v3(1, 0, 0) });
      }
    }
  }
  // 山墙短柱
  for (const sid of supports) {
    const m = bp.members[sid];
    if (Math.abs(m.pos.z - cz) > m.half.z || m.half.z < m.half.x) continue;
    const top = m.pos.y + m.half.y;
    const hh = y + rise - 0.2 - top;
    if (hh < 0.15) continue;
    const id = bp.box('post', 'wood', m.pos.x, top + hh / 2, cz, 0.18, hh, 0.18);
    ids.push(id);
    bp.connect(id, sid, v3(m.pos.x, top, cz), v3(0, -1, 0), 0.18, 0.18);
    bp.connect(id, ridge, v3(m.pos.x, top + hh, cz), v3(0, 1, 0), 0.18, 0.18);
  }
  return ids;
}
