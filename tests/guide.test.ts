import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { LEVELS } from '../src/levels';
import { siteProps } from '../src/levels/site';
import { truckPath } from '../src/game/guide';
import { Session } from '../src/game/session';
import { v3 } from '../src/core/math';

beforeAll(() => RAPIER.init());
const tools = { hammer: 1, breaker: 1, ball: 1, blast: 1, dozer: 1 };

describe('回皮卡的路线', () => {
  it('隔着楼也能绕过去，路线不穿墙', () => {
    for (const L of LEVELS) {
      const s = new Session(RAPIER, L, tools, 'g', { sandbox: true });
      // 核电站从坑底出发：北墙的缺口是唯一的出路，还要绕开瓦砾堆；水坝上游被坝肩封死，从下游出发
      const from = L.id === 'reactor' ? v3(-2, 0, -22) : L.id === 'dam' ? v3(-3, 0, 15) : v3(-3, 0, -13);
      const p = truckPath(s.sim, from, L.truck.pos, L.mounds);
      expect(p[0].x).toBeCloseTo(from.x); expect(p[p.length - 1].x).toBeCloseTo(L.truck.pos.x);
      // 沿途每 0.5 米取一点，胸口高度不能落在构件里（离皮卡 2 米内除外）
      let inside = 0;
      for (let i = 0; i + 1 < p.length; i++) {
        const l = Math.hypot(p[i + 1].x - p[i].x, p[i + 1].z - p[i].z);
        for (let d = 0; d < l; d += 0.5) {
          const x = p[i].x + ((p[i + 1].x - p[i].x) * d) / l, z = p[i].z + ((p[i + 1].z - p[i].z) * d) / l;
          if (s.sim.members.some((m) => Math.abs(m.def.pos.x - x) < m.def.half.x && Math.abs(m.def.pos.z - z) < m.def.half.z && Math.abs(m.def.pos.y - 1) < m.def.half.y)) inside++;
          if (L.mounds?.some((m) => Math.hypot((x - m.x) / m.rx, (z - m.z) / m.rz) < 0.93)) inside++;
        }
      }
      expect(inside, L.id).toBe(0);
      s.dispose();
    }
  });
  it('四面被堵死也会给出一条路', () => {
    const L = LEVELS[0], s = new Session(RAPIER, L, tools, 'g', { sandbox: true });
    const p = truckPath(s.sim, v3(2.6, 0, -1), L.truck.pos);
    expect(p.length).toBeGreaterThan(1);
    s.dispose();
  });
});

describe('被废墟围住', () => {
  const L = LEVELS[0], go = (homing: boolean, dir: (t: number) => number): Session => {
    const s = new Session(RAPIER, L, tools, 'g', { sandbox: true });
    s.homing = homing;
    s.player.teleport(v3(-6, 0, 9));
    for (let t = 0; t < 420; t++) s.step({ x: dir(t), z: 0, run: false, jump: false, up: 0 } as never);
    return s;
  };
  const wiggle = (t: number): number => (Math.floor(t / 15) % 2 ? 1 : -1);
  it('往回走时左右都挪不出去，五秒后拉回车旁；平时原地走动不会被拉走', () => {
    const a = go(true, wiggle), b = go(false, wiggle);
    expect(a.nearTruck).toBe(true); expect(b.nearTruck).toBe(false);
    a.dispose(); b.dispose();
  });
  it('走得动就不插手', () => {
    const s = go(true, (t) => (t < 60 ? 1 : 0));
    expect(s.notices.some((n) => n.text.includes('围住'))).toBe(false);
    s.dispose();
  });
});

describe('场边道具', () => {
  it('不压住建筑、皮卡、出生点和倒塌区', () => {
    for (const L of LEVELS) {
      const ms = L.build().bp.members;
      for (const o of siteProps(L)) {
        const r = Math.max(o.hx, o.hz);
        expect(Math.hypot(o.x - L.truck.pos.x, o.z - L.truck.pos.z), `${L.id} ${o.kind}`).toBeGreaterThan(4);
        expect(Math.hypot(o.x - L.spawn.pos.x, o.z - L.spawn.pos.z)).toBeGreaterThan(3);
        const hit = ms.find((m) => Math.abs(m.pos.x - o.x) < m.half.x + r * 0.7 && Math.abs(m.pos.z - o.z) < m.half.z + r * 0.7 && m.pos.y - m.half.y < 2);
        expect(hit, `${L.id} ${o.kind} @${o.x.toFixed(1)},${o.z.toFixed(1)}`).toBeUndefined();
      }
    }
  });
});
