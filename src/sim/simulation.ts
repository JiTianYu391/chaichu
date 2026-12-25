/**
 * 拆除模拟主体。把承重求解器（LoadSystem）与 Rapier 刚体世界接起来：
 *
 *  - 仍与地基相连的构件：全部挂在一个固定刚体上（合并计算），由 LoadSystem 判断是否超载；
 *  - 与地基断开的连通块：变成一个动态刚体，交给 Rapier 下落；
 *  - 撞击力沿连接逐层传递，超过连接强度就再次断裂，形成二次破坏；
 *  - 停稳但仍成块站立的结构，会以接触点为支座重新做承重分析。
 *
 * 不依赖 DOM / Three.js，Node 里可直接跑。
 */
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { type Q4, Rng, type V3, add, clamp, cross, dist, dot, len, mul, norm, qConj, qMul, qRot, sub, tangents, v3 } from '../core/math';
import { MATERIALS, type MatId, type Material } from '../core/materials';
import { type Blueprint, type JointDef, type MemberDef, TRUSS_SKINS, isInfill, memberMass, supportHalf } from './blueprint';
import { type JointStress, LoadSystem, type LoadJoint, type LoadNode } from './loadSystem';

type Rapier = typeof RAPIER_NS;
export const DT = 1 / 60;

export interface Piece {
  id: number;
  mat: MatId;
  half: V3;
  chunk: boolean;
  member: Member | null;
  group: string;
  body: Body;
  /** 相对刚体的局部位姿 */
  lp: V3;
  lq: Q4;
  collider: RAPIER_NS.Collider | null;
  born: number;
  dead: number;
  /** 被切成更小的构件替代（渲染时直接隐藏，不做消散） */
  replaced?: boolean;
  seed: number;
  tint?: number;
  skin?: string;
  mass: number;
  /** 已经没入水中 */
  wet?: boolean;
}

export interface Body {
  id: number;
  rb: RAPIER_NS.RigidBody;
  dynamic: boolean;
  pieces: Piece[];
  mass: number;
  p: V3;
  q: Q4;
  /** 上一 tick 位姿，供渲染插值 */
  pp: V3;
  pq: Q4;
  /** 本 tick 物理步之前的速度 */
  lv: V3;
  av: V3;
  awake: boolean;
  still: number;
  /** 压在哪些静态构件上：成员 id → 平滑后的力 */
  supports: Map<number, V3>;
  dirty: boolean;
  /** 停稳后的承重分析 */
  rest: StaticSystem | null;
  restDone: boolean;
  isBall: boolean;
  /** 没入水中的质量比例 */
  wet: number;
  /** 车辆：撞击按工具处理 */
  isVehicle: boolean;
  /** 可拾取物品 */
  item: string | null;
  born: number;
  calm: boolean;
  /** 已施加的失稳扰动次数 */
  nudges: number;
  /** 平滑后的接触力合计（N），判断是否正被重物压着 */
  press: number;
  /** 本 tick 因接触损失的速度（m/s），即实际受到的冲量 / 质量 */
  dv: number;
  /** 定向倾倒初期绕残余支承边缘转动的塑性铰 */
  hinge: { joint: RAPIER_NS.ImpulseJoint; at: V3; dir: V3; until: number; tilt0: number } | null;
  /** 运动中的内力分析 */
  flight: Flight | null;
}

/** 脱落结构的内力分析：在随体坐标里求解，刚度矩阵不变，只更新荷载 */
interface Flight {
  sys: StaticSystem;
  /** 各构件受到的接触力（世界坐标，指数平滑） */
  touch: Map<number, V3>;
  next: number;
}

export interface Member {
  id: number;
  def: MemberDef;
  mat: Material;
  mass: number;
  integrity: number;
  /** split：已被切成更小的构件，自身不再计入 */
  state: 'attached' | 'loose' | 'gone' | 'split';
  joints: number[];
  piece: Piece;
  util: number;
  /** 爆破会降低钢材回收率 */
  salvage: number;
  hitForce: V3;
  hitTicks: number;
  cap: number;
  /** 板状构件上的局部损伤（局部坐标） */
  dents: { l: V3; d: number }[];
}

export interface Joint {
  id: number;
  /** 因超载断裂的 tick；被工具拆掉的为 -1 */
  failed: number;
  def: JointDef;
  health: number;
  alive: boolean;
  util: number;
}

interface StaticSystem {
  group: string;
  ids: number[];
  load: LoadSystem | null;
  jointIds: number[];
  topoDirty: boolean;
  stiffDirty: boolean;
  extDirty: boolean;
  cooldown: number;
  body: Body | null;
  /** 支座构件（停稳块用） */
  settled: boolean;
}

export type FxEvent =
  | { t: 'break'; pos: V3; mat: MatId; size: number; vel: number }
  | { t: 'impact'; pos: V3; mat: MatId; energy: number }
  | { t: 'crack'; pos: V3; mat: MatId; util: number }
  | { t: 'explosion'; pos: V3; power: number }
  | { t: 'hit'; pos: V3; normal: V3; mat: MatId; tool: 'hammer' | 'breaker' | 'ball' }
  /** 落水：mass 是入水那块的质量，v 是入水速度 */
  | { t: 'splash'; pos: V3; mass: number; v: number }
  | { t: 'collapse'; pos: V3; mass: number };

export interface Charge {
  id: number;
  piece: Piece;
  /** 局部坐标附着点与法线 */
  lp: V3;
  ln: V3;
  power: number;
  delay: number;
  fired: boolean;
}

export type BallMode = 'hold' | 'swing' | 'free';
export interface BallState {
  body: Body;
  radius: number;
  mass: number;
  tip: V3;
  rope: number;
  mode: BallMode;
  /** 摆动平面内的水平方向（指向目标） */
  dir: V3;
  angle: number;
  since: number;
}

export interface SimOptions {
  maxAwake?: number;
  seed?: number;
  /** 各连接分组的设计利用率（强度校准目标） */
  targets?: Record<string, number>;
  /** 直接指定强度系数、不参与校准的分组（如箍筋、斜撑等构造连接） */
  fixed?: Record<string, number>;
  /** 开工前就有的损伤（构件下标 → 0..1）：强度按完好时设计，随后才削弱 */
  wear?: Record<number, number>;
  groundHalf?: number;
  /** 固定不动的凸体（土坡、瓦砾堆）的顶点 */
  solids?: Float32Array[];
  /** 码头外的海：x 大于 quay 的地方是水，水面 level，海床 bed */
  sea?: { quay: number; level: number; bed: number };
  /** 构件耐打倍数：工具与爆破的伤害除以它 */
  tough?: number;
}

export interface Metrics {
  /** 目标建筑总质量 kg */
  total: number;
  /** 0..1 拆除比例 */
  demolished: number;
  /** 受保护建筑损坏比例 0..1 */
  neighborDamage: number;
  /** 已脱落目标构件中的钢材（kg，计回收率） */
  steel: number;
  /** 目标建筑仍站立的最高点 */
  standing: number;
  awake: number;
  bodies: number;
}

/** 塑性铰转到这个角度（弧度）后彻底撕脱 */
const HINGE_RELEASE = 0.6;
const MARGIN = 0.015;
/** 接触力平滑系数：约 8 个 tick，滤掉瞬时尖峰 */
const FLIGHT_MIX = 0.12;
/** 残余支承的有效抗压强度折减：风化、开裂、局部承压 */
const CRUSH = 0.4;

export class Simulation {
  readonly world: RAPIER_NS.World;
  private events: RAPIER_NS.EventQueue;
  tick = 0;
  members: Member[] = [];
  joints: Joint[] = [];
  pieces: Piece[] = [];
  bodies: Body[] = [];
  systems: StaticSystem[] = [];
  fx: FxEvent[] = [];
  charges: Charge[] = [];
  ball: BallState | null = null;
  maxAwake: number;
  /** 起爆开始的 tick；-1 未起爆 */
  detonateTick = -1;
  metrics: Metrics = { total: 0, demolished: 0, neighborDamage: 0, steel: 0, standing: 0, awake: 0, bodies: 0 };
  readonly height0: number;
  /** 任何破坏发生前为 false */
  disturbed = false;
  /** 物理步与承重求解耗时（ms，滑动平均） */
  perf = { load: 0, physics: 0 };
  peakUtil = 0;
  /** 局部打穿最多新增的构件数，超出后退回整件损伤 */
  carveBudget = 320;
  /** 打穿部分的质量与钢材（按归属统计） */
  private carved = { main: 0, steel: 0, other: 0 };
  private inherit = new Map<number, { parent: number; off: V3 }>();

  private byCollider = new Map<number, Piece>();
  private rng: Rng;
  private ropeJoint: RAPIER_NS.ImpulseJoint | null = null;
  private anchor: RAPIER_NS.RigidBody | null = null;
  /** 塑性铰的固定端（原点处的固定刚体） */
  private pivot: RAPIER_NS.RigidBody;
  private nextPiece = 0;
  private nextBody = 0;
  private nextCharge = 1;
  private lastBlast = -1000;
  private awake = 0;
  private pendingBlast: { pos: V3; power: number; tick: number }[] = [];
  private st: JointStress = { N: 0, V: 0, M: 0, util: 0, mode: 'compression' };

  private readonly tough: number;

  constructor(private R: Rapier, readonly bp: Blueprint, opt: SimOptions = {}) {
    this.tough = opt.tough ?? 1;
    this.rng = new Rng(opt.seed ?? 7);
    this.maxAwake = opt.maxAwake ?? 220;
    this.height0 = bp.height('main');
    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = DT;
    this.events = new R.EventQueue(true);
    const gh = opt.groundHalf ?? 260;
    const gb = this.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.pivot = gb;
    const sea = (this.sea = opt.sea ?? null);
    if (sea) {
      // 码头一块、海床一块；岸边一道矮护坎
      const D = 1 - sea.bed, w = (gh + sea.quay) / 2;
      this.world.createCollider(R.ColliderDesc.cuboid(w, D / 2, gh).setTranslation(sea.quay - w, -D / 2, 0).setFriction(0.8), gb);
      this.world.createCollider(R.ColliderDesc.cuboid(gh, 1, gh).setTranslation(0, sea.bed - 1, 0).setFriction(0.8), gb);
      this.world.createCollider(R.ColliderDesc.cuboid(0.55, 0.17, 90).setTranslation(sea.quay - 0.4, 0.17, 0).setFriction(0.8), gb);
    } else this.world.createCollider(R.ColliderDesc.cuboid(gh, 1, gh).setTranslation(0, -1, 0).setFriction(0.8), gb);

    for (const pts of opt.solids ?? []) { const d = R.ColliderDesc.convexHull(pts); if (d) this.world.createCollider(d.setFriction(0.9), gb); }

    const groups = [...new Set(bp.members.map((m) => m.group))];
    const bodyOf = new Map<string, Body>();
    for (const g of groups) bodyOf.set(g, this.makeBody(R.RigidBodyDesc.fixed(), false));
    bp.members.forEach((def, id) => {
      const mat = MATERIALS[def.mat];
      const m: Member = {
        id, def, mat, mass: memberMass(def), integrity: 1, state: 'attached', joints: [],
        piece: null as unknown as Piece, util: 0, salvage: 1, hitForce: v3(), hitTicks: 0,
        cap: impactCap(def, mat), dents: [],
      };
      m.piece = this.addPiece(bodyOf.get(def.group)!, def.mat, def.half, def.pos, def.q, m, def.group, false);
      m.piece.tint = def.tint;
      m.piece.skin = def.skin;
      this.members.push(m);
    });
    bp.joints.forEach((def, id) => {
      this.joints.push({ id, def: { ...def }, health: 1, alive: true, util: 0, failed: -1 });
      this.members[def.a].joints.push(id);
      if (def.b >= 0) this.members[def.b].joints.push(id);
    });
    for (const g of groups) {
      const ids = this.members.filter((m) => m.def.group === g).map((m) => m.id);
      this.systems.push({ group: g, ids, load: null, jointIds: [], topoDirty: true, stiffDirty: false, extDirty: false, cooldown: 0, body: null, settled: false });
    }
    this.calibrate(opt.targets ?? {}, opt.fixed ?? {});
    for (const [i, w] of Object.entries(opt.wear ?? {})) this.members[Number(i)].integrity = clamp(1 - w, 0.1, 1);
    for (const m of this.members) if (m.def.group === 'main') this.metrics.total += m.mass;
    this.world.step(this.events);
    this.updateMetrics();
  }

  // ───────────── 刚体与碎块 ─────────────

  private makeBody(desc: RAPIER_NS.RigidBodyDesc, dynamic: boolean): Body {
    const rb = this.world.createRigidBody(desc);
    const p = rb.translation(), q = rb.rotation();
    const b: Body = {
      id: this.nextBody++, rb, dynamic, pieces: [], mass: 0,
      p: v3(p.x, p.y, p.z), q: { ...q }, pp: v3(p.x, p.y, p.z), pq: { ...q },
      lv: v3(), av: v3(), awake: dynamic, still: 0, supports: new Map(), dirty: false,
      rest: null, restDone: false, isBall: false, wet: 0, isVehicle: false, item: null, born: this.tick, calm: false, nudges: 0, press: 0, dv: 0, hinge: null, flight: null,
    };
    this.bodies.push(b);
    return b;
  }

  private addPiece(body: Body, mat: MatId, half: V3, lp: V3, lq: Q4, member: Member | null, group: string, chunk: boolean, fill = member?.def.fill ?? 1): Piece {
    const pc: Piece = {
      id: this.nextPiece++, mat, half, chunk, member, group, body, lp, lq,
      collider: null, born: this.tick, dead: -1, seed: this.rng.next(),
      mass: 8 * half.x * half.y * half.z * MATERIALS[mat].density * fill,
    };
    this.pieces.push(pc);
    this.attach(pc, body, lp, lq);
    return pc;
  }

