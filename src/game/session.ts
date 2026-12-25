import type { DecorDef } from '../sim/blueprint';
import { type SiteProp, SEA_BED, SEA_LEVEL, quayOf, siteProps } from '../levels/site';
/**
 * 一次作业。集中处理规则：玩家移动、工具射程与耗材、警报、物品、收工判定。
 * 不依赖 DOM / Three.js，浏览器与自动测试共用同一套规则。
 */
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { type V3, add, clamp, cross, dist, len, mul, norm, qRot, sub, v3 } from '../core/math';
import { ballStats, blastStats, breakerStats, dozerStats, hammerStats, type ToolId } from '../economy/tools';
import type { RunResult } from '../economy/settle';
import { type ItemDef, type Ladder, type LevelDef, moundHull } from '../levels';
import { type Body, type Charge, DT, type FxEvent, type Piece, Simulation } from '../sim/simulation';

export type Phase = 'plan' | 'alarm' | 'done';
export const HAMMER_REACH = 3.1;
export const HAMMER_HEIGHT = 3.4;
export const PICK_REACH = 2.6;
export const TRUCK_RADIUS = 4.5;

export interface Hit { piece: Piece; point: V3; normal: V3 }
export interface ItemState { def: ItemDef; body: Body; taken: boolean }
export interface Mark { piece: Piece | null; p: V3; n: V3 }
export type Notice = { text: string; kind: 'info' | 'good' | 'warn' };

export interface MoveInput { x: number; z: number; run: boolean; jump: boolean }

export class Player {
  pos: V3;
  prev: V3;
  yaw: number;
  pitch = 0;
  vy = 0;
  grounded = true;
  climbing = false;
  readonly eye = 1.58;
  private body: RAPIER_NS.RigidBody;
  private col: RAPIER_NS.Collider;
  private ctl: RAPIER_NS.KinematicCharacterController;
  stuck = 0;
  /** 码头边缘，人走到这儿为止 */
  maxX = 60;

