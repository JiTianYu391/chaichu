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

/** 粮仓：支墩断掉半圈就该倒，不需要一次布满几十个药包，也不需要最高级的装备 */
describe('粮仓：随手打法也能达标', () => {
  const bot3 = (): Bot => new Bot('silo', tools({ hammer: 3, breaker: 3, blast: 3 }));
  const piers = (b: Bot): Member[] => b.base('ring');
  const ok = (b: Bot): boolean => settle(b.s.level, b.s.finish(), false, []).success;
  for (const [name, pick] of [['北半圈', (m: Member) => m.def.pos.z < 0.8], ['每座仓的西半圈', (m: Member) => m.def.pos.x < (Math.round((m.def.pos.x / 1.9 + 8.1) / 5.4) * 5.4 - 8.1) * 1.9 + 0.5]] as const) it(`三级装备一次起爆：${name}`, () => {
    const b = bot3();
    for (const m of piers(b).filter(pick)) b.charge(m, 3, 0, 1.2);
    b.s.detonate(); b.settle(30);
    expect(ok(b)).toBe(true);
  });
  it('只用破碎锤，从西往东凿北边的墩子', () => {
    const b = bot3();
    for (let i = 0; i < 90 && b.s.sim.metrics.demolished < 0.8; i++) {
      const m = piers(b).filter((m) => m.def.pos.z < 0.8).sort((p, q) => p.def.pos.x - q.def.pos.x || p.def.pos.y - q.def.pos.y)[0];
      if (!m) break;
      b.drill(m, m.def.pos.y); if (i % 6 === 5) b.wait(2);
    }
    b.settle(25);
    expect(ok(b)).toBe(true);
  });
});

/** 核电站：低等级装备分几轮乱炸也过得了关，安全壳经得起砸 */
describe('核电站：随手打法也能达标', () => {
  const run = (lv: number, order: (b: Bot, l: Member[]) => Member[]): Bot => {
    const b = new Bot('reactor', tools({ hammer: lv, breaker: lv, blast: lv })), st = b.s.blast;
    for (let w = 0; w < 7 && b.s.sim.metrics.demolished < 0.62; w++) {
      for (const m of order(b, [...b.base('column'), ...b.base('wall')].filter((m) => m.def.group === 'main')).slice(0, st.slots)) b.charge(m, st.maxPower, 0, 1.5);
      b.s.detonate(); b.settle(25);
    }
    return b;
  };
  const near = (_: Bot, l: Member[]): Member[] => l.sort((p, q) => Math.hypot(p.def.pos.x - 8, p.def.pos.z - 46) - Math.hypot(q.def.pos.x - 8, q.def.pos.z - 46));
  for (const lv of [2, 4]) it(`${lv} 级装备，从停车的地方由近到远一轮轮炸`, () => {
    const b = run(lv, near), st = settle(b.s.level, b.s.finish(), false, []);
    expect(b.s.sim.metrics.neighborDamage).toBeLessThan(0.15);
    expect(st.success).toBe(true);
  });
  it('3 级装备，位置随机', () => {
    const r = new Rng(4242), b = run(3, (_, l) => l.map((m) => ({ m, k: r.next() })).sort((p, q) => p.k - q.k).map((x) => x.m));
    expect(settle(b.s.level, b.s.finish(), false, []).success).toBe(true);
  });
});
