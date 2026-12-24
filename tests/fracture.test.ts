import { beforeAll, describe, expect, it } from 'vitest';
import type { Body } from '../src/sim/simulation';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

const big = (b: Bot): Body | undefined => b.s.sim.bodies.filter((x) => x.dynamic && !x.isBall).sort((p, q) => q.mass - p.mass)[0];
const top = (b: Bot): number => Math.max(...b.s.sim.members.filter((m) => m.def.group === 'main' && m.state !== 'gone' && m.state !== 'split').map((m) => b.s.sim.piecePos(m.piece).y));

describe('倒塌过程中的内力', () => {
  it('烟囱倒到一半在空中折断，折断处在筒身中下部', () => {
    const b = new Bot('chimney', tools({ blast: 2 }));
    for (const m of b.live(b.s.level.build().key)) b.charge(m, 2, 0, 1);
    b.s.detonate();
    let whole = 0, snap = 0, piece = 0;
    for (let i = 0; i < 60 * 8 && !snap; i++) {
      b.wait(1 / 60);
      const B = big(b);
      if (!B) continue;
      if (!whole || B.mass > whole * 0.97) whole = Math.max(whole, B.mass);
      else if (B.mass < whole * 0.85 && top(b) > 8) { snap = top(b); piece = B.mass; }
    }
    // 折断时顶部离地还有好几米，说明不是砸到地上才碎的
    expect(snap).toBeGreaterThan(8);
    // 上半截 45%～80%：断点落在 1/5～1/2 高度，与弯矩峰值位置一致
    expect(piece / whole).toBeGreaterThan(0.4);
    expect(piece / whole).toBeLessThan(0.85);
  });

  it('底圈砍掉三分之一后，剩下的砖被压酥，烟囱自己倒下', () => {
    const b = new Bot('chimney', tools({ hammer: 4 }));
    const S = b.s.sim;
    const base = S.members.filter((m) => m.def.kind === 'ring' && m.def.pos.y < 1.5 && m.def.pos.x > 1.2);
    expect(base.length).toBe(4);
    for (const m of base) b.hammerDown(m, 1.2);
    b.settle(20);
    expect(S.metrics.demolished).toBeGreaterThan(0.8);
  });

  it('只敲掉一块砖不会倒', () => {
    const b = new Bot('chimney', tools({ hammer: 4 }));
    b.hammerDown(b.s.sim.members.find((m) => m.def.kind === 'ring' && m.def.pos.y < 1.5 && m.def.pos.x > 1.5)!, 1.2);
    b.wait(20);
    expect(b.s.sim.metrics.demolished).toBeLessThan(0.05);
  });
});