  constructor(private R: typeof RAPIER_NS, private world: RAPIER_NS.World, spawn: V3, yaw: number) {
    this.pos = { ...spawn };
    this.prev = { ...spawn };
    this.yaw = yaw;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + 0.86, spawn.z));
    this.col = world.createCollider(R.ColliderDesc.capsule(0.54, 0.3).setFriction(0), this.body);
    this.ctl = world.createCharacterController(0.02);
    this.ctl.enableAutostep(0.45, 0.2, true);
    this.ctl.enableSnapToGround(0.3);
    this.ctl.setMaxSlopeClimbAngle(0.95);
    this.ctl.setApplyImpulsesToDynamicBodies(true);
    this.ctl.setCharacterMass(90);
  }

  get eyePos(): V3 { return v3(this.pos.x, this.pos.y + this.eye, this.pos.z); }
  forward(): V3 {
    const c = Math.cos(this.pitch);
    return v3(-Math.sin(this.yaw) * c, Math.sin(this.pitch), -Math.cos(this.yaw) * c);
  }

  step(inp: MoveInput, ladders: readonly Ladder[] = []): void {
    this.prev = { ...this.pos };
    const sp = inp.run ? 7 : 4.2;
    const l = Math.hypot(inp.x, inp.z);
    const k = l > 1 ? 1 / l : 1;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let mx = (inp.x * c + inp.z * s) * k * sp, mz = (-inp.x * s + inp.z * c) * k * sp;
    const lad = ladders.find((q) => {
      const dx = this.pos.x - q.x, dz = this.pos.z - q.z, out = dx * q.nx + dz * q.nz;
      return Math.abs(dx * q.nz - dz * q.nx) < 0.55 && out > -0.4 && out < 0.8 && this.pos.y < q.top + 0.5;
    });
    const into = lad ? -(mx * lad.nx + mz * lad.nz) : 0;
    this.climbing = !!lad && (into > 0.5 || !this.grounded);
    if (this.climbing) {
      // 面朝梯子前进就往上爬，后退往下，松手停住
      this.vy = into > 0.5 ? (this.pos.y < lad!.top ? 2.8 : 0) : into < -0.5 ? -2.8 : 0;
      if (this.vy !== 0) {
        // 上下爬时贴住梯子，不往别处飘
        const dx = this.pos.x - lad!.x - lad!.nx * 0.42, dz = this.pos.z - lad!.z - lad!.nz * 0.42;
        mx = clamp(-dx * 8, -2, 2); mz = clamp(-dz * 8, -2, 2);
      }
    } else {
      if (this.grounded && inp.jump) this.vy = 5;
      this.vy = Math.max(-25, this.vy - 14 * DT);
    }
    this.ctl.computeColliderMovement(this.col, { x: mx * DT, y: this.vy * DT, z: mz * DT });
    const m = this.ctl.computedMovement();
    this.grounded = this.ctl.computedGrounded();
    if (this.grounded && this.vy < 0) this.vy = -0.5;
    if (m.y < 0.0005 && this.vy > 0.5) this.vy = 0;
    this.pos = v3(clamp(this.pos.x + m.x, -60, this.maxX), Math.max(0, this.pos.y + m.y), clamp(this.pos.z + m.z, -60, 60));
    const want = Math.hypot(mx, mz) * DT;
    this.stuck = want > 0.01 && Math.hypot(m.x, m.z) < want * 0.05 ? this.stuck + 1 : 0;
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + 0.86, z: this.pos.z });
  }

  teleport(p: V3): void {
    this.pos = { ...p }; this.prev = { ...p }; this.vy = 0;
    this.body.setTranslation({ x: p.x, y: p.y + 0.86, z: p.z }, true);
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y + 0.86, z: p.z });
  }

  /** 只挪水平位置，不打断插值 */
  shift(x: number, z: number): void { this.pos = v3(x, this.pos.y, z); this.body.setNextKinematicTranslation({ x, y: this.pos.y + 0.86, z }); }

  setSolid(on: boolean): void { this.col.setEnabled(on); }
  dispose(): void { this.world.removeCharacterController(this.ctl); void this.R; }
}

export interface Vehicle { body: Body; yaw: number; speed: number }

export class Session {
  readonly sim: Simulation;
  /** 外挂装饰件，只给渲染用 */
  readonly decor: readonly DecorDef[];
  readonly player: Player;
  readonly items: ItemState[] = [];
  readonly marks: Mark[] = [];
  phase: Phase = 'plan';
  consumables = 0;
  /** 警报触发的 tick */
  alarmTick = -1;
  vehicle: Vehicle | null = null;
  driving = false;
  /** 正在工作的破碎锤目标 */
  breaking: { hit: Hit; ticks: number } | null = null;
  notices: Notice[] = [];
  /** 供渲染与音效消费的事件 */
  fx: FxEvent[] = [];
  /** 沙盒模式：不计费、无警报 */
  readonly sandbox: boolean;
  goalReached = false;
  laddersUp = true;
  /** 首次大规模倒塌的 tick，回放用 */
  collapseTick = -1;
  lastActive = 0;
  steelReach = 0;
  private lastHammer = -100;
  private fallen = 0;
  readonly used = new Set<ToolId>();

  constructor(
    R: typeof RAPIER_NS,
    readonly level: LevelDef,
    readonly tools: Record<ToolId, number>,
    readonly runId: string,
    o: { sandbox?: boolean; maxAwake?: number; found?: readonly string[] } = {},
  ) {
    const built = level.build();
    this.sandbox = !!o.sandbox;
    this.decor = built.bp.decor;
    this.solids = siteProps(level).filter((o) => o.hx > 0);
    const quay = quayOf(level);
    this.sim = new Simulation(R, built.bp, { targets: built.targets, fixed: built.fixed, wear: built.wear, maxAwake: o.maxAwake, solids: level.mounds?.map(moundHull), tough: level.tough, sea: quay === null ? undefined : { quay, level: SEA_LEVEL, bed: SEA_BED } });
    for (const def of level.items) {
      if (this.sandbox || (o.found?.includes(def.id) && !def.clue)) continue;
      if (o.found?.includes(def.id)) continue;
      this.items.push({ def, body: this.sim.addItem(def.id, def.pos), taken: false });
    }
    this.player = new Player(R, this.sim.world, level.spawn.pos, level.spawn.yaw);
    if (quay !== null) this.player.maxX = quay - 0.55;
    this.sim.world.step();
  }