  private attach(pc: Piece, body: Body, lp: V3, lq: Q4): void {
    const R = this.R;
    const m = pc.member?.def.kind === 'ring' ? 0.04 : MARGIN;
    // 竖向几乎不留缝：否则上部脱离时会先自由落下几厘米，把本该当支点的墙墩砸碎
    const my = pc.member?.def.kind === 'ring' ? 0.006 : MARGIN;
    const h = pc.half;
    // 碰撞盒略缩小，保证相邻构件脱离时不会互相弹开
    const trim = Math.min(pc.member?.def.trimTop ?? 0, h.y) / 2;
    const c = trim ? sub(lp, qRot(lq, v3(0, trim, 0))) : lp;
    const tp = pc.member?.def.trimPlan ?? 0;
    const plan = (e: number): number => Math.max(0.02, e - (e > 0.9 ? Math.max(m, tp) : m));
    const desc = R.ColliderDesc.cuboid(plan(h.x), Math.max(0.02, h.y - trim - my), plan(h.z))
      .setTranslation(c.x, c.y, c.z)
      .setRotation(lq)
      .setMass(pc.mass)
      .setFriction(0.65)
      .setRestitution(0.05)
      .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(2500);
    pc.collider = this.world.createCollider(desc, body.rb);
    pc.body = body;
    pc.lp = lp;
    pc.lq = lq;
    body.pieces.push(pc);
    body.mass += pc.mass;
    this.byCollider.set(pc.collider.handle, pc);
  }

  private detachPiece(pc: Piece): void {
    if (pc.collider) {
      this.byCollider.delete(pc.collider.handle);
      this.world.removeCollider(pc.collider, true);
      pc.collider = null;
    }
    const b = pc.body;
    const i = b.pieces.indexOf(pc);
    if (i >= 0) { b.pieces.splice(i, 1); b.mass -= pc.mass; }
  }

  private killPiece(pc: Piece): void {
    if (pc.dead >= 0) return;
    this.detachPiece(pc);
    pc.dead = this.tick;
    if (pc.body.dynamic && pc.body.pieces.length === 0) this.removeBody(pc.body);
  }

  private removeBody(b: Body): void {
    const i = this.bodies.indexOf(b);
    if (i < 0) return;
    this.bodies.splice(i, 1);
    this.world.removeRigidBody(b.rb);
  }

  piecePos(pc: Piece): V3 { return add(pc.body.p, qRot(pc.body.q, pc.lp)); }
  pieceRot(pc: Piece): Q4 { return qMul(pc.body.q, pc.lq); }

  private velAt(b: Body, p: V3, pre: boolean): V3 {
    const lv = pre ? b.lv : cp(b.rb.linvel());
    const av = pre ? b.av : cp(b.rb.angvel());
    return add(lv, cross(av, sub(p, b.p)));
  }

  /** 用一组碎块建立新动态刚体（原点取质心） */
  private spawnBody(pcs: Piece[], lv: V3, av: V3): Body {
    let M = 0;
    let c = v3();
    const pose = pcs.map((pc) => ({ pc, p: this.piecePos(pc), q: this.pieceRot(pc) }));
    for (const o of pose) { c = add(c, mul(o.p, o.pc.mass)); M += o.pc.mass; }
    c = mul(c, 1 / Math.max(M, 1e-6));
    const small = pcs.length === 1;
    const desc = this.R.RigidBodyDesc.dynamic()
      .setTranslation(c.x, c.y, c.z)
      .setLinvel(lv.x, lv.y, lv.z)
      .setAngvel(av)
      .setLinearDamping(0.05)
      .setAngularDamping(small ? 0.6 : 0.15);
    const b = this.makeBody(desc, true);
    b.lv = lv; b.av = av;
    for (const o of pose) {
      const old = o.pc.body;
      this.detachPiece(o.pc);
      this.attach(o.pc, b, sub(o.p, c), o.q);
      if (old.dynamic && old.pieces.length === 0) this.removeBody(old);
    }
    this.awake++;
    return b;
  }

  // ───────────── 承重 ─────────────

  private buildLoad(ids: number[], supports: LoadJoint[] = [], local = false): { load: LoadSystem; jointIds: number[] } {
    const index = new Map<number, number>();
    const nodes: LoadNode[] = [];
    const world = ids.map((id) => {
      const m = this.members[id];
      if (local) return { p: m.piece.lp, dq: qMul(m.piece.lq, qConj(m.def.q)) };
      const moved = m.state === 'loose';
      return { p: moved ? this.piecePos(m.piece) : m.def.pos, dq: moved ? qMul(this.pieceRot(m.piece), qConj(m.def.q)) : null };
    });
    ids.forEach((id, i) => {
      index.set(id, i);
      nodes.push({ pos: world[i].p, mass: this.members[id].mass, ext: v3() });
    });
    const joints: LoadJoint[] = [];
    const jointIds: number[] = [];
    ids.forEach((id, i) => {
      for (const jid of this.members[id].joints) {
        const J = this.joints[jid];
        if (!J.alive || J.def.a !== id) continue;
        const d = J.def;
        const bi = d.b < 0 ? -1 : index.get(d.b);
        if (bi === undefined) continue;
        const A = this.members[d.a].mat;
        const B = d.b >= 0 ? this.members[d.b].mat : A;
        const dq = world[i].dq;
        const m = this.members[id];
        const p = dq ? add(world[i].p, qRot(dq, sub(d.p, m.def.pos))) : d.p;
        // 静载校准会把只受很小力的次要连接调得很弱；整体运动时受力方式变了，按构造下限取值
        const sf = local ? Math.max(d.s, A.id === 'steel' && B.id === 'steel' ? 0.35 : 0.12) : d.s;
        joints.push({
          a: i, b: bi, p,
          n: dq ? qRot(dq, d.n) : d.n, t1: dq ? qRot(dq, d.t1) : d.t1, t2: dq ? qRot(dq, d.t2) : d.t2,
          w: d.w, h: d.h, L: d.L, k: d.k, bend: d.bend,
          E: (2 * A.E * B.E) / (A.E + B.E),
          fc: Math.min(A.fc, B.fc) * sf, ft: Math.min(A.ft, B.ft) * sf, fv: Math.min(A.fv, B.fv) * sf,
          eff: this.jointEff(J),
        });
        jointIds.push(jid);
      }
    });
    if (local) {
      // 荷载自平衡，任选一点钉住即可消除刚体位移，钉点反力为零，不影响内力
      let i = 0;
      const c = mul(nodes.reduce((s, n) => add(s, mul(n.pos, n.mass)), v3()), 1 / nodes.reduce((s, n) => s + n.mass, 0));
      nodes.forEach((n, k) => { if (len(sub(n.pos, c)) < len(sub(nodes[i].pos, c))) i = k; });
      joints.push({ a: i, b: -1, p: nodes[i].pos, n: v3(0, -1, 0), t1: v3(1, 0, 0), t2: v3(0, 0, 1), w: 1, h: 1, L: 1, k: 1, bend: 1, E: 2e10, fc: 1e15, ft: 1e15, fv: 1e15, eff: 1 });
      jointIds.push(-1);
    }
    for (const s of supports) { joints.push(s); jointIds.push(-1); }
    return { load: new LoadSystem(nodes, joints), jointIds };
  }

  private jointEff(J: Joint): number {
    const a = this.members[J.def.a].integrity;
    const b = J.def.b >= 0 ? this.members[J.def.b].integrity : 1;
    return J.health * Math.min(a, b);
  }

  /**
   * 结构设计校准：先对完好结构求一次解，再按连接类别缩放强度，使每一类中
   * 受力最大的连接恰好达到目标利用率。等价于工程师按设计荷载选截面，
   * 既保证静置稳定，又让关键构件失效时邻近构件真的扛不住。
   */
  private calibrate(targets: Record<string, number>, fixed: Record<string, number>): void {
    for (const sys of this.systems) {
      const { load, jointIds } = this.buildLoad(sys.ids);
      load.solve(1e-6);
      const peak = new Map<string, number>();
      jointIds.forEach((jid, k) => {
        const u = load.stress(k, this.st).util;
        const c = this.joints[jid].def.cls;
        peak.set(c, Math.max(peak.get(c) ?? 0, u));
      });
      for (const jid of jointIds) {
        const d = this.joints[jid].def;
        const kinds = d.cls.split(':')[1];
        const fx = fixed[d.cls] ?? fixed[kinds];
        if (fx !== undefined) { d.s = fx; continue; }
        // 受保护建筑留足余量，只有真正被砸到才会坏
        const t = targets[d.cls] ?? targets[kinds] ?? (sys.group !== 'main' ? 0.06 : kinds.includes('infill') ? 0.25 : 0.5);
        const u = peak.get(d.cls)! / d.s;
        d.s *= clamp(u / t, 0.01, 6);
      }
    }
  }

  private solveStatic(sys: StaticSystem): void {
    if (sys.topoDirty) {
      sys.topoDirty = false;
      this.splitFromGround(sys);
      sys.ids = sys.ids.filter((id) => this.members[id].state === 'attached');
      if (sys.ids.length === 0) { sys.load = null; return; }
      const old = sys.load;
      const oldIds = old ? sys.jointIds : null;
      const warm = old && oldIds ? this.warmStart(sys, old) : undefined;
      const r = this.buildLoad(sys.ids);
      if (warm) r.load.u.set(warm);
      sys.load = r.load;
      sys.jointIds = r.jointIds;
      this.nodeIds.set(sys, sys.ids.slice());
      this.applyExt(sys);
      sys.settled = false;
    }
    const load = sys.load;
    if (!load) return;
    if (sys.stiffDirty) {
      sys.stiffDirty = false;
      sys.jointIds.forEach((jid, k) => { if (jid >= 0) load.joints[k].eff = this.jointEff(this.joints[jid]); });
      load.refreshStiffness();
      sys.settled = false;
    }
    if (sys.extDirty && (load.converged || sys.cooldown <= 0)) {
      sys.extDirty = false;
      sys.cooldown = 6;
      if (this.applyExt(sys)) { load.restart(); sys.settled = false; }
    }
    sys.cooldown--;
    if (sys.settled) return;
    const k = clamp(Math.round(60000 / Math.max(1, load.nj)), 30, 160);
    if (load.iterate(k, 2e-3)) {
      sys.settled = true;
      this.evaluate(sys);
    }
  }

  private nodeIds = new Map<StaticSystem, number[]>();

  private warmStart(sys: StaticSystem, old: LoadSystem): Float64Array | undefined {
    const prev = this.nodeIds.get(sys);
    if (!prev || prev.length !== old.n) return undefined;
    const at = new Map<number, number>();
    prev.forEach((id, i) => at.set(id, i));
    const u = new Float64Array(sys.ids.length * 6);
    sys.ids.forEach((id, i) => {
      let o = at.get(id);
      if (o !== undefined) { u.set(old.u.subarray(o * 6, o * 6 + 6), i * 6); return; }
      // 新切出的子构件：沿用母构件的刚体位移
      const h = this.inherit.get(id);
      o = h && at.get(h.parent);
      if (!h || o === undefined) return;
      const U = old.u.subarray(o * 6, o * 6 + 6);
      u[i * 6] = U[0] + U[4] * h.off.z - U[5] * h.off.y;
      u[i * 6 + 1] = U[1] + U[5] * h.off.x - U[3] * h.off.z;
      u[i * 6 + 2] = U[2] + U[3] * h.off.y - U[4] * h.off.x;
      u[i * 6 + 3] = U[3]; u[i * 6 + 4] = U[4]; u[i * 6 + 5] = U[5];
    });
    return u;
  }

  /** 把冲击力和压在上面的废墟重量写进外荷载；有明显变化返回 true */
  private applyExt(sys: StaticSystem): boolean {
    const load = sys.load!;
    let changed = false;
    const sum = new Map<number, V3>();
    for (const b of this.bodies) {
      if (!b.dynamic || b.supports.size === 0) continue;
      for (const [id, f] of b.supports) {
        const s = sum.get(id);
        if (s) { s.x += f.x; s.y += f.y; s.z += f.z; } else sum.set(id, { ...f });
      }
    }
    sys.ids.forEach((id, i) => {
      const m = this.members[id];
      const e = sum.get(id) ?? v3();
      if (m.hitTicks > 0) { e.x += m.hitForce.x; e.y += m.hitForce.y; e.z += m.hitForce.z; }
      const o = load.nodes[i].ext;
      if (Math.abs(e.x - o.x) + Math.abs(e.y - o.y) + Math.abs(e.z - o.z) > 0.04 * m.mass * 9.81 + 800) {
        o.x = e.x; o.y = e.y; o.z = e.z;
        changed = true;
      }
    });
    return changed;
  }

