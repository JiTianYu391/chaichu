import { beforeAll, describe, expect, it } from 'vitest';
import { Rng, add, norm, sub, v3 } from '../src/core/math';
import type { Member } from '../src/sim/simulation';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

/** 像人一样带偏差地瞄准：随机方位、随机高度、落点左右偏一点 */
function sloppy(b: Bot, m: Member, r: Rng): ReturnType<Bot['aim']> {
  const c = b.s.sim.piecePos(m.piece);
  c.y = r.range(0.7, 2.2);
  const a0 = r.range(0, 6.28);
  for (let k = 0; k < 24; k++) {
    const a = a0 + k * 0.26;
    const o = add(c, v3(Math.cos(a) * 14, r.range(2, 9), Math.sin(a) * 14));
    const d = norm(sub(add(c, v3(r.range(-0.1, 0.1), 0, r.range(-0.1, 0.1))), o));
    if (b.s.sim.pick(o, d)?.piece === m.piece) return [o, d];
  }
  return b.aim(m);
}

describe('定向倾倒：同样的打法不靠运气', () => {
  for (const seed of [1, 2, 3, 4]) {
    it(`水塔切断东侧支腿后倒向东侧（扰动 ${seed}）`, () => {
      const r = new Rng(seed * 7919);
      const b = new Bot('watertower', tools({ breaker: 2 }));
      const legs = b.live(b.s.level.build().key).map((m) => ({ m, k: r.next() })).sort((p, q) => p.k - q.k);
      for (const { m } of legs) for (let i = 0; i < 30 && m.state === 'attached'; i++) {
        const q = sloppy(b, m, r)!;
        for (let k = 0; k < 90 && m.state === 'attached'; k++) { b.s.breaker(q[0], q[1]); b.wait(1 / 60); }
        b.s.stopBreaker();
        b.wait(0.3);
      }
      b.settle(16);
      expect(b.s.sim.metrics.demolished).toBeGreaterThan(0.6);
      expect(b.s.zoneFraction()).toBeGreaterThan(0.85);
      expect(b.s.sim.metrics.neighborDamage).toBeLessThan(0.1);
    });
    it(`烟囱东侧爆破缺口后倒向东侧（扰动 ${seed}）`, () => {
      const r = new Rng(seed * 104729);
      const b = new Bot('chimney', tools({ blast: 2 }));
      for (const m of b.live(b.s.level.build().key)) { const q = sloppy(b, m, r)!; expect(b.s.placeCharge(q[0], q[1], 2, r.next() * 0.1)).toBeTruthy(); }
      b.s.detonate();
      b.settle(20);
      expect(b.s.sim.metrics.demolished).toBeGreaterThan(0.85);
      expect(b.s.zoneFraction()).toBeGreaterThan(0.65);
    });
  }
});