  get time(): number { return this.sim.tick * DT; }
  get alarmTime(): number { return this.alarmTick < 0 ? 0 : (this.sim.tick - this.alarmTick) * DT; }
  get alarmLeft(): number { return this.level.alarm - this.alarmTime; }
  get nearTruck(): boolean { const t = this.level.truck.pos; return Math.hypot(this.player.pos.x - t.x, this.player.pos.z - t.z) < TRUCK_RADIUS; }

  say(text: string, kind: Notice['kind'] = 'info'): void { this.notices.push({ text, kind }); }
  private spend(x: number): void { if (!this.sandbox) this.consumables += x; }

  /** 正在往皮卡走（界面给出了路线） */
  homing = false;
  private trail = { x: 0, z: 0, push: 0 };
  /** 往回走时被废墟围住：使劲走了五秒还没挪出一米半，就把人拉回车旁 */
  private dugIn(inp: MoveInput): void {
    const p = this.player.pos, T = this.trail;
    if (!this.homing || this.nearTruck || Math.hypot(p.x - T.x, p.z - T.z) > 1.5) { this.trail = { x: p.x, z: p.z, push: 0 }; return; }
    if (Math.hypot(inp.x, inp.z) > 0.2 && ++T.push > 300) { T.push = 0; this.toTruck(); this.say('被废墟围住了，工友把你拉回了皮卡旁'); }
  }

  step(input: MoveInput): void {
    if (this.phase === 'done') return;
    if (this.driving && this.vehicle) this.drive(input);
    else {
      if (this.laddersUp && this.sim.metrics.demolished > 0.1) this.laddersUp = false; // 楼一塌，梯子跟着倒
      this.player.step(input, this.laddersUp ? this.level.ladders : undefined);
      this.bump();
      if (this.player.stuck > 150) { this.player.stuck = 0; this.toTruck(); this.say('被废墟卡住了，已回到皮卡旁'); }
      this.dugIn(input);
      if (this.vehicle) this.idleVehicle();
    }
    if (this.breaking) this.runBreaker();
    this.sim.step();
    if (this.vehicle && this.vehicle.body.p.y < -0.9) { // 开进海里了
      if (this.driving) this.toTruck();
      this.sim.removeVehicle(this.vehicle.body); this.vehicle = null;
      this.callVehicle();
      this.say('推土机掉进海里了，调度又开来一台', 'warn');
    }
    for (const e of this.sim.fx) {
      this.fx.push(e);
      if (e.t === 'explosion') this.raiseAlarm('爆破声惊动了巡查队！');
      if (e.t === 'collapse') { this.fallen += e.mass; if (this.collapseTick < 0 && e.mass > 1500) this.collapseTick = this.sim.tick; }
    }
    this.sim.fx.length = 0;
    if (this.fallen > 4000) this.raiseAlarm('倒塌声惊动了巡查队！');
    if (this.sim.metrics.awake > 0) this.lastActive = this.sim.tick;
    if (!this.goalReached && this.sim.tick % 15 === 0 && this.mainGoalsMet()) {
      this.goalReached = true;
      this.say(this.sandbox ? '已经拆平了' : '合同目标达成！跟着箭头回皮卡收工，也可以继续清理', 'good');
    }
  }

  raiseAlarm(why: string): void {
    if (this.sandbox || this.level.alarm <= 0 || this.alarmTick >= 0) return;
    this.alarmTick = this.sim.tick;
    this.phase = 'alarm';
    this.say(`${why}${this.level.alarm} 秒内回皮卡离场`, 'warn');
  }

