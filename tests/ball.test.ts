import { beforeAll, describe, expect, it } from 'vitest';
import { norm, sub, v3 } from '../src/core/math';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

describe('铁球选向', () => {
  it('点在柱子窄边上也能打中这根柱子，不会贴着墙摆空', () => {
    // 从西南、西北、正南等方向点办公楼西侧的柱子，落点可能在柱子的任意一个侧面
    for (const [x, z] of [[-24, 14], [-24, -14], [-30, 4], [-14, 22], [-28, -3]]) {
      const b = new Bot('office', tools({ ball: 2 })), S = b.s.sim;
      const m = b.base('column').filter((c) => c.def.pos.x < -7).sort((p, q) => Math.hypot(p.def.pos.x - x, p.def.pos.z - z) - Math.hypot(q.def.pos.x - x, q.def.pos.z - z))[0];
      const eye = v3(x, 9, z), h = m.def.half;
      let hit = null;
      for (const s of [0, 0.8, -0.8]) for (const t of [0, 0.8, -0.8]) {
        hit ??= [v3(m.def.pos.x + h.x * s, 1.7, m.def.pos.z + h.z * t)].map((p) => (S.pick(eye, norm(sub(p, eye)))?.piece === m.piece ? p : null))[0];
      }
      expect(hit, `${x},${z}`).not.toBeNull();
      b.s.aimBall(eye, norm(sub(hit!, eye)));
      S.setBallAngle(1.25);
      b.wait(0.6); b.s.swingBall(); b.wait(5);
      expect(m.integrity, `${x},${z}`).toBeLessThan(0.95);
    }
  });
});
