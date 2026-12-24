import RAPIER from '@dimforge/rapier3d-compat';
import { type V3, add, mul, norm, sub, v3 } from '../src/core/math';
import type { ToolId } from '../src/economy/tools';
import { Session } from '../src/game/session';
import { levelById } from '../src/levels';
import type { Member } from '../src/sim/simulation';

const IDLE = { x: 0, z: 0, run: false, jump: false };
export const tools = (o: Partial<Record<ToolId, number>> = {}): Record<ToolId, number> => ({ hammer: 1, breaker: 0, ball: 0, blast: 0, dozer: 0, ...o });

/** 只通过 Session 的公开操作行动的机器人，规则与真人一致 */
export class Bot {
  readonly s: Session;
  constructor(level: string, t: Record<ToolId, number>, runId = level) {
    this.s = new Session(RAPIER, levelById(level)!, t, runId, { maxAwake: Number(process.env.MAXA) || 200 });
    this.wait(0.5);
  }
  wait(secs: number): void { for (let i = 0; i < secs * 60; i++) this.s.step(IDLE); }
  settle(max = 25): void { this.wait(1); for (let i = 0; i < max * 60 && !(this.s.sim.quiet && this.s.sim.metrics.awake < 4); i++) this.s.step(IDLE); }

  /** 找一条能打到该构件的视线（可指定高度） */
  aim(m: Member, y?: number): [V3, V3] | null {
    const c = this.s.sim.piecePos(m.piece);
    if (y !== undefined) c.y = y;
    for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 12;
      for (const [r, h] of [[1.2, 0.1], [2.5, 0.4], [14, 5], [14, 2]]) {
        const o = add(c, v3(Math.cos(a) * r, h, Math.sin(a) * r));
        const d = norm(sub(c, o));
        const hit = this.s.sim.pick(o, d);
        if (hit?.piece === m.piece) return [o, d];
      }
    }
    return null;
  }
  live(ids: number[]): Member[] { return ids.map((i) => this.s.sim.members[i]).filter((m) => m.state === 'attached'); }
  base(kind: string): Member[] { return this.s.sim.members.filter((m) => m.def.group === 'main' && m.state === 'attached' && m.def.kind === kind && m.def.pos.y - m.def.half.y < 0.2); }

  hammerDown(m: Member, y = 1.2, maxHits = 60): boolean {
    for (let i = 0; i < maxHits && (m.state === 'attached' || m.state === 'loose'); i++) {
      const a = this.aim(m, Math.min(y, m.def.pos.y + m.def.half.y * 0.8)) ?? this.aim(m);
      if (!a) return false;
      this.s.hammer(a[0], a[1], true);
      this.wait(0.45);
    }
    return m.state !== 'attached';
  }
  drill(m: Member, y = 1.2, maxSecs = 25): boolean {
    for (let i = 0; i < maxSecs * 60 && (m.state === 'attached' || m.state === 'loose'); i++) {
      const a = this.aim(m, y);
      if (!a) break;
      this.s.breaker(a[0], a[1]);
      this.s.step(IDLE);
    }
    this.s.stopBreaker();
    return m.state !== 'attached';
  }
  /** 定向放倒：先开两侧、后凿正面，再把仍支在重心前方的残墩修掉 */
  notch(cut: (m: Member) => boolean): void {
    const L = this.s.level;
    const key = this.live(L.build().key).sort((p, q) => Math.abs(q.def.pos.z) - Math.abs(p.def.pos.z));
    for (const m of key) cut(m);
    for (let k = 0; k < 8 && this.s.sim.metrics.demolished < 0.3; k++) {
      this.wait(2.5);
      const big = this.s.sim.bodies.reduce((a, b) => (b.dynamic && b.pieces.length > a ? b.pieces.length : a), 0);
      const moving = this.s.sim.bodies.some((b) => b.dynamic && b.pieces.length === big && big > 20 && Math.hypot(b.lv.x, b.lv.y, b.lv.z) > 0.25);
      if (moving) { this.settle(); continue; }
      const prop = this.s.sim.members
        .filter((m) => m.def.group === 'main' && (m.state === 'attached' || m.state === 'loose') && m.def.pos.y < 1.9 && m.def.half.y > 0.5 && this.s.sim.piecePos(m.piece).x > -0.5)
        .sort((a, b) => b.def.pos.x - a.def.pos.x)[0];
      if (!prop) break;
      cut(prop);
    }
    this.settle();
  }
  charge(m: Member, power: number, delay: number, y = 1.2): boolean {
    const a = this.aim(m, y);
    if (!a) return false;
    const c = this.s.placeCharge(a[0], a[1], power, delay);
    return !!c && c !== 'full';
  }
  ballAt(m: Member, from: V3, angle = 1.25): void {
    const c = this.s.sim.piecePos(m.piece);
    const o = add(c, mul(norm(from), 20));
    o.y = c.y;
    if (!this.s.aimBall(o, norm(sub(c, o)))) return;
    this.s.sim.setBallAngle(angle);
    this.wait(0.6);
    this.s.swingBall();
    this.wait(5);
  }
}