  /** 皮卡和场边的板房、集装箱是实心的：人贴着边滑过去，不会走进去 */
  private bump(): void {
    const t = this.level.truck, p = this.player.pos;
    this.pushOut(t.pos.x, t.pos.z, t.yaw, 1.3, 2.95, 1.6);
    for (const o of this.solids) if (Math.abs(o.x - p.x) < 8 && Math.abs(o.z - p.z) < 8) this.pushOut(o.x, o.z, o.ry, o.hx + 0.3, o.hz + 0.3, 1.9);
    for (const m of this.level.mounds ?? []) { // 土坡：贴着坡脚滑开
      const dx = (p.x - m.x) / m.rx, dz = (p.z - m.z) / m.rz, l = Math.hypot(dx, dz), k = 0.93;
      if (l < k && l > 0.01 && p.y < 2) this.player.shift(m.x + (dx / l) * k * m.rx, m.z + (dz / l) * k * m.rz);
    }
  }
  private readonly solids: SiteProp[];
  private pushOut(x: number, z: number, yaw: number, hx: number, hz: number, h: number): void {
    const p = this.player.pos, c = Math.cos(yaw), s = Math.sin(yaw), dx = p.x - x, dz = p.z - z;
    if (p.y > h) return;
    let lx = dx * c - dz * s, lz = dx * s + dz * c;
    const ox = hx - Math.abs(lx), oz = hz - Math.abs(lz);
    if (ox <= 0 || oz <= 0) return;
    if (ox < oz) lx += Math.sign(lx || 1) * ox; else lz += Math.sign(lz || 1) * oz;
    this.player.shift(x + lx * c + lz * s, z - lx * s + lz * c);
  }

  toTruck(): void {
    const t = this.level.truck;
    if (this.driving) this.leaveVehicle();
    this.player.teleport(v3(t.pos.x + Math.cos(t.yaw) * 2.6, 0, t.pos.z - Math.sin(t.yaw) * 2.6));
  }

  // ───────────── 工具 ─────────────

  /** 大锤：从第一人称挥击，或在俯瞰时点选低处构件 */
  hammer(o: V3, d: V3, remote: boolean): Hit | 'far' | 'high' | 'wait' | null {
    const st = hammerStats(this.tools.hammer);
    if ((this.sim.tick - this.lastHammer) * DT < st.cooldown) return 'wait';
    const h = this.sim.pick(o, d, remote ? 400 : 60);
    if (!h) return null;
    if (!remote && dist(o, h.point) > HAMMER_REACH) return 'far';
    if (remote && h.point.y > HAMMER_HEIGHT) return 'high';
    this.lastHammer = this.sim.tick;
    this.used.add('hammer');
    this.sim.strike(h.piece, h.point, remote ? mul(h.normal, -1) : norm(d), st.strength, 'hammer', st.radius);
    return h;
  }

  /** 破碎锤：持续按住时每帧调用；返回 null 表示没有可凿的目标 */
  breaker(o: V3, d: V3): Hit | 'high' | null {
    const st = breakerStats(this.tools.breaker);
    const h = this.sim.pick(o, d);
    if (!h) { this.breaking = null; return null; }
    if (h.point.y > st.reach) { this.breaking = null; return 'high'; }
    if (this.breaking && this.breaking.hit.piece === h.piece) this.breaking.hit = h;
    else this.breaking = { hit: h, ticks: 0 };
    this.used.add('breaker');
    return h;
  }

  stopBreaker(): void { this.breaking = null; }

  private runBreaker(): void {
    const b = this.breaking!;
    if (b.hit.piece.dead >= 0) { this.breaking = null; return; }
    b.ticks++;
    const st = breakerStats(this.tools.breaker);
    this.spend(st.costPerSec * DT);
    if (b.ticks < 20) return; // 机械臂就位
    this.sim.strike(b.hit.piece, b.hit.point, mul(b.hit.normal, -1), st.dps * DT, 'breaker', 0.5);
  }