  /** 收敛后逐连接检查，超载者受损或断裂 */
  private evaluate(sys: StaticSystem): void {
    const load = sys.load!;
    for (const id of sys.ids) this.members[id].util = 0;
    let max = 0;
    const util = new Float64Array(load.nj);
    const modes: JointStress['mode'][] = [];
    const g = sys.body && !sys.body.rest ? sys.body.hinge : null;
    const zone = g ? { at: qRot(qConj(sys.body!.q), sub(g.at, sys.body!.p)), up: v3(0, 1, 0), h: clamp((sys.body!.p.y - g.at.y) * 0.3, 1.5, 6) } : null;
    for (let k = 0; k < load.nj; k++) {
      const s = load.stress(k, this.st);
      util[k] = s.util;
      modes.push(s.mode);
      const jid = sys.jointIds[k];
      if (jid < 0) continue;
      const J = this.joints[jid];
      // 铰线附近本来就是压溃的塑性区，反力如何分布无从谈起，不在这里判断
      if (zone && dot(sub(load.joints[k].p, zone.at), zone.up) < zone.h) { util[k] = 0; continue; }
      J.util = s.util;
      const a = this.members[J.def.a];
      a.util = Math.max(a.util, s.util);
      if (J.def.b >= 0) { const b = this.members[J.def.b]; b.util = Math.max(b.util, s.util); }
    }
    for (let k = 0; k < load.nj; k++) if (sys.jointIds[k] >= 0 && util[k] > max) max = util[k];
    if (!sys.body) this.peakUtil = max;
    if (max <= 1 || !this.disturbed) return;
    // 结构响应远慢于起爆间隔：同一组药包响完再判断超载，毫秒差不会决定倒向
    if (!sys.body && this.tick - this.lastBlast < 12) { sys.stiffDirty = true; return; }
    // 只处理最危险的一小批，其余等荷载重新分配后再判断：
    // 先断的地方卸载，其他部位往往因此保住，上部得以成块下落
    const hot: number[] = [];
    for (let k = 0; k < load.nj; k++) if (util[k] > 1) hot.push(k);
    hot.sort((a, b) => util[b] - util[a]);
    // 受力并列的一起断，否则对称结构会被舍入误差带偏方向
    let n = Math.min(hot.length, Math.max(4, Math.ceil(hot.length * 0.12)));
    while (n < hot.length && util[hot[n]] > util[hot[n - 1]] * 0.93) n++;
    hot.length = n;
    for (const k of hot) {
      const jid = sys.jointIds[k];
      if (jid < 0) continue;
      const J = this.joints[jid];
      if (!J.alive) continue;
      const over = util[k] - 1;
      if (modes[k] === 'compression') {
        const a = this.members[J.def.a];
        const b = J.def.b >= 0 ? this.members[J.def.b] : null;
        const weak = b && b.integrity < a.integrity ? b : a;
        const target = b && isInfill(a.def.kind) !== isInfill(b.def.kind) ? (isInfill(a.def.kind) ? a : b) : weak;
        J.health -= 0.18 + 0.7 * over;
        // 细长柱压坏即失稳退出工作；筒壁砌体与型钢支腿压坏后仍留在原位，成为倾倒时的支点
        if (target.def.kind === 'ring' || target.def.kind === 'leg') target.integrity = Math.max(0.5, target.integrity - 0.1);
        else this.hurt(target, 0.16 + 0.6 * over, 'load');
      } else {
        J.health -= 0.3 + 0.9 * over;
      }
      this.fx.push({ t: 'crack', pos: sys.body ? this.piecePos(this.members[J.def.a].piece) : J.def.p, mat: this.members[J.def.a].def.mat, util: util[k] });
      if (J.health <= 0.1) { J.failed = this.tick; this.breakJoint(J); }
      sys.stiffDirty = true;
    }
  }

  private breakJoint(J: Joint): void {
    if (!J.alive) return;
    J.alive = false;
    J.health = 0;
    const a = this.members[J.def.a];
    this.markTopo(a);
    if (J.def.b >= 0) this.markTopo(this.members[J.def.b]);
  }

  private markTopo(m: Member): void {
    if (m.state === 'attached') { const s = this.sysOf(m); if (s) s.topoDirty = true; }
    else if (m.state === 'loose') { m.piece.body.dirty = true; m.piece.body.rest = null; m.piece.body.restDone = false; m.piece.body.flight = null; }
  }

  private markStiff(m: Member): void {
    if (m.state === 'attached') { const s = this.sysOf(m); if (s) s.stiffDirty = true; }
    else if (m.state === 'loose') { const b = m.piece.body; b.rest = null; b.restDone = false; if (b.flight) b.flight.sys.stiffDirty = true; }
  }

  private sysOf(m: Member): StaticSystem | undefined {
    return this.systems.find((s) => s.group === m.def.group);
  }

  /** 从地基出发遍历，未到达的连通块脱离为动态刚体 */
  private splitFromGround(sys: StaticSystem): void {
    const seen = new Set<number>();
    const stack: number[] = [];
    for (const id of sys.ids) {
      const m = this.members[id];
      if (m.state !== 'attached') continue;
      if (m.joints.some((j) => this.joints[j].alive && this.joints[j].def.b < 0)) { seen.add(id); stack.push(id); }
    }
    this.flood(stack, seen, 'attached');
    const rest = sys.ids.filter((id) => this.members[id].state === 'attached' && !seen.has(id));
    if (rest.length === 0) return;
    for (const comp of this.components(rest)) {
      const pcs = comp.map((id) => this.members[id].piece);
      const b = this.spawnBody(pcs, v3(), v3());
      for (const id of comp) { this.members[id].state = 'loose'; this.members[id].util = 0; }
      if (b.mass > 1500) this.fx.push({ t: 'collapse', pos: b.p, mass: b.mass });
      if (b.mass > 3000) this.hingeTopple(b, comp);
    }
  }

  /**
   * 定向倾倒：高耸结构（筒壁、钢支腿）被切掉一侧后，剩余支承先屈服再断开，
   * 屈服处像铰链一样让上部绕支承边缘转过去。这里用超载断开的支承点求出铰线：
   * 倒向 = 残余支承中心指向重心的方向，铰线过该方向上最靠前的支承点。
   * 重心仍在支承范围内（四周一起压坏）则没有铰，直接下坐。
   */
  private hingeTopple(b: Body, comp: number[]): void {
    const inside = new Set(comp);
    const slim = (m: Member): boolean => m.def.kind === 'ring' || m.def.kind === 'leg';
    const ps: { p: V3; J: JointDef; m: Member }[] = [];
    for (const id of comp) {
      for (const jid of this.members[id].joints) {
        const J = this.joints[jid];
        if (J.failed < 0 || this.tick - J.failed > 240 || Math.abs(J.def.n.y) < 0.7) continue;
        const o = J.def.a === id ? J.def.b : J.def.a;
        // 已被工具削弱过的那几根先失效，算不上支承
        const sup = slim(this.members[id]) ? this.members[id] : o >= 0 && slim(this.members[o]) ? this.members[o] : null;
        if (!sup || sup.integrity < 0.74) continue;
        if (o >= 0 && (inside.has(o) || this.members[o].state !== 'attached' || this.members[o].def.pos.y > this.members[id].def.pos.y)) continue;
        // 悬在旁边、脚下已经没有东西的残块不算支承
        if (o >= 0 && !this.members[o].joints.some((k) => { const Q = this.joints[k]; const u = Q.def.a === o ? Q.def.b : Q.def.a; return Q.alive && Math.abs(Q.def.n.y) > 0.7 && (u < 0 || this.members[u].def.pos.y < this.members[o].def.pos.y); })) continue;
        ps.push({ p: J.def.p, J: J.def, m: this.members[id] });
      }
    }
    if (ps.length === 0) return;
    const c = b.p;
    const m = mul(ps.reduce((s, o) => add(s, o.p), v3()), 1 / ps.length);
    const e = v3(c.x - m.x, 0, c.z - m.z);
    if (len(e) < 0.2) return;
    const d = norm(e);
    // 铰线落在支承截面的前缘：落在截面中心的话，前半边会顶住地面，把结构夹死
    let edge = -Infinity, y = 0;
    for (const { p, J } of ps) {
      const x = dot(sub(p, m), d) + 0.5 * (J.w * Math.abs(dot(J.t1, d)) + J.h * Math.abs(dot(J.t2, d))) + 0.03;
      if (x > edge) { edge = x; y = p.y; }
    }
    const ecc = dot(sub(c, m), d);
    if (ecc < edge - 0.1) {
      // 重心还压在支承范围内。细高的筒体偏心受压时，前缘先被压碎，支点一路退到重心后面，照样朝缺口倒
      const top = comp.reduce((h, id) => Math.max(h, this.members[id].def.pos.y), 0) - y;
      if (ps.some((o) => o.m.def.kind !== 'ring') || top < edge * 6 || ecc < edge * 0.45) return;
      edge = ecc - 0.12;
      for (const o of ps) if (dot(sub(o.p, m), d) > edge) this.hurt(o.m, 9, 'load', d);
    }
    const q = add(m, mul(d, edge));
    const at = v3(q.x, y, q.z);
    this.setHinge(b, at, d, 0, this.tick + 900);
    b.rb.setAngvel(mul(cross(v3(0, 1, 0), d), 0.06), true);
  }

  private setHinge(b: Body, at: V3, dir: V3, tilt0: number, until: number): void {
    // 新建刚体的姿态总是单位旋转，两端可以共用同一根轴
    const joint = this.world.createImpulseJoint(this.R.JointData.revolute(at, sub(at, b.p), cross(v3(0, 1, 0), dir)), this.pivot, b.rb, true);
    b.hinge = { joint, at, dir, until, tilt0 };
  }

  private tiltOf(b: Body): number { return (b.hinge?.tilt0 ?? 0) + Math.acos(clamp(qRot(b.q, v3(0, 1, 0)).y, -1, 1)); }

  private updateHinges(): void {
    for (const b of this.bodies) {
      if (!b.hinge) continue;
      const tilt = this.tiltOf(b);
      if (tilt < HINGE_RELEASE && this.tick < b.hinge.until) continue;
      this.world.removeImpulseJoint(b.hinge.joint, true);
      b.hinge = null;
    }
  }

  private flood(stack: number[], seen: Set<number>, state: Member['state'], within?: Set<number>): void {
    while (stack.length) {
      const id = stack.pop()!;
      for (const jid of this.members[id].joints) {
        const J = this.joints[jid];
        if (!J.alive || J.def.b < 0) continue;
        const o = J.def.a === id ? J.def.b : J.def.a;
        if (seen.has(o) || this.members[o].state !== state || (within && !within.has(o))) continue;
        seen.add(o);
        stack.push(o);
      }
    }
  }

  private components(ids: number[]): number[][] {
    const left = new Set(ids);
    const out: number[][] = [];
    for (const id of ids) {
      if (!left.has(id)) continue;
      const seen = new Set([id]);
      this.flood([id], seen, this.members[id].state, left);
      for (const s of seen) left.delete(s);
      out.push([...seen]);
    }
    return out;
  }

  // ───────────── 损伤 ─────────────

  /** 直接削减构件截面完整度 */
  hurt(m: Member, amount: number, cause: 'tool' | 'load' | 'impact' | 'blast', dir?: V3, at?: V3, radius = 0.5): void {
    if (m.state === 'gone' || m.state === 'split' || amount <= 0) return;
    this.disturbed = true;
    m.integrity -= amount;
    if (cause === 'blast') m.salvage = Math.min(m.salvage, 0.6);
    if (m.integrity <= 0.04) {
      if (!(at && this.carve(m, at, radius, dir))) this.destroy(m, dir);
    } else this.markStiff(m);
  }

  /** 板状构件（墙、楼板）的局部损伤：同一处累计够了就打穿一个洞，其余部分照常承重 */
  private dent(m: Member, amount: number, at: V3, radius: number, cause: 'tool' | 'blast' | 'impact', dir?: V3): void {
    if (m.state === 'gone' || m.state === 'split') return;
    this.disturbed = true;
    const l = qRot(qConj(this.pieceRot(m.piece)), sub(at, this.piecePos(m.piece)));
    let e = m.dents.find((x) => dist(x.l, l) < 0.6);
    if (!e) { e = { l, d: 0 }; m.dents.push(e); }
    e.d += amount;
    if (cause === 'blast') m.salvage = Math.min(m.salvage, 0.6);
    if (e.d >= 1) {
      if (!this.carve(m, at, radius, dir)) this.destroy(m, dir);
      return;
    }
    const before = m.integrity;
    m.integrity = Math.max(0.55, m.integrity - amount * 0.08);
    if (m.integrity !== before) this.markStiff(m);
  }

  private static shapeOf(d: MemberDef): { kind: 'plate' | 'bar' | 'solid'; ax: [number, number, number] } {
    const h = [d.half.x, d.half.y, d.half.z];
    const ax = [0, 1, 2].sort((a, b) => h[b] - h[a]) as [number, number, number];
    if (h[ax[1]] * 2 > 1.05 && h[ax[2]] * 2 < 0.7) return { kind: 'plate', ax };
    if (h[ax[0]] * 2 > 1.7) return { kind: 'bar', ax };
    return { kind: 'solid', ax };
  }

