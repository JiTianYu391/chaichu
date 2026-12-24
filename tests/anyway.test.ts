import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../src/core/math';
import { settle } from '../src/economy/settle';
import type { Member } from '../src/sim/simulation';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

/** 朝东（倒塌方向）一侧的底圈构件 */
const east = (b: Bot): Member[] => b.s.sim.members.filter((m) => m.def.group === 'main' && m.def.pos.y - m.def.half.y < 0.4 && m.def.kind !== 'brace' && Math.cos(Math.atan2(m.def.pos.z, m.def.pos.x)) > -0.18);
const bot = (id: string): Bot => new Bot(id, tools({ hammer: 4, breaker: 5, blast: 5 }));

/**
 * 高耸关卡不能只有“标准答案”过得去：
 * 只要缺口开在正确的一侧，次序乱、药量不匀、起爆有先后，都应该倒向划线区。
 */
describe('高耸建筑：随手打法也能达标', () => {
  for (const id of ['turbine', 'tvtower', 'chimney', 'crane'] as const) for (const seed of [1, 2]) {
    it(`${id}：乱序硬凿（${seed}）`, () => {
      const r = new Rng(seed * 7919), b = bot(id);
      const list = east(b).map((m) => ({ m, k: r.next() })).sort((p, q) => p.k - q.k);
      for (const { m } of list) { b.drill(m, r.range(1, 1.6)); if (b.s.sim.metrics.demolished > 0.2) break; b.wait(r.range(0, 1.5)); }
      b.settle(35);
      // 缺口开完还站着，就接着凿东边最低的几块
      const at = (m: Member): { x: number; y: number } => b.s.sim.piecePos(m.piece);
      for (let i = 0; i < 14 && b.s.sim.metrics.demolished < 0.86; i++) {
        const m = b.s.sim.members.filter((m) => m.def.group === 'main' && (m.state === 'attached' || m.state === 'loose') && at(m).y < 3.5 && at(m).y > 0.6).sort((p, q) => at(q).x - at(p).x)[0];
        if (!m) break;
        b.drill(m, at(m).y, 10); b.settle(6);
      }
      b.settle(20);
      expect(b.s.zoneFraction()).toBeGreaterThan(0.6);
      expect(settle(b.s.level, b.s.finish(), false, []).success).toBe(true);
    });
  }
  for (const seed of [1, 2, 3]) it(`风机：药量不匀、起爆有先后（${seed}）`, () => {
    const r = new Rng(seed * 104729), b = bot('turbine');
    for (const m of east(b)) b.charge(m, 1 + Math.floor(r.next() * 3), r.range(0, 0.15), r.range(0.8, 1.8));
    b.s.detonate();
    b.settle(35);
    expect(settle(b.s.level, b.s.finish(), false, []).success).toBe(true);
  });
  it('风机：只炸断朝东四块也会倒', () => {
    const b = bot('turbine');
    for (const m of east(b).filter((m) => Math.abs(m.def.pos.z) < 2.9)) b.charge(m, 2, 0, 1.2);
    b.s.detonate();
    b.settle(35);
    expect(b.s.sim.metrics.demolished).toBeGreaterThan(0.8);
    expect(b.s.zoneFraction()).toBeGreaterThan(0.6);
  });
});

describe('拆除判定', () => {
  it('塔吊整根倒下后斜架着，也算拆掉', () => {
    const b = new Bot('crane', tools({ blast: 5 })), S = b.s.sim;
    // 药包贴在东侧两条腿的外侧面：塔身会整根倒下，被自己的起重臂架住
    for (const m of b.live(b.s.level.build().key)) { const c = S.piecePos(m.piece); S.addCharge(m.piece, { x: c.x + 0.14, y: 1.6, z: c.z }, { x: 1, y: 0, z: 0 }, 3, 0); }
    b.s.detonate();
    b.settle(30);
    expect(S.metrics.demolished).toBeGreaterThan(0.85);
    expect(b.s.zoneFraction()).toBeGreaterThan(0.6);
  });
});