  /** 铁球：把吊车摆到目标前，dir 为朝向目标的水平方向 */
  aimBall(o: V3, d: V3): Hit | null {
    const st = ballStats(this.tools.ball);
    const h = this.sim.pick(o, d);
    if (!h) return null;
    const dir = Math.abs(h.normal.y) > 0.8 ? norm(v3(d.x, 0, d.z)) : norm(v3(-h.normal.x, 0, -h.normal.z));
    // 正对着打最狠；但点在柱子窄边上时，正对的方向会贴着墙摆空。后拉路线被挡就向两侧找一条空的
    let best = { at: h.point, dir, room: this.sim.ballRoom(h.point, dir, st.radius, st.rope) };
    const side = Math.sign(dir.x * d.z - dir.z * d.x) || 1; // 先往玩家看过来的那一侧转
    for (let k = 1; k <= 12 && best.room < 1; k++) {
      const a = Math.ceil(k / 2) * (Math.PI / 12) * 1.25 * (k % 2 ? side : -side), c = Math.cos(a), s = Math.sin(a);
      const e = v3(dir.x * c - dir.z * s, 0, dir.x * s + dir.z * c);
      const q = this.sim.pick(sub(v3(h.point.x + dir.x * 0.1, h.point.y, h.point.z + dir.z * 0.1), mul(e, 8)), e, 12);
      if (!q || q.piece !== h.piece) continue;
      const room = this.sim.ballRoom(q.point, e, st.radius, st.rope);
      if (room > best.room) best = { at: q.point, dir: e, room };
    }
    this.sim.placeBall(best.at, best.dir, st.radius, st.mass, st.rope);
    return h;
  }

  /** 在保持落点附近的前提下调整方位与高度 */
  adjustBall(turn: number, lift: number): void {
    const b = this.sim.ball;
    if (!b || b.mode !== 'hold') return;
    const c = Math.cos(turn), s = Math.sin(turn);
    const dir = v3(b.dir.x * c + b.dir.z * s, 0, -b.dir.x * s + b.dir.z * c);
    const low = v3(b.tip.x, b.tip.y - b.rope, b.tip.z);
    const target = add(low, mul(b.dir, b.radius + 0.1));
    target.y = clamp(target.y + lift, b.radius, 34);
    this.sim.moveBall(target, dir);
  }

  swingBall(): boolean {
    const b = this.sim.ball;
    if (!b || b.mode !== 'hold') return false;
    this.spend(ballStats(this.tools.ball).costPerSwing);
    this.used.add('ball');
    this.sim.swingBall();
    return true;
  }

  get blast(): { slots: number; maxPower: number; costPerPower: number } { return blastStats(this.tools.blast); }

  placeCharge(o: V3, d: V3, power: number, delay: number, maxDist = 400): Charge | 'full' | null {
    const st = this.blast;
    if (!this.sandbox && this.sim.charges.length >= st.slots) return 'full';
    const h = this.sim.pick(o, d, maxDist);
    if (!h || !h.piece.member) return null;
    return this.sim.addCharge(h.piece, h.point, h.normal, clamp(Math.round(power), 1, st.maxPower), clamp(delay, 0, 10));
  }