  /**
   * 在 at 处把构件打穿：板开一个方洞，杆件切掉一段。剩余部分变成新的小构件，
   * 继承原有连接（按接触面重新裁剪）并彼此相连，因此仍按真实受力参与承重。
   */
  private carve(m: Member, at: V3, radius: number, dir?: V3): boolean {
    const sh = Simulation.shapeOf(m.def);
    if (sh.kind === 'solid' || this.carveBudget <= 0) return false;
    const pc = m.piece;
    const pos = this.piecePos(pc), rot = this.pieceRot(pc);
    const lp = qRot(qConj(rot), sub(at, pos));
    const L = [lp.x, lp.y, lp.z];
    const H = [m.def.half.x, m.def.half.y, m.def.half.z];
    let [u, v] = sh.ax;
    const w = sh.ax[2];
    // 墙体让 v 轴竖直，洞口两侧保留通高墙垛
    if (sh.kind === 'plate') {
      const up = qRot(qConj(m.def.q), v3(0, 1, 0));
      const U = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)];
      if (U[u] > U[v]) [u, v] = [v, u];
    }
    const span = (a: number, r: number, sliver: number): [number, number] => {
      const c = clamp(L[a], -H[a], H[a]);
      let lo = c - r, hi = c + r;
      if (lo < -H[a] + sliver) lo = -H[a];
      if (hi > H[a] - sliver) hi = H[a];
      return [lo, hi];
    };
    const [u0, u1] = span(u, radius, m.def.kind === 'ring' ? 0.5 : 0.28);
    const [v0, v1] = sh.kind === 'plate' ? span(v, radius * 1.15, 0.38) : [-H[v], H[v]];
    type Box = { lo: number[]; hi: number[] };
    const mk = (a0: number, a1: number, b0: number, b1: number): Box => {
      const lo = [-H[0], -H[1], -H[2]], hi = [H[0], H[1], H[2]];
      lo[u] = a0; hi[u] = a1; lo[v] = b0; hi[v] = b1;
      return { lo, hi };
    };
    const rest: Box[] = [];
    if (u0 > -H[u]) rest.push(mk(-H[u], u0, -H[v], H[v]));
    if (u1 < H[u]) rest.push(mk(u1, H[u], -H[v], H[v]));
    if (v0 > -H[v]) rest.push(mk(u0, u1, -H[v], v0));
    if (v1 < H[v]) rest.push(mk(u0, u1, v1, H[v]));
    if (rest.length === 0) return false;
    this.carveBudget -= rest.length;

    const body = pc.body;
    const local = (b: Box): V3 => v3((b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2);
    const old = m.joints.map((j) => this.joints[j]).filter((J) => J.alive);
    const mono = clamp(old.reduce((s, J) => s + J.def.s, 0) / Math.max(1, old.length), 0.25, 1.2);
    const kids: { m: Member; b: Box }[] = rest.map((b) => {
      const c = local(b);
      const half = v3((b.hi[0] - b.lo[0]) / 2, (b.hi[1] - b.lo[1]) / 2, (b.hi[2] - b.lo[2]) / 2);
      const def: MemberDef = { ...m.def, pos: add(m.def.pos, qRot(m.def.q, c)), half };
      const k: Member = {
        id: this.members.length, def, mat: m.mat, mass: memberMass(def), integrity: m.integrity, state: m.state,
        joints: [], piece: null as unknown as Piece, util: m.util, salvage: m.salvage, hitForce: v3(), hitTicks: 0,
        cap: impactCap(def, m.mat), dents: [],
      };
      this.members.push(k);
      k.piece = this.addPiece(body, pc.mat, half, add(pc.lp, qRot(pc.lq, c)), pc.lq, k, pc.group, false);
      k.piece.tint = pc.tint; k.piece.skin = pc.skin; k.piece.born = pc.born === 0 ? 0 : this.tick; k.piece.seed = pc.seed;
      k.piece.born = this.tick;
      this.inherit.set(k.id, { parent: m.id, off: qRot(m.def.q, c) });
      return { m: k, b };
    });
    // 原有连接按子构件裁剪
    const inv = qConj(m.def.q);
    for (const J of old) {
      const d = J.def;
      const p = qRot(inv, sub(d.p, m.def.pos));
      const a1 = qRot(inv, d.t1), a2 = qRot(inv, d.t2);
      const P = [p.x, p.y, p.z], A1 = [a1.x, a1.y, a1.z].map(Math.abs), A2 = [a2.x, a2.y, a2.z].map(Math.abs);
      const i1 = A1.indexOf(Math.max(...A1)), i2 = A2.indexOf(Math.max(...A2));
      const aligned = A1[i1] > 0.98 && A2[i2] > 0.98 && i1 !== i2;
      let made = 0;
      if (aligned) {
        const i3 = 3 - i1 - i2;
        for (const k of kids) {
          if (P[i3] < k.b.lo[i3] - 0.08 || P[i3] > k.b.hi[i3] + 0.08) continue;
          const lo1 = Math.max(P[i1] - d.w / 2, k.b.lo[i1]), hi1 = Math.min(P[i1] + d.w / 2, k.b.hi[i1]);
          const lo2 = Math.max(P[i2] - d.h / 2, k.b.lo[i2]), hi2 = Math.min(P[i2] + d.h / 2, k.b.hi[i2]);
          if (hi1 - lo1 < 0.03 || hi2 - lo2 < 0.03) continue;
          const c = [...P]; c[i1] = (lo1 + hi1) / 2; c[i2] = (lo2 + hi2) / 2;
          this.newJoint({ ...d, a: d.a === m.id ? k.m.id : d.a, b: d.b === m.id ? k.m.id : d.b, p: add(m.def.pos, qRot(m.def.q, v3(c[0], c[1], c[2]))), w: hi1 - lo1, h: hi2 - lo2 }, J.health);
          made++;
        }
      }
      if (!made && !aligned) {
        const gap = (b: Box): number => Math.hypot(...[0, 1, 2].map((i) => Math.max(0, b.lo[i] - P[i], P[i] - b.hi[i])));
        const near = kids.reduce((x, y) => (gap(y.b) < gap(x.b) ? y : x));
        if (gap(near.b) < 0.25) this.newJoint({ ...d, a: d.a === m.id ? near.m.id : d.a, b: d.b === m.id ? near.m.id : d.b }, J.health);
      }
      this.breakJoint(J);
    }
    // 子构件之间保持整体连接
    const cls = `${m.def.group}:mono`;
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const A = kids[i].b, B = kids[j].b;
      const lo = [0, 1, 2].map((k) => Math.max(A.lo[k], B.lo[k])), hi = [0, 1, 2].map((k) => Math.min(A.hi[k], B.hi[k]));
      const n = [0, 1, 2].find((k) => Math.abs(hi[k] - lo[k]) < 1e-6);
      if (n === undefined) continue;
      const [i1, i2] = [0, 1, 2].filter((k) => k !== n);
      const w1 = hi[i1] - lo[i1], h1 = hi[i2] - lo[i2];
      if (w1 < 0.05 || h1 < 0.05) continue;
      const e = (k: number, s = 1): V3 => qRot(m.def.q, v3(k === 0 ? s : 0, k === 1 ? s : 0, k === 2 ? s : 0));
      const c = lo.map((x, k) => (x + hi[k]) / 2);
      const s = (B.lo[n] + B.hi[n]) > (A.lo[n] + A.hi[n]) ? 1 : -1;
      this.newJoint({
        a: kids[i].m.id, b: kids[j].m.id, p: add(m.def.pos, qRot(m.def.q, v3(c[0], c[1], c[2]))),
        n: e(n, s), t1: e(i1), t2: e(i2), w: w1, h: h1,
        L: (A.hi[n] - A.lo[n] + B.hi[n] - B.lo[n]) / 2, k: isInfill(m.def.kind) ? 0.05 : 1, s: mono, bend: 1, cls,
      }, 1);
    }
    const st = m.state;
    if (st === 'attached') { const s = this.sysOf(m); if (s) { s.ids = s.ids.filter((i) => i !== m.id); for (const k of kids) s.ids.push(k.m.id); s.topoDirty = true; } }
    else { body.dirty = true; body.rest = null; body.restDone = false; }
    // 洞口部分碎落
    const lost = m.mass - kids.reduce((s, k) => s + k.m.mass, 0);
    if (m.def.group === 'main') { this.carved.main += lost; this.carved.steel += lost * m.mat.steelRatio * m.salvage; }
    else this.carved.other += lost;
    m.state = 'split';
    m.util = 0;
    pc.replaced = true;
    const vel = body.dynamic ? this.velAt(body, at, true) : v3();
    this.killPiece(pc);
    const hole = mk(u0, u1, v0, v1);
    const hc = add(pos, qRot(rot, local(hole)));
    const hh = v3((hole.hi[0] - hole.lo[0]) / 2, (hole.hi[1] - hole.lo[1]) / 2, (hole.hi[2] - hole.lo[2]) / 2);
    this.fx.push({ t: 'break', pos: hc, mat: pc.mat, size: Math.cbrt(8 * hh.x * hh.y * hh.z), vel: 0.5 });
    this.shatter({ ...pc, half: hh }, hc, rot, vel, dir);
    void w;
    return true;
  }

  private newJoint(def: JointDef, health: number): void {
    const J: Joint = { id: this.joints.length, def, health, alive: true, util: 0, failed: -1 };
    this.joints.push(J);
    this.members[def.a].joints.push(J.id);
    if (def.b >= 0) this.members[def.b].joints.push(J.id);
  }

  /** 构件彻底破坏：断开全部连接并碎成小块 */
  private destroy(m: Member, dir?: V3): void {
    if (m.state === 'gone') return;
    const pc = m.piece;
    const pos = this.piecePos(pc);
    const rot = this.pieceRot(pc);
    const body = pc.body;
    const vel = body.dynamic ? this.velAt(body, pos, true) : v3();
    for (const jid of m.joints) this.breakJoint(this.joints[jid]);
    this.markTopo(m);
    m.state = 'gone';
    m.integrity = 0;
    m.util = 0;
    this.killPiece(pc);
    const vol = 8 * pc.half.x * pc.half.y * pc.half.z;
    this.fx.push({ t: 'break', pos, mat: pc.mat, size: Math.cbrt(vol), vel: len(vel) });
    this.shatter(pc, pos, rot, vel, dir);
  }

  /** 生成少量物理碎块；活动刚体预算紧张时减少甚至只保留视觉碎屑 */
  private shatter(pc: Piece, pos: V3, rot: Q4, vel: V3, dir?: V3): void {
    if (pc.mat === 'glass') return;
    const room = this.maxAwake - this.awake;
    if (room <= 2) return;
    const h = pc.half;
    const dims = [h.x, h.y, h.z];
    const steel = pc.mat === 'steel';
    const vol = 8 * h.x * h.y * h.z;
    let n = steel ? 2 : clamp(Math.round(vol / 0.3) + 1, 2, 4);
    if (room < this.maxAwake * 0.35) n = Math.min(n, 2);
    if (room < this.maxAwake * 0.15) n = 1;
    // 沿最长轴切分
    const ax = dims.indexOf(Math.max(...dims));
    const seg = (2 * dims[ax]) / n;
    for (let i = 0; i < n; i++) {
      const nh = [...dims];
      const shrink = steel ? 0.98 : this.rng.range(0.55, 0.85);
      nh[ax] = (seg / 2) * (steel ? 0.9 : this.rng.range(0.6, 0.85));
      if (steel) for (let k = 0; k < 3; k++) if (k !== ax) nh[k] *= 0.92;
      if (!steel) for (let k = 0; k < 3; k++) if (k !== ax) nh[k] = Math.max(Math.min(nh[k], 0.09), nh[k] * shrink);
      // 大板再裁窄，避免巨大完整板块
      if (!steel) for (let k = 0; k < 3; k++) nh[k] = Math.min(nh[k], 0.75);
      const off = [0, 0, 0];
      off[ax] = -dims[ax] + seg * (i + 0.5);
      const p = add(pos, qRot(rot, v3(off[0], off[1], off[2])));
      const jitter = v3(this.rng.range(-1, 1), this.rng.range(-0.3, 0.8), this.rng.range(-1, 1));
      let lv = add(vel, mul(jitter, steel ? 0.4 : 1.1));
      if (dir) lv = add(lv, mul(dir, 1.8));
      const body = this.makeBody(
        this.R.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation(rot)
          .setLinvel(lv.x, lv.y, lv.z)
          .setAngvel(v3(this.rng.range(-3, 3), this.rng.range(-2, 2), this.rng.range(-3, 3)))
          .setLinearDamping(0.05).setAngularDamping(0.7),
        true,
      );
      body.lv = lv;
      this.awake++;
      const c = this.addPiece(body, pc.mat, v3(nh[0], nh[1], nh[2]), v3(), { x: 0, y: 0, z: 0, w: 1 }, null, pc.group, !steel, pc.member?.def.fill);
      c.tint = pc.tint;
      if (steel && pc.skin && TRUSS_SKINS.has(pc.skin)) c.skin = pc.skin;
    }
  }

  // ───────────── 工具接口 ─────────────

  /** 射线拾取 */
  pick(o: V3, d: V3, maxDist = 400, items = false): { piece: Piece; point: V3; normal: V3 } | null {
    const dir = norm(d);
    const hit = this.world.castRayAndGetNormal(
      new this.R.Ray(o, dir), maxDist, true, undefined, undefined, undefined, undefined,
      (c) => { const p = this.byCollider.get(c.handle); return !!p && !p.body.isBall && !p.body.isVehicle && (items || !p.body.item); },
    );
    if (!hit) return null;
    const piece = this.byCollider.get(hit.collider.handle);
    if (!piece) return null;
    return { piece, point: add(o, mul(dir, hit.timeOfImpact)), normal: norm(cp(hit.normal)) };
  }

  /** 单次敲击。strength 为工具伤害点数 */
  strike(pc: Piece, point: V3, dir: V3, strength: number, tool: 'hammer' | 'breaker', radius = 0.5): void {
    if (pc.dead >= 0) return;
    this.disturbed = true;
    strength /= this.tough;
    const m = pc.member;
    if (tool === 'hammer' || this.tick % 6 === 0) this.fx.push({ t: 'hit', pos: point, normal: mul(dir, -1), mat: pc.mat, tool });
    if (m) {
      if (Simulation.shapeOf(m.def).kind === 'plate' && this.carveBudget > 0) {
        if (pc.body.dynamic) pc.body.rb.applyImpulseAtPoint(mul(dir, Math.min(pc.body.mass, 400) * strength * 3), point, true);
        this.dent(m, strength / (m.mat.toughness * plateFactor(m.def)), point, radius, 'tool', dir);
        return;
      }
      const dmg = strength / (m.mat.toughness * sizeFactor(m.def));
      if (pc.body.dynamic) pc.body.rb.applyImpulseAtPoint(mul(dir, Math.min(pc.body.mass, 400) * strength * 3), point, true);
      this.hurt(m, dmg, 'tool', dir, point, radius);
    } else {
      pc.body.rb.applyImpulseAtPoint(mul(dir, Math.min(pc.body.mass * 4, 900) * Math.min(1, strength * 4)), point, true);
      if (this.rng.next() < strength * 1.2) this.crumble(pc);
    }
  }

  /** 小碎块被彻底砸碎，只留视觉效果 */
  private crumble(pc: Piece): void {
    this.fx.push({ t: 'break', pos: this.piecePos(pc), mat: pc.mat, size: Math.cbrt(8 * pc.half.x * pc.half.y * pc.half.z), vel: 1 });
    this.killPiece(pc);
  }

  // 铁球 ---------------------------------------------------------------

  /** 铁球沿 dir 打向 target 时，后拉的弧线上有多少是空的（0..1） */
  ballRoom(target: V3, dir: V3, radius: number, rope: number): number {
    const d = norm(v3(dir.x, 0, dir.z)), low = sub(target, mul(d, radius + 0.1));
    const ty = Math.max(radius + 0.15, low.y) + rope, shape = new this.R.Ball(radius * 0.96), N = 8;
    let free = 0;
    for (let i = 0; i < N; i++) {
      const a = (i / (N - 1)) * 1.25, s = Math.sin(a) * rope;
      const hit = this.world.intersectionWithShape(v3(low.x - d.x * s, ty - Math.cos(a) * rope, low.z - d.z * s), { x: 0, y: 0, z: 0, w: 1 }, shape, undefined, undefined, undefined, undefined,
        (c) => { const p = this.byCollider.get(c.handle); return !!p && !p.body.isBall && !p.body.item && (!p.body.dynamic || p.body.mass > 2000); });
      if (hit) break;
      free++;
    }
    return free / N;
  }

  /** 放置吊车与铁球。target 为撞击点，dir 为水平冲击方向 */
  placeBall(target: V3, dir: V3, radius: number, mass: number, rope: number): void {
    this.removeBall();
    const R = this.R;
    const d = norm(v3(dir.x, 0, dir.z));
    const low = sub(target, mul(d, radius + 0.1));
    const y = Math.max(radius + 0.15, low.y);
    const tip = v3(low.x, y + rope, low.z);
    const body = this.makeBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(low.x, y, low.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(0.04).setAngularDamping(0.8), true);
    body.isBall = true;
    const pc: Piece = {
      id: this.nextPiece++, mat: 'steel', half: v3(radius, radius, radius), chunk: false, member: null, group: 'tool',
      body, lp: v3(), lq: { x: 0, y: 0, z: 0, w: 1 }, collider: null, born: this.tick, dead: -1, seed: 0, mass, skin: 'ball',
    };
    pc.collider = this.world.createCollider(
      R.ColliderDesc.ball(radius).setMass(mass).setFriction(0.3).setRestitution(0.05)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(2500),
      body.rb,
    );
    this.byCollider.set(pc.collider.handle, pc);
    body.pieces.push(pc);
    body.mass = mass;
    this.pieces.push(pc);
    this.anchor = this.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(tip.x, tip.y, tip.z));
    this.ball = { body, radius, mass, tip, rope, mode: 'hold', dir: d, angle: 0.25, since: this.tick };
    this.ropeJoint = null;
  }

  /** 蓄势阶段平移 / 转向吊车，不重建刚体 */
  moveBall(target: V3, dir: V3): void {
    const b = this.ball;
    if (!b || b.mode !== 'hold') return;
    b.dir = norm(v3(dir.x, 0, dir.z));
    const low = sub(target, mul(b.dir, b.radius + 0.1));
    b.tip = v3(low.x, Math.max(b.radius + 0.15, low.y) + b.rope, low.z);
    this.anchor!.setTranslation(b.tip, true);
  }

  /** 蓄力：设置后拉角度（弧度） */
  setBallAngle(a: number): void {
    if (this.ball?.mode === 'hold') this.ball.angle = clamp(a, 0, 1.35);
  }

  /** 放开铁球开始摆动 */
  swingBall(): void {
    const b = this.ball;
    if (!b || b.mode !== 'hold') return;
    const R = this.R;
    b.body.rb.setBodyType(R.RigidBodyType.Dynamic, true);
    b.body.rb.setLinvel(v3(), true);
    this.ropeJoint = this.world.createImpulseJoint(R.JointData.rope(b.rope, v3(), v3()), this.anchor!, b.body.rb, true);
    b.mode = 'swing';
    b.since = this.tick;
  }

  /** 摆动中脱钩，把球甩出去 */
  releaseBall(): void {
    const b = this.ball;
    if (!b || b.mode !== 'swing') return;
    if (this.ropeJoint) this.world.removeImpulseJoint(this.ropeJoint, true);
    this.ropeJoint = null;
    b.mode = 'free';
    b.since = this.tick;
  }

  removeBall(): void {
    const b = this.ball;
    if (!b) return;
    if (this.ropeJoint) this.world.removeImpulseJoint(this.ropeJoint, true);
    this.ropeJoint = null;
    if (this.anchor) this.world.removeRigidBody(this.anchor);
    this.anchor = null;
    const pc = b.body.pieces[0];
    if (pc.collider) this.byCollider.delete(pc.collider.handle);
    pc.collider = null;
    pc.dead = this.tick;
    this.removeBody(b.body);
    this.ball = null;
  }

  // 物品与车辆 ---------------------------------------------------------

  /** 放一个可拾取的小箱子；会随楼板一起掉落 */
  addItem(id: string, pos: V3): Body {
    const R = this.R;
    const h = 0.2;
    const body = this.makeBody(R.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setLinearDamping(0.4).setAngularDamping(1).setSleeping(true), true);
    body.item = id;
    const pc: Piece = {
      id: this.nextPiece++, mat: 'wood', half: v3(h, h, h), chunk: false, member: null, group: 'item', body,
      lp: v3(), lq: { x: 0, y: 0, z: 0, w: 1 }, collider: null, born: this.tick, dead: -1, seed: 0.5, mass: 12, skin: 'item',
    };
    pc.collider = this.world.createCollider(R.ColliderDesc.cuboid(h, h, h).setMass(12).setFriction(0.9), body.rb);
    this.byCollider.set(pc.collider.handle, pc);
    body.pieces.push(pc);
    body.mass = 12;
    this.pieces.push(pc);
    return body;
  }

  takeItem(b: Body): void { this.killPiece(b.pieces[0]); }

  /** 推土机：只允许偏航转动，铲刀在前（-Z） */
  addVehicle(pos: V3, yaw: number, mass: number): Body {
    const R = this.R;
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    const body = this.makeBody(R.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setRotation(q).setCanSleep(false).enabledRotations(false, true, false).setCcdEnabled(true), true);
    body.isVehicle = true;
    const pc: Piece = {
      id: this.nextPiece++, mat: 'steel', half: v3(1.15, 0.8, 1.7), chunk: false, member: null, group: 'tool', body,
      lp: v3(), lq: { x: 0, y: 0, z: 0, w: 1 }, collider: null, born: this.tick, dead: -1, seed: 0, mass, skin: 'vehicle',
    };
    const ev = R.ActiveEvents.CONTACT_FORCE_EVENTS;
    pc.collider = this.world.createCollider(R.ColliderDesc.cuboid(1.1, 0.65, 1.5).setTranslation(0, 1.05, 0.2).setMass(mass * 0.7).setFriction(0.1).setActiveEvents(ev).setContactForceEventThreshold(2500), body.rb);
    const blade = this.world.createCollider(R.ColliderDesc.cuboid(1.35, 0.6, 0.18).setTranslation(0, 0.72, -1.95).setMass(mass * 0.3).setFriction(0.1).setActiveEvents(ev).setContactForceEventThreshold(2500), body.rb);
    for (const [x, z] of [[-0.8, -1.2], [0.8, -1.2], [-0.8, 1.2], [0.8, 1.2]]) {
      this.world.createCollider(R.ColliderDesc.ball(0.42).setTranslation(x, 0.42, z).setMass(1).setFriction(0), body.rb);
    }
    this.byCollider.set(pc.collider.handle, pc);
    this.byCollider.set(blade.handle, pc);
    body.pieces.push(pc);
    body.mass = mass;
    this.pieces.push(pc);
    return body;
  }

  removeVehicle(b: Body): void {
    for (const [h, pc] of [...this.byCollider]) if (pc.body === b) this.byCollider.delete(h);
    b.pieces[0].dead = this.tick;
    b.pieces[0].collider = null;
    this.removeBody(b);
  }

  // 爆破 ---------------------------------------------------------------

  addCharge(pc: Piece, point: V3, normal: V3, power: number, delay: number): Charge | null {
    if (pc.dead >= 0 || !pc.member || this.detonateTick >= 0) return null;
    const inv = qConj(this.pieceRot(pc));
    const c: Charge = {
      id: this.nextCharge++, piece: pc,
      lp: qRot(inv, sub(point, this.piecePos(pc))), ln: qRot(inv, normal),
      power, delay, fired: false,
    };
    this.charges.push(c);
    return c;
  }

  chargePos(c: Charge): V3 { return add(this.piecePos(c.piece), qRot(this.pieceRot(c.piece), c.lp)); }

  removeCharge(id: number): void { this.charges = this.charges.filter((c) => c.id !== id); }

  detonate(): boolean {
    if (this.detonateTick >= 0 || this.charges.length === 0) return false;
    this.detonateTick = this.tick;
    return true;
  }

  private updateCharges(): void {
    if (this.detonateTick < 0) return;
    let left = 0;
    for (const c of this.charges) {
      if (c.fired) continue;
      if (this.tick - this.detonateTick >= Math.round(c.delay / DT)) {
        c.fired = true;
        this.explode(this.chargePos(c), c.power, c.piece.member);
      } else left++;
    }
    if (left === 0) { this.detonateTick = -1; this.charges = []; }
  }

  /** 一个药包直接贴在构件上能造成的损伤，1 为刚好打断完好的构件 */
  blastBite(m: Member, power: number): number {
    return blastPunch(power) / (this.tough * m.mat.toughness * (Simulation.shapeOf(m.def).kind === 'plate' ? plateFactor(m.def) : sizeFactor(m.def)));
  }

  /** 按现在布的点，直接挨炸的构件里哪些断不了。界面用来提醒玩家加威力，不算波及 */
  weakCharges(): Set<number> {
    const sum = new Map<Member, number>(), out = new Set<number>();
    for (const c of this.charges) if (c.piece.member) sum.set(c.piece.member, (sum.get(c.piece.member) ?? 0) + this.blastBite(c.piece.member, c.power));
    for (const c of this.charges) { const m = c.piece.member; if (m && sum.get(m)! < (Simulation.shapeOf(m.def).kind === 'plate' ? 1 : m.integrity - 0.04)) out.add(c.id); }
    return out;
  }

  /** 虚构的爆破伤害模型：伤害随距离线性衰减，仅为游戏数值 */
  private explode(pos: V3, power: number, host: Member | null): void {
    this.disturbed = true;
    this.lastBlast = this.tick;
    const R = 1.3 + 0.55 * power;
    this.fx.push({ t: 'explosion', pos, power });
    const near = this.members.filter((m) => m.state !== 'gone' && m.state !== 'split' && dist(this.piecePos(m.piece), pos) < R + len(m.def.half));
    for (const m of near) {
      const d = m === host ? 0 : this.boxDist(m.piece, pos);
      if (d > R) continue;
      // 高耸结构的定向爆破靠未装药的一侧当铰链，波及要小
      const spare = m.def.kind === 'leg' ? 0.15 : m.def.kind === 'ring' ? 0.4 : m.def.fill ? 0.3 : 1; // 格构件透风，波及更小
      const fall = m === host ? 1 : 0.55 * spare * (1 - d / R);
      const dir = norm(sub(this.piecePos(m.piece), pos));
      const r = 0.45 + 0.28 * power;
      const at = m === host ? this.inset(m.piece, pos, r * 0.6) : this.closest(m.piece, pos);
      if (Simulation.shapeOf(m.def).kind === 'plate') this.dent(m, this.blastBite(m, power) * fall, at, r * (m === host ? 1.25 : 1), 'blast', dir);
      else this.hurt(m, this.blastBite(m, power) * fall, 'blast', dir, at, r);
    }
    this.pendingBlast.push({ pos, power, tick: this.tick + 1 });
  }

  /** 贴在墙板边缘的药包按稍靠里的位置算，免得威力白白漏到墙外 */
  private inset(pc: Piece, p: V3, r: number): V3 {
    const q = this.pieceRot(pc), c = this.piecePos(pc), h = pc.half;
    const l = qRot(qConj(q), sub(p, c));
    const lim = (v: number, e: number): number => { const k = Math.max(0, e - r); return e < 0.4 ? v : clamp(v, -k, k); };
    return add(c, qRot(q, v3(lim(l.x, h.x), l.y, lim(l.z, h.z))));
  }

  private closest(pc: Piece, p: V3): V3 {
    const q = this.pieceRot(pc), c = this.piecePos(pc);
    const l = qRot(qConj(q), sub(p, c));
    return add(c, qRot(q, v3(clamp(l.x, -pc.half.x, pc.half.x), clamp(l.y, -pc.half.y, pc.half.y), clamp(l.z, -pc.half.z, pc.half.z))));
  }

  private boxDist(pc: Piece, p: V3): number {
    const l = qRot(qConj(this.pieceRot(pc)), sub(p, this.piecePos(pc)));
    return Math.hypot(Math.max(0, Math.abs(l.x) - pc.half.x), Math.max(0, Math.abs(l.y) - pc.half.y), Math.max(0, Math.abs(l.z) - pc.half.z));
  }

  private applyBlasts(): void {
    if (this.pendingBlast.length === 0) return;
    const now = this.pendingBlast.filter((b) => b.tick <= this.tick);
    this.pendingBlast = this.pendingBlast.filter((b) => b.tick > this.tick);
    for (const bl of now) {
      for (const b of this.bodies) {
        if (!b.dynamic || b.isBall || b.isVehicle || b.item) continue;
        const d = sub(b.p, bl.pos);
        const l = len(d);
        const R = 4 + bl.power * 1.5;
        if (l > R) continue;
        const J = (900 + 700 * bl.power) * (1 - l / R);
        const dv = Math.min(7, J / Math.max(120, b.mass));
        const dir = norm(add(norm(d), v3(0, 0.35, 0)));
        b.rb.applyImpulse(mul(dir, dv * b.mass), true);
      }
    }
  }

  // ───────────── 主循环 ─────────────

  step(): void {
    this.tick++;
    const t0 = performance.now();
    this.updateBallHold();
    this.updateCharges();
    for (const s of this.systems) this.solveStatic(s);
    for (const m of this.members) if (m.hitTicks > 0 && --m.hitTicks === 0) { m.hitForce = v3(); const s = this.sysOf(m); if (s && m.state === 'attached') s.extDirty = true; }
    for (const b of [...this.bodies]) {
      if (b.dirty) { b.dirty = false; this.splitLoose(b, null); }
    }
    this.applyBlasts();
    this.reclaim();
    for (const b of this.bodies) {
      if (!b.dynamic || !b.awake) continue;
      b.lv = cp(b.rb.linvel());
      b.av = cp(b.rb.angvel());
    }
    const t1 = performance.now();
    this.world.step(this.events);
    const t2 = performance.now();
    this.sync();
    this.updateHinges();
    this.processContacts();
    this.analyseFlight();
    this.analyseResting();
    const t3 = performance.now();
    this.perf.load += (t1 - t0 + t3 - t2 - this.perf.load) * 0.05;
    this.perf.physics += (t2 - t1 - this.perf.physics) * 0.05;
    if (this.tick % 6 === 0) this.updateMetrics();
  }

  /** 活动刚体接近上限时，把最小的碎块化为尘屑，为大块结构解体腾出预算 */
  private reclaim(): void {
    if (this.awake < this.maxAwake * 0.8 || this.tick % 3 !== 0) return;
    let n = 0;
    for (const b of [...this.bodies]) {
      if (n >= 5) break;
      const pc = b.pieces[0];
      if (!b.dynamic || !b.awake || b.pieces.length !== 1 || pc.member || !pc.chunk || this.tick - b.born < 25) continue;
      this.crumble(pc);
      n++;
    }
  }

  private updateBallHold(): void {
    const b = this.ball;
    if (!b || b.mode !== 'hold') return;
    const s = Math.sin(b.angle), c = Math.cos(b.angle);
    const p = add(b.tip, add(mul(b.dir, -b.rope * s), v3(0, -b.rope * c, 0)));
    p.y = Math.max(p.y, b.radius + 0.05);
    b.body.rb.setNextKinematicTranslation(p);
  }

  private sync(): void {
    let awake = 0;
    const dead: Body[] = [];
    const buckled: Body[] = [];
    for (const b of this.bodies) {
      if (!b.dynamic) continue;
      const wasAwake = b.awake;
      b.awake = !b.rb.isSleeping();
      b.pp = b.p; b.pq = b.q;
      if (!b.awake && !wasAwake) { b.still++; continue; }
      const p = b.rb.translation(), q = b.rb.rotation();
      b.p = v3(p.x, p.y, p.z);
      b.q = { x: q.x, y: q.y, z: q.z, w: q.w };
      if (b.awake) {
        awake++;
        const v = b.rb.linvel(), w = b.rb.angvel();
        b.dv = Math.hypot(v.x - b.lv.x, v.y - b.lv.y + 9.81 * DT, v.z - b.lv.z);
        const sp = Math.hypot(v.x, v.y, v.z) + 0.5 * Math.hypot(w.x, w.y, w.z);
        if (sp < 0.15) b.still++;
        else { b.still = 0; if (sp > 0.4) { b.rest = null; b.restDone = false; } }
        if (!b.isBall && !b.isVehicle && !b.item) {
          // 重物不可能被接触瞬间弹飞：滤掉穿透修正造成的向上速度突变
          const kick = v.y - b.lv.y;
          if (kick > 2.5 && v.y > 1.8 && b.mass > 60) b.rb.setLinvel(v3(v.x * 0.7, 1.8, v.z * 0.7), true);
          // 接近停下的碎块加大阻尼，避免废墟堆互相抖动而无法休眠
          // 失去连接的独立竖向构件：压应力超过抗压强度就压碎
          if (this.tick % 10 === b.id % 10 && b.pieces.length === 1 && this.overPressed(b)) { buckled.push(b); continue; }
          const slender = b.nudges < 5 && b.still > 0 && this.isSlender(b);
          // 断开连接的细长立柱没有抗弯能力，靠自身站不住：给一个失稳扰动
          if (slender && b.still % 12 === 0) {
            b.nudges++;
            // 断柱上还压着重物：两端都没有连接，直接失稳压溃
            if (b.press > b.mass * 9.81 * 4) { buckled.push(b); continue; }
            const a = this.rng.range(0, Math.PI * 2);
            b.rb.setAngvel(v3(Math.cos(a) * 1.1, 0, Math.sin(a) * 1.1), true);
          }
          // 大块结构缓慢倾倒初期速度也很小，不能加阻尼，也不能让引擎提前休眠
          const big = b.pieces.length > 5;
          const calm = sp < 0.55 && Math.abs(kick + 9.81 * DT) > 0.02 && !slender && (!big || b.still > 240);
          if (big && b.still < 300) b.rb.wakeUp();
          if (calm !== b.calm) { b.calm = calm; this.damp(b); }
        }
      }
      if (this.sea && b.awake && p.x > this.sea.quay - 40 && p.y < 45) this.soak(b);
      if (p.y < -20 || Math.abs(p.x) > 240 || Math.abs(p.z) > 240) dead.push(b);
    }
    for (const b of buckled) for (const pc of [...b.pieces]) if (pc.member) this.hurt(pc.member, 2, 'load');
    this.awake = awake;
    this.metrics.awake = awake;
    this.metrics.bodies = this.bodies.length;
    for (const b of dead) {
      if (b.isBall) { this.removeBall(); continue; }
      if (b.isVehicle || b.item) { b.rb.setTranslation(v3(0, 3, 24), true); b.rb.setLinvel(v3(), true); continue; }
      for (const pc of [...b.pieces]) {
        if (pc.member) { pc.member.state = 'gone'; for (const j of pc.member.joints) this.joints[j].alive = false; }
        this.killPiece(pc);
      }
    }
  }

  private damp(b: Body): void {
    b.rb.setLinearDamping((b.calm ? 3 : 0.05) + 1.9 * b.wet);
    b.rb.setAngularDamping((b.calm ? 5 : b.pieces.length === 1 ? 0.6 : 0.15) + 1.6 * b.wet);
  }

  private sea: SimOptions['sea'] | null = null;
  /** 落水：第一次没过水面的构件溅起水花；水里阻力大，沉得慢 */
  private soak(b: Body): void {
    const S = this.sea!;
    let m = 0, best: { pos: V3; mass: number; v: number } | null = null;
    for (const pc of b.pieces) {
      const c = this.piecePos(pc);
      if (c.x < S.quay || c.y > S.level) continue;
      m += pc.mass;
      if (pc.wet) continue;
      pc.wet = true;
      const w = b.av, r = sub(c, b.p), v = Math.hypot(b.lv.x + w.y * r.z - w.z * r.y, b.lv.y + w.z * r.x - w.x * r.z, b.lv.z + w.x * r.y - w.y * r.x);
      if (v > 1 && (!best || pc.mass * v > best.mass * best.v)) best = { pos: v3(c.x, S.level, c.z), mass: pc.mass, v };
    }
    if (best) this.fx.push({ t: 'splash', ...best });
    const k = b.mass > 0 ? Math.min(1, m / b.mass) : 0;
    if (Math.abs(k - b.wet) > 0.04 || (k === 0) !== (b.wet === 0)) { b.wet = k; if (!b.isVehicle && !b.isBall) this.damp(b); }
  }

  /** 被上方断开的结构压着的残墙、残柱：压应力过大就逐渐压酥，直到塌掉 */
  private crushUnder(m: Member, down: number): void {
    const k = m.def.kind;
    if (k !== 'ring' && k !== 'wall' && k !== 'column' && k !== 'post') return;
    const s = [m.def.half.x * 2, m.def.half.y * 2, m.def.half.z * 2].sort((x, y) => x - y);
    // 偏心受压，边缘应力约为平均值的两倍
    const p = (2 * Math.abs(down)) / (s[0] * s[1] * Math.max(0.2, m.integrity) * m.mat.fc * CRUSH);
    if (p < 1) return;
    this.fx.push({ t: 'crack', pos: this.piecePos(m.piece), mat: m.def.mat, util: p });
    this.hurt(m, Math.min(0.12, 0.03 * p), 'load');
  }

  private overPressed(b: Body): boolean {
    const pc = b.pieces[0];
    const k = pc.member?.def.kind;
    if (k !== 'ring' && k !== 'wall' && k !== 'column' && k !== 'post') return false;
    const s = [pc.half.x * 2, pc.half.y * 2, pc.half.z * 2].sort((x, y) => x - y);
    return b.press > s[0] * s[1] * MATERIALS[pc.mat].fc * 0.4;
  }

  /** 由柱/墙肢构成的直立小块，且细长 */
  private isSlender(b: Body): boolean {
    if (b.pieces.length > 4) return false;
    let tall = false;
    for (const pc of b.pieces) {
      const k = pc.member?.def.kind;
      if (k !== 'column' && k !== 'post' && k !== 'wall') continue;
      const q = this.pieceRot(pc);
      const up = qRot(qConj(q), v3(0, 1, 0));
      const h = pc.half;
      const e = [h.x, h.y, h.z];
      const i = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)].findIndex((v) => v > 0.97);
      if (i < 0) continue;
      if (e[i] > 2 * Math.min(...e) && e[i] > 0.6) tall = true;
    }
    return tall;
  }

  private processContacts(): void {
    // f 为接触力，g 为按接近速度折算后的冲击部分：缓慢承压不算撞击
    interface Hit { pc: Piece; f: V3; other: Piece | null }
    const onDyn = new Map<Body, Hit[]>();
    const onStatic = new Map<Member, { f: V3; from: Body[] }>();
    const closing = (a: Piece | undefined, b: Piece | undefined): number => {
      const p = this.piecePos((a && a.body.dynamic ? a : b) ?? a!);
      const va = a && a.body.dynamic ? this.velAt(a.body, p, true) : v3();
      const vb = b && b.body.dynamic ? this.velAt(b.body, p, true) : v3();
      return len(sub(va, vb));
    };
    const F = v3();
    this.events.drainContactForceEvents((e) => {
      const a = this.byCollider.get(e.collider1());
      const b = this.byCollider.get(e.collider2());
      if (!a && !b) return;
      e.totalForce(F);
      const mag = len(F);
      if (a?.body.dynamic) a.body.press += mag * 0.12;
      if (b?.body.dynamic) b.body.press += mag * 0.12;
      // 撞击力受动量约束：不超过 折合质量 × 接近速度 / 时间步。
      // 碎块卡在构件之间时，引擎的穿透修正会给出虚假的巨大接触力，这里予以剔除。
      const vc = closing(a, b);
      // 已经停在地上的废墟背后就是地基，视作不可移动
      const eff = (p: Piece | undefined): number => (p && p.body.dynamic && len(p.body.lv) > 0.8 ? p.body.mass : Infinity);
      const ma = eff(a), mb = eff(b);
      const red = ma === Infinity && mb === Infinity ? 0 : ma === Infinity ? mb : mb === Infinity ? ma : (ma * mb) / (ma + mb);
      const lim = (1.5 * red * vc) / DT;
      const fast = clamp((vc - 0.9) / 1.6, 0, 1);
      const shock = fast * Math.min(1, lim / Math.max(1, mag));
      const push = (pc: Piece | undefined, other: Piece | undefined): void => {
        if (!pc) return;
        // 接触力方向：把 pc 推离对方
        const from = other ? this.piecePos(other) : v3(this.piecePos(pc).x, -1, this.piecePos(pc).z);
        const to = this.piecePos(pc);
        const s = dot(F, sub(to, from)) >= 0 ? 1 : -1;
        const f = mul(F, s);
        // 动态块按自身实际损失的动量计，静态构件按撞来物体的动量计
        // 大块结构即使缓慢压上去，也要看接触处撑不撑得住
        const bulky = pc.body.dynamic && pc.body.pieces.length > 12 && brittle(pc);
        if (pc.body.flight && pc.member) {
          const t = pc.body.flight.touch.get(pc.member.id);
          if (t) { t.x += f.x * FLIGHT_MIX; t.y += f.y * FLIGHT_MIX; t.z += f.z * FLIGHT_MIX; }
          else pc.body.flight.touch.set(pc.member.id, mul(f, FLIGHT_MIX));
        }
        const g = mul(f, pc.body.dynamic ? (bulky || pc.body.hinge ? 1 : fast) : shock);
        if (pc.body.dynamic) {
          if (fast <= 0 && !bulky && !pc.body.hinge) return;
          const l = onDyn.get(pc.body);
          const h = { pc, f: g, other: other ?? null };
          if (l) l.push(h); else onDyn.set(pc.body, [h]);
        } else if (pc.member) {
          const l = onStatic.get(pc.member);
          if (shock > 0) {
            if (l) { l.f = add(l.f, g); if (other) l.from.push(other.body); }
            else onStatic.set(pc.member, { f: g, from: other ? [other.body] : [] });
          }
          if (other) {
            const sp = other.body.supports.get(pc.member.id) ?? v3();
            const cap = Math.min(1, (3 * other.body.mass * 9.81) / Math.max(1, len(f)));
            other.body.supports.set(pc.member.id, add(sp, mul(f, 0.08 * cap)));
          }
        }
      };
      push(a, b);
      push(b, a);
    });

    for (const b of this.bodies) if (b.awake) b.press *= 0.88;
    const crushed = new Map<Body, number>();
    for (const [m, h] of onStatic) {
      if (m.state !== 'attached') continue;
      const mag = len(h.f);
      let weight = 0;
      let ball = false;
      for (const b of h.from) { weight += b.mass * 9.81; ball ||= b.isBall || b.isVehicle; }
      if (mag < Math.min(m.cap * 0.25, 60000) || (mag < weight * 1.6 && !ball)) continue;
      const ratio = mag / m.cap;
      const pos = this.piecePos(m.piece);
      this.fx.push({ t: 'impact', pos: ball ? h.from[0].p : pos, mat: m.def.mat, energy: mag * DT });
      if (ball) this.fx.push({ t: 'hit', pos: h.from[0].p, normal: norm(h.f), mat: m.def.mat, tool: 'ball' });
      // 冲击在约 0.12 s 内传入结构
      m.hitForce = mul(h.f, Math.min(1, (m.cap * 2.5) / mag) * (DT / 0.12));
      m.hitTicks = 10;
      const s = this.sysOf(m);
      if (s) s.extDirty = true;
      let dmg = clamp((ratio - 0.3) * 0.5, 0, 1.5);
      if (dmg > 0.01) {
        const tool = h.from.find((x) => x.isBall || x.isVehicle);
        if (tool) dmg /= this.tough;
        const tr = tool?.isVehicle ? 1.0 : (this.ball?.radius ?? 0.5);
        if (tool && Simulation.shapeOf(m.def).kind === 'plate') {
          this.dent(m, dmg * 1.6, this.closest(m.piece, tool.p), tr + 0.2, 'impact', norm(h.f));
        } else {
          // 推土机推得动墙，撞断柱子要多来几下，车越重越快
          const k = tool?.isVehicle ? 0.3 * (tool.mass / 8000) : 1;
          this.hurt(m, dmg * k, 'impact', norm(h.f), tool ? this.closest(m.piece, tool.p) : undefined, tr + 0.25);
        }
        if ((m.state as string) === 'gone' || (m.state as string) === 'split') for (const b of h.from) crushed.set(b, (crushed.get(b) ?? 0) + m.cap);
      }
    }
    // 外荷载平滑衰减
    for (const b of this.bodies) {
      if (!b.dynamic || !b.awake || b.supports.size === 0) continue;
      for (const [id, f] of b.supports) {
        const g = mul(f, 0.92);
        const m = this.members[id];
        if (m.state !== 'attached' || len(g) < 200) b.supports.delete(id);
        else {
          b.supports.set(id, g);
          if (this.tick % 8 === id % 8) this.crushUnder(m, -g.y);
        }
        if (this.tick % 6 === 0 && m.state === 'attached') { const s = this.sysOf(m); if (s) s.extDirty = true; }
      }
    }
    for (const [b, cap] of crushed) {
      // 撞碎支撑后保留大部分动量继续下落
      if (!this.bodies.includes(b)) continue;
      const v = len(b.lv);
      const keep = clamp(1 - (cap * DT) / Math.max(1, b.mass * v), b.isBall || b.isVehicle ? 0.55 : 0.2, 0.96);
      b.rb.setLinvel(mul(b.lv, keep), true);
      b.rb.setAngvel(b.av, true);
    }
    for (const [b, hits] of onDyn) if (!b.isBall && !b.isVehicle && !b.item && b.pieces.length) this.impactLoose(b, hits, crushed.has(b));
  }

  /**
   * 动态块受撞击：把撞击力当作惯性荷载，从受撞构件出发逐层向外传递。
   * 第 d 层连接需要传递的力 = F × (该层以外的质量 / 总质量)，超过该层
   * 连接的承载力之和就在这里断开。
   */
  private impactLoose(b: Body, hits: { pc: Piece; f: V3; other: Piece | null }[], through: boolean): void {
    if (b.hinge) {
      // 铰转阶段：铰线附近的接触就是支承反力，不当作撞击；
      // 倒向一侧若有断腿残桩顶住，两头都没有连接，会被整座结构的重量压弯
      const g = b.hinge;
      let far = false;
      for (const h of hits) {
        if (dot(sub(this.piecePos(h.pc), g.at), g.dir) < 0.8) continue;
        far = true;
        if (len(h.f) < b.mass * 0.4) continue;
        const o = h.other?.member;
        if (o && o.def.group === h.pc.group && o.state !== 'gone' && o.state !== 'split') this.hurt(o, 0.2, 'load');
        const m = h.pc.member;
        if (m && this.piecePos(h.pc).y < g.at.y + 4 && m.state === 'loose') this.hurt(m, 0.12, 'load');
      }
      if (!far) return;
    }
    const W = b.mass * 9.81;
    let tot = v3();
    const per = new Map<Piece, V3>();
    for (const h of hits) { tot = add(tot, h.f); per.set(h.pc, add(per.get(h.pc) ?? v3(), h.f)); }
    // 实际冲击 = 质量 × 速度损失 / 时间步，接触力只用来决定方向和分布
    const Fm = Math.min(len(tot), (b.mass * b.dv) / DT);
    const speed = len(b.lv);
    const slow = Fm < W * 2.2;
    const bulky = b.pieces.length > 12 && hits.some((h) => brittle(h.pc));
    if ((slow && !bulky) || Fm < 15000) return;
    if (b.mass * speed > 900 && !slow) {
      const pos = this.piecePos(hits[0].pc);
      this.fx.push({ t: 'impact', pos, mat: hits[0].pc.mat, energy: Fm * DT });
    }
    const first = b.pieces[0];
    if (!first) return;
    if (!first.member) {
      // 碎块被远重于自己的东西砸中就粉碎
      const cap = chunkCap(first);
      if (Fm > cap * 1.6 && (first.mat !== 'steel') && this.rng.next() < 0.5) this.crumble(first);
      return;
    }
    const F = Fm;
    const scale = F / Math.max(1, len(tot));
    // 受撞构件自身损伤
    const hitMembers: Member[] = [];
    let crushedCap = 0;
    for (const [pc, f] of per) {
      const m = pc.member;
      if (!m || m.state !== 'loose') continue;
      hitMembers.push(m);
      const ratio = (len(f) * scale) / m.cap;
      if (ratio > 0.5 && !slow) {
        const lone = b.pieces.length === 1;
        const dmg = clamp((ratio - 0.5) * (lone ? 0.16 : 0.3), 0, 1.2);
        if (lone && this.awake > this.maxAwake * 0.9 && m.integrity - dmg < 0.1) continue;
        this.hurt(m, dmg, 'impact');
        if ((m.state as string) === 'gone') crushedCap += m.cap;
      }
    }
    if (!this.bodies.includes(b) || b.pieces.length === 0) return;
    // 逐层传力
    let brokenCap = 0;
    // 大块结构解体优先于小碎块占用刚体预算
    if (b.pieces.length > 1 && (this.awake < this.maxAwake || (b.pieces.length > 12 && this.awake < this.maxAwake * 1.5))) {
      const dir = norm(tot);
      const seen = new Set<number>();
      let layer = hitMembers.filter((m) => m.state === 'loose').map((m) => m.id);
      layer.forEach((i) => seen.add(i));
      let inside = layer.reduce((s, i) => s + this.members[i].mass, 0);
      while (layer.length) {
        const js: Joint[] = [];
        const next = new Set<number>();
        for (const id of layer) for (const jid of this.members[id].joints) {
          const J = this.joints[jid];
          if (!J.alive || J.def.b < 0) continue;
          const o = J.def.a === id ? J.def.b : J.def.a;
          if (seen.has(o) || this.members[o].state !== 'loose') continue;
          js.push(J);
          next.add(o);
        }
        if (js.length === 0) break;
        const beyond = Math.max(0, b.mass - inside);
        const need = F * (beyond / b.mass);
        let cap = 0;
        const caps = js.map((J) => { const c = this.jointCap(J, dir, seen); cap += c; return c; });
        if (need > cap * (slow ? 1 : 0.6)) {
          const r = need / Math.max(cap, 1);
          js.forEach((J, i) => {
            // 截面差异让断裂不完全整齐
            const lim = 0.75 + 0.5 * ((J.id * 0.618) % 1);
            if (r > lim) { this.breakJoint(J); brokenCap += caps[i]; }
            else if (!slow) J.health = Math.max(0.15, J.health - 0.3 * r);
          });
          if (r > 1.25) break;
        }
        layer = [...next];
        for (const i of layer) { seen.add(i); inside += this.members[i].mass; }
      }
    }
    if (b.dirty) {
      b.dirty = false;
      const J = Math.min(F, brokenCap + crushedCap) * DT;
      this.splitLoose(b, { hit: new Set(hitMembers.map((m) => m.id)), dir: norm(tot), impulse: J });
    } else if (through) {
      const keep = 0.8;
      b.rb.setLinvel(mul(b.lv, keep), true);
    }
  }

  private jointCap(J: Joint, dir: V3, near: Set<number>): number {
    const d = J.def;
    const A = this.members[d.a], B = this.members[d.b];
    const n = qRot(qMul(this.pieceRot(A.piece), qConj(A.def.q)), d.n);
    // 从受撞侧指向外侧
    const s = near.has(d.a) ? 1 : -1;
    const c = dot(dir, n) * s;
    const area = d.w * d.h * this.jointEff(J);
    const st = Math.max(0.1, Math.min(1.2, d.s)) * (isInfill(A.def.kind) || isInfill(B.def.kind) ? 0.4 : 1);
    const fc = Math.min(A.mat.fc, B.mat.fc), ft = Math.min(A.mat.ft, B.mat.ft), fv = Math.min(A.mat.fv, B.mat.fv);
    const axial = c > 0 ? c * fc * 0.6 : -c * ft;
    return area * st * (axial + Math.sqrt(Math.max(0, 1 - c * c)) * fv * 0.6);
  }

  /** 动态块内部断裂后按连通性拆成多个刚体 */
  private splitLoose(b: Body, imp: { hit: Set<number>; dir: V3; impulse: number } | null): void {
    if (!this.bodies.includes(b)) return;
    const ids = b.pieces.filter((p) => p.member).map((p) => p.member!.id);
    if (ids.length === 0) return;
    const comps = this.components(ids);
    const preLv = b.lv, preAv = b.av, origin = b.p;
    const postLv = cp(b.rb.linvel()), postAv = cp(b.rb.angvel());
    const at = (lv: V3, av: V3, p: V3): V3 => add(lv, cross(av, sub(p, origin)));
    const vel = (comp: number[]): { lv: V3; av: V3 } => {
      let c = v3(), M = 0;
      for (const id of comp) { const m = this.members[id]; c = add(c, mul(this.piecePos(m.piece), m.mass)); M += m.mass; }
      c = mul(c, 1 / M);
      if (!imp || comp.some((id) => imp.hit.has(id))) return { lv: at(postLv, postAv, c), av: postAv };
      // 断开的远端没有被完全刹住：保留撞击前速度，只扣掉断裂吸收的冲量
      let lv = at(preLv, preAv, c);
      const into = -dot(lv, imp.dir);
      if (into > 0) lv = add(lv, mul(imp.dir, Math.min(into, imp.impulse / M)));
      return { lv, av: preAv };
    };
    if (comps.length === 1) {
      if (imp && !comps[0].some((id) => imp.hit.has(id))) {
        const v = vel(comps[0]);
        b.rb.setLinvel(v.lv, true);
        b.rb.setAngvel(v.av, true);
      }
      b.rb.wakeUp();
      return;
    }
    comps.sort((x, y) => y.length - x.length);
    const vels = comps.map(vel);
    const hinge = b.hinge, tilt = this.tiltOf(b), M = b.mass;
    // 大块在空中折断：断口喷出一股粉尘
    if (!imp && comps[1].reduce((s, id) => s + this.members[id].mass, 0) > 4000) {
      const own = new Set(comps[1]);
      const cut = comps[1].find((id) => this.members[id].joints.some((j) => { const J = this.joints[j]; return !J.alive && !own.has(J.def.a === id ? J.def.b : J.def.a); })) ?? comps[1][0];
      const pc = this.members[cut].piece;
      this.fx.push({ t: 'impact', pos: this.piecePos(pc), mat: pc.mat, energy: 60000 });
    }
    comps.forEach((comp, i) => {
      const n = this.spawnBody(comp.map((id) => this.members[id].piece), vels[i].lv, vels[i].av);
      // 倾倒途中掉下零件，主体仍绕原来的铰线继续转
      if (hinge && n.mass > M * 0.6) this.setHinge(n, hinge.at, hinge.dir, tilt, hinge.until);
    });
  }

  /**
   * 运动中的结构也在受力：倾倒的烟囱会被自身惯性折断，下坠的楼层会被托住的一角掰开。
   * 做法是惯性释放（inertia relief）：接触力、铰反力、重力作用在各构件上，
   * 由合力与合力矩算出刚体加速度，再把惯性力反加回去，外荷载自平衡，
   * 剩下的就是各连接必须传递的内力。
   */
  private analyseFlight(): void {
    const list: Body[] = [];
    for (const b of this.bodies) {
      if (!b.dynamic || !b.awake || b.isBall || b.isVehicle || b.item || b.dirty) continue;
      if (b.pieces.length < 4 || b.mass < 2500 || !b.pieces[0].member) { b.flight = null; continue; }
      if (b.rest || b.still > 60) continue;
      list.push(b);
    }
    list.sort((a, b) => b.mass - a.mass);
    let budget = 70000; // 连接数 × 迭代次数
    for (const b of list.slice(0, 6)) {
      if (budget <= 0) break;
      if (!b.flight) {
        const ids = b.pieces.filter((p) => p.member).map((p) => p.member!.id);
        const r = this.buildLoad(ids, [], true);
        r.load.gravity = 0;
        b.flight = { sys: { group: '', ids, load: r.load, jointIds: r.jointIds, topoDirty: false, stiffDirty: false, extDirty: true, cooldown: 0, body: b, settled: false }, touch: new Map(), next: this.tick };
      }
      const F = b.flight, sys = F.sys, load = sys.load!;
      if (load.nj === 0) continue;
      if (sys.stiffDirty) {
        sys.stiffDirty = false;
        sys.jointIds.forEach((jid, k) => { if (jid >= 0) load.joints[k].eff = this.jointEff(this.joints[jid]); });
        load.refreshStiffness();
      }
      if (load.converged || sys.extDirty) {
        if (this.tick < F.next) continue;
        F.next = this.tick + 3;
        sys.extDirty = false;
        this.flightLoads(b);
        load.restart();
      }
      const k = clamp(Math.floor(Math.min(budget, 45000) / load.nj), 6, 120);
      budget -= k * load.nj;
      if (load.iterate(k, 4e-3)) this.evaluate(sys);
    }
    for (const b of this.bodies) if (b.flight) for (const f of b.flight.touch.values()) { f.x *= 1 - FLIGHT_MIX; f.y *= 1 - FLIGHT_MIX; f.z *= 1 - FLIGHT_MIX; }
  }

  private flightLoads(b: Body): void {
    const F = b.flight!, load = F.sys.load!, ids = F.sys.ids;
    const inv = qConj(b.q);
    const g = qRot(inv, v3(0, -9.81, 0)), w = qRot(inv, cp(b.rb.angvel()));
    // 质量与惯量用同一组集中质量，保证释放后严格自平衡
    let M = 0, c = v3();
    load.nodes.forEach((n) => { M += n.mass; c = add(c, mul(n.pos, n.mass)); });
    c = mul(c, 1 / M);
    let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
    let sum = v3(), tor = v3();
    // 接触力合计不超过数倍自重：更猛的瞬时冲击由 impactLoose 处理
    let tot = 0;
    for (const f of F.touch.values()) tot += len(f);
    const lim = Math.min(1, (3 * M * 9.81) / Math.max(1, tot));
    const ext: V3[] = [];
    load.nodes.forEach((n, i) => {
      const r = sub(n.pos, c), m = n.mass;
      xx += m * (r.y * r.y + r.z * r.z); yy += m * (r.x * r.x + r.z * r.z); zz += m * (r.x * r.x + r.y * r.y);
      xy -= m * r.x * r.y; xz -= m * r.x * r.z; yz -= m * r.y * r.z;
      const t = F.touch.get(ids[i]);
      const e = t ? mul(qRot(inv, t), lim) : v3();
      ext.push(e);
      sum = add(sum, e);
      tor = add(tor, cross(r, e));
    });
    const e0 = 1e-3 * (xx + yy + zz) + 1e-6;
    const Ii = inv3(xx + e0, yy + e0, zz + e0, xy, xz, yz);
    const Iw = v3(xx * w.x + xy * w.y + xz * w.z, xy * w.x + yy * w.y + yz * w.z, xz * w.x + yz * w.y + zz * w.z);
    const gyro = cross(w, Iw);
    if (b.hinge) {
      // 铰点加速度为零，反求铰反力
      const rh = sub(qRot(inv, sub(b.hinge.at, b.p)), c);
      const a = add(mul(sum, 1 / M), g), al = Ii(sub(tor, gyro));
      const at = add(add(a, cross(al, rh)), cross(w, cross(w, rh)));
      const col = (e: V3): V3 => add(mul(e, 1 / M), cross(Ii(cross(rh, e)), rh));
      const R = solve3(col(v3(1, 0, 0)), col(v3(0, 1, 0)), col(v3(0, 0, 1)), mul(at, -1));
      // 由铰线附近的底部构件按距离分担
      const hp = add(rh, c), dir = qRot(inv, b.hinge.dir);
      const low = load.nodes.reduce((m, n) => Math.min(m, n.pos.y), Infinity) + 1.2;
      const near = load.nodes.map((n, i) => ({ i, w: n.pos.y > low ? 0 : Math.exp(-((dot(sub(n.pos, hp), dir) / 0.7) ** 2)) })).filter((o) => o.w > 0.02);
      const W = near.reduce((s, o) => s + o.w, 0);
      for (const o of near) {
        const f = mul(R, o.w / W);
        ext[o.i] = add(ext[o.i], f);
        sum = add(sum, f);
        tor = add(tor, cross(sub(load.nodes[o.i].pos, c), f));
      }
    }
    const a = mul(sum, 1 / M), al = Ii(sub(tor, gyro));
    load.nodes.forEach((n, i) => {
      const r = sub(n.pos, c);
      const ac = add(add(a, cross(al, r)), cross(w, cross(w, r)));
      n.ext.x = ext[i].x - n.mass * ac.x;
      n.ext.y = ext[i].y - n.mass * ac.y;
      n.ext.z = ext[i].z - n.mass * ac.z;
    });
  }

  /** 停稳却仍成块站立的结构：以接触点为支座重新算承重 */
  private analyseResting(): void {
    for (const b of [...this.bodies]) {
      if (!b.dynamic || b.isBall || b.restDone || b.still < 25 || b.pieces.length < 5) continue;
      if (!b.rest) {
        const ids = b.pieces.filter((p) => p.member).map((p) => p.member!.id);
        const index = new Map(ids.map((id, i) => [id, i]));
        const sup: LoadJoint[] = [];
        const seen = new Set<number>();
        for (const pc of b.pieces) {
          if (!pc.member || !pc.collider) continue;
          const m = pc.member;
          this.world.contactPairsWith(pc.collider, (c2) => {
            const other = this.byCollider.get(c2.handle);
            if (other && other.body === b) return;
            const key = m.id * 100003 + c2.handle;
            if (seen.has(key)) return;
            seen.add(key);
            let p: V3 | null = null;
            this.world.contactPair(pc.collider!, c2, (man) => {
              let s = v3(), n = 0;
              for (let k = 0; k < man.numSolverContacts(); k++) { const q = man.solverContactPoint(k); if (q) { s = add(s, cp(q)); n++; } }
              if (n) p = mul(s, 1 / n);
            });
            if (!p) return;
            const n = v3(0, -1, 0);
            const [t1, t2] = tangents(n);
            const w = Math.min(0.5, 2 * Math.min(m.def.half.x, m.def.half.y, m.def.half.z) + 0.1);
            sup.push({ a: index.get(m.id)!, b: -1, p, n, t1, t2, w, h: w, L: supportHalf(m.def, v3(0, 1, 0)), k: 1, bend: 0.05, E: m.mat.E, fc: 1e12, ft: 1e12, fv: 1e12, eff: 1 });
          });
        }
        if (sup.length === 0) { b.restDone = true; continue; }
        const r = this.buildLoad(ids, sup);
        b.rest = { group: '', ids, load: r.load, jointIds: r.jointIds, topoDirty: false, stiffDirty: false, extDirty: false, cooldown: 0, body: b, settled: false };
      }
      const sys = b.rest;
      if (sys.stiffDirty) {
        sys.stiffDirty = false;
        sys.jointIds.forEach((jid, k) => { if (jid >= 0) sys.load!.joints[k].eff = this.jointEff(this.joints[jid]); });
        sys.load!.refreshStiffness();
      }
      if (sys.load!.iterate(clamp(Math.round(16000 / Math.max(1, sys.load!.nj)), 10, 80))) {
        this.evaluate(sys);
        if (!sys.stiffDirty) { b.restDone = true; b.rest = null; }
      }
    }
  }

  // ───────────── 指标 ─────────────

  updateMetrics(): void {
    const M = this.metrics;
    let gone = this.carved.main, steel = this.carved.steel, nTot = this.carved.other, nDmg = this.carved.other, stand = 0;
    const cleared = new Map<Body, boolean>();
    for (const m of this.members) {
      if (m.state === 'split') continue;
      const prot = m.def.group !== 'main';
      if (prot) {
        const w = m.mass;
        nTot += w;
        nDmg += w * (m.state === 'attached' ? 1 - m.integrity : 1);
        continue;
      }
      if (m.state === 'attached') { stand = Math.max(stand, m.def.pos.y + supportHalf(m.def, v3(0, 1, 0))); continue; }
      let ok = true;
      if (m.state === 'loose') {
        const b = m.piece.body;
        let c = cleared.get(b);
        if (c === undefined) {
          c = this.isCleared(b);
          cleared.set(b, c);
          if (!c) stand = Math.max(stand, this.topOf(b));
        }
        ok = c;
      }
      if (ok) {
        gone += m.mass;
        steel += m.mass * m.mat.steelRatio * m.salvage;
      }
    }
    M.demolished = M.total > 0 ? gone / M.total : 0;
    M.steel = steel;
    M.neighborDamage = nTot > 0 ? nDmg / nTot : 0;
    M.standing = stand;
  }

  private topOf(b: Body): number {
    let top = 0;
    for (const pc of b.pieces) {
      const up = qRot(qConj(this.pieceRot(pc)), v3(0, 1, 0));
      top = Math.max(top, this.piecePos(pc).y + Math.abs(up.x) * pc.half.x + Math.abs(up.y) * pc.half.y + Math.abs(up.z) * pc.half.z);
    }
    return top;
  }

  /** 必须真的落下来：脱离后仍停在高处的部分不算拆除 */
  private isCleared(b: Body): boolean {
    if (this.topOf(b) <= Math.max(2.6, this.height0 * 0.4)) return true;
    // 已经倒下、只是斜架在废墟上的也算：整体歪过 45 度，重心落到原高的四成以下
    const ref = b.pieces.find((p) => p.member);
    if (!ref?.member || qRot(qMul(this.pieceRot(ref), qConj(ref.member.def.q)), v3(0, 1, 0)).y > 0.7) return false;
    let m = 0, y = 0;
    for (const p of b.pieces) { m += p.mass; y += p.mass * this.piecePos(p).y; }
    return y / m <= this.height0 * 0.4;
  }

  /** 是否已基本静止 */
  get quiet(): boolean {
    if (this.detonateTick >= 0) return false;
    let moving = 0;
    for (const b of this.bodies) if (b.dynamic && !b.isBall && !b.isVehicle && !b.item && b.awake && b.still < 12) moving++;
    return moving === 0 && this.systems.every((s) => s.settled || !s.load);
  }

  free(): void {
    this.events.free();
    this.world.free();
  }
}