  /**
   * 以最后一个点位为样板，在同一层、同类的其余承重构件上照样布点；step 为由近到远每点递增的延时。
   * 返回新布的数量，点位不够时布到满为止。
   */
  fillCharges(step: number): number {
    const cs = this.sim.charges, ref = cs[cs.length - 1], m0 = ref?.piece.member;
    if (!m0) return 0;
    const cap = this.sandbox ? Infinity : this.blast.slots, used = new Set(cs.map((c) => c.piece.member?.id));
    const p0 = this.sim.piecePos(ref.piece), f = ref.lp.y / Math.max(0.1, m0.def.half.y);
    const near = (a: number, b: number, k: number): boolean => Math.abs(a - b) <= k * Math.max(a, b) + 0.05;
    const todo = this.sim.members.filter((m) => m.state === 'attached' && m.def.group === 'main' && m.def.kind === m0.def.kind && m.def.mat === m0.def.mat && !used.has(m.id) && Math.abs(this.sim.piecePos(m.piece).y - p0.y) < 0.7 && near(m.def.half.y, m0.def.half.y, 0.3))
      .map((m) => ({ m, d: dist(this.sim.piecePos(m.piece), p0) })).sort((a, b) => a.d - b.d);
    let n = 0;
    for (const { m } of todo) {
      if (cs.length >= cap) break;
      const h = m.def.half, l = v3(clamp(ref.lp.x, -h.x, h.x), f * h.y, clamp(ref.lp.z, -h.z, h.z));
      // 贴在与样板相同的那个面上
      if (Math.abs(ref.ln.x) > 0.7) l.x = Math.sign(ref.ln.x) * h.x; else if (Math.abs(ref.ln.z) > 0.7) l.z = Math.sign(ref.ln.z) * h.z;
      const q = this.sim.pieceRot(m.piece), at = add(this.sim.piecePos(m.piece), qRot(q, l));
      if (this.sim.addCharge(m.piece, at, qRot(q, ref.ln), ref.power, clamp(Math.round((ref.delay + step * (n + 1)) * 100) / 100, 0, 10))) n++; else break;
    }
    return n;
  }

  chargeCost(): number { return this.sim.charges.reduce((s, c) => s + c.power * this.blast.costPerPower, 0); }

  detonate(): boolean {
    const cost = this.chargeCost();
    if (!this.sim.detonate()) return false;
    this.spend(cost);
    this.used.add('blast');
    return true;
  }

  // 推土机
  callVehicle(): void {
    if (this.vehicle) return;
    const st = dozerStats(this.tools.dozer);
    const t = this.level.truck;
    const p = v3(t.pos.x + Math.cos(t.yaw) * 5, 0.05, t.pos.z - Math.sin(t.yaw) * 5);
    const yaw = Math.atan2(p.x, p.z);
    this.vehicle = { body: this.sim.addVehicle(p, yaw, st.mass), yaw, speed: 0 };
  }

  enterVehicle(): void {
    if (!this.vehicle) return;
    this.driving = true;
    this.used.add('dozer');
    this.player.setSolid(false);
  }

  leaveVehicle(): void {
    if (!this.vehicle || !this.driving) return;
    this.driving = false;
    this.vehicle.speed = 0;
    const b = this.vehicle.body;
    const side = qRot(b.q, v3(2.4, 0, 0));
    this.player.setSolid(true);
    this.player.teleport(v3(b.p.x + side.x, Math.max(0, b.p.y), b.p.z + side.z));
    this.player.yaw = this.vehicle.yaw;
  }

  private drive(inp: MoveInput): void {
    const v = this.vehicle!;
    const st = dozerStats(this.tools.dozer);
    const b = v.body;
    this.spend(st.costPerSec * DT);
    const f = qRot(b.q, v3(0, 0, -1));
    const cur = b.rb.linvel();
    const along = cur.x * f.x + cur.z * f.z;
    const want = -inp.z * st.speed * (inp.z > 0 ? 0.6 : 1);
    const a = 9 * DT;
    const sp = clamp(want, along - a * 1.6, along + a);
    const side = cross(f, v3(0, 1, 0));
    const slip = (cur.x * side.x + cur.z * side.z) * 0.6;
    b.rb.setLinvel(v3(f.x * sp + side.x * slip, Math.min(cur.y, 1.2), f.z * sp + side.z * slip), true);
    b.rb.setAngvel(v3(0, -inp.x * 1.25, 0), true);
    v.speed = sp;
    v.yaw = Math.atan2(-f.x, -f.z);
    this.player.prev = { ...this.player.pos };
    this.player.pos = v3(b.p.x, b.p.y, b.p.z);
  }

  private idleVehicle(): void {
    const b = this.vehicle!.body.rb;
    const c = b.linvel();
    b.setLinvel(v3(c.x * 0.8, c.y, c.z * 0.8), true);
    b.setAngvel(v3(), true);
  }