const cp = (v: { x: number; y: number; z: number }): V3 => ({ x: v.x, y: v.y, z: v.z });

/** 三列向量组成的 3×3 方程组 [a b c]·x = r */
function solve3(a: V3, b: V3, c: V3, r: V3): V3 {
  const D = dot(a, cross(b, c)) || 1e-12;
  return v3(dot(r, cross(b, c)) / D, dot(a, cross(r, c)) / D, dot(a, cross(b, r)) / D);
}

/** 对称惯量矩阵求逆，返回乘法函数 */
function inv3(xx: number, yy: number, zz: number, xy: number, xz: number, yz: number): (v: V3) => V3 {
  const a = v3(xx, xy, xz), b = v3(xy, yy, yz), c = v3(xz, yz, zz);
  return (v) => solve3(a, b, c, v);
}

/** 混凝土构件在持续重压下会压溃；型钢有延性，砖筒靠残余砌体当铰支，都不在此列 */
const brittle = (pc: Piece): boolean => pc.mat === 'concrete' && pc.member !== null && pc.member.def.kind !== 'tank';

/** 截面越大越耐打 */
export function sizeFactor(d: MemberDef): number {
  const s = [d.half.x * 2, d.half.y * 2, d.half.z * 2].sort((a, b) => a - b);
  return clamp(Math.sqrt((s[0] * s[1]) / 0.16), 0.45, 2.6);
}

/** 药包威力对应的损伤量，虚构数值 */
const blastPunch = (power: number): number => 1.5 + 1.3 * power;

/** 板的抗凿系数，随厚度变化 */
export const plateFactor = (d: MemberDef): number => clamp((Math.min(d.half.x, d.half.y, d.half.z) * 2) / 0.24, 0.45, 1.8);

/** 构件抗撞能力（N）：最小截面 × 抗剪/抗拉强度 */
function impactCap(d: MemberDef, mat: Material): number {
  const s = [d.half.x * 2, d.half.y * 2, d.half.z * 2].sort((a, b) => a - b);
  return Math.max(20000, s[0] * s[1] * 0.5 * (mat.ft + mat.fv) * 1.1 * (d.fill ?? 1)) * (d.hard ?? 1);
}

function chunkCap(pc: Piece): number {
  const s = [pc.half.x * 2, pc.half.y * 2, pc.half.z * 2].sort((a, b) => a - b);
  const m = MATERIALS[pc.mat];
  return Math.max(30000, s[0] * s[1] * (m.ft + m.fv));
}