  // 喷漆标记
  spray(o: V3, d: V3, maxDist: number): Mark | null {
    const h = this.sim.pick(o, d, maxDist);
    let m: Mark | null = null;
    if (h) m = { piece: h.piece, p: h.point, n: h.normal };
    else if (d.y < -0.02) {
      const t = -o.y / d.y;
      if (t < maxDist) m = { piece: null, p: add(o, mul(d, t)), n: v3(0, 1, 0) };
    }
    if (!m) return null;
    const last = this.marks[this.marks.length - 1];
    if (last && dist(last.p, m.p) < 0.18) return null;
    if (m.piece) {
      // 记成构件局部坐标，跟着构件一起掉
      const inv = this.sim.pieceRot(m.piece);
      const q = { x: -inv.x, y: -inv.y, z: -inv.z, w: inv.w };
      m = { piece: m.piece, p: qRot(q, sub(m.p, this.sim.piecePos(m.piece))), n: qRot(q, m.n) };
    }
    this.marks.push(m);
    if (this.marks.length > 400) this.marks.shift();
    return m;
  }

  // ───────────── 物品 ─────────────

  /** 视线内能拿到的物品 */
  itemAt(o: V3, d: V3, reach: number): ItemState | null {
    const h = this.sim.pick(o, d, reach, true);
    if (h?.piece.body.item) return this.items.find((i) => !i.taken && i.body === h.piece.body) ?? null;
    // 第一人称下放宽到身边的物品
    if (reach < 5) {
      let best: ItemState | null = null, bd = 1.7;
      for (const i of this.items) {
        if (i.taken) continue;
        const l = dist(i.body.p, v3(this.player.pos.x, this.player.pos.y + 0.5, this.player.pos.z));
        if (l < bd) { bd = l; best = i; }
      }
      return best;
    }
    return null;
  }

  take(i: ItemState): void {
    if (i.taken) return;
    i.taken = true;
    this.sim.takeItem(i.body);
    this.say(`拿到了：${i.def.name}`, 'good');
    if (i.def.clue) this.raiseAlarm('防盗铃响了！');
  }

  // ───────────── 收工 ─────────────

  /** 落在划线区内的废墟质量比例 */
  zoneFraction(): number {
    const z = this.level.zone;
    if (!z) return 1;
    let inside = 0, all = 0;
    for (const m of this.sim.members) {
      if (m.def.group !== 'main' || m.state !== 'loose') continue;
      const p = this.sim.piecePos(m.piece);
      all += m.mass;
      if (Math.abs(p.x - z.cx) <= z.hx && Math.abs(p.z - z.cz) <= z.hz) inside += m.mass;
    }
    for (const pc of this.sim.pieces) {
      if (pc.dead >= 0 || pc.member || pc.group !== 'main') continue;
      const p = this.sim.piecePos(pc);
      all += pc.mass;
      if (Math.abs(p.x - z.cx) <= z.hx && Math.abs(p.z - z.cz) <= z.hz) inside += pc.mass;
    }
    return all > 0 ? inside / all : 0;
  }

  result(): RunResult {
    const m = this.sim.metrics;
    return {
      runId: this.runId, levelId: this.level.id,
      demolished: m.demolished, neighborDamage: m.neighborDamage, steelKg: m.steel,
      consumables: this.consumables, alarmTime: this.alarmTime,
      items: this.items.filter((i) => i.taken).map((i) => i.def.id),
      inZone: this.zoneFraction(), evacuated: this.nearTruck,
    };
  }

  mainGoalsMet(): boolean {
    const r = this.sim.metrics;
    return this.level.goals.every((g) => {
      if (g.type === 'demolish') return r.demolished >= g.min;
      if (g.type === 'neighbor') return r.neighborDamage <= g.max;
      if (g.type === 'zone') return this.zoneFraction() >= g.min;
      if (g.type === 'budget') return this.consumables <= g.max;
      return true;
    });
  }

  finish(): RunResult {
    const r = this.result();
    this.phase = 'done';
    return r;
  }

  dispose(): void { this.player.dispose(); this.sim.free(); }
}

export const lenXZ = (a: V3): number => len(v3(a.x, 0, a.z));
