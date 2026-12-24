import { beforeAll, describe, expect, it } from 'vitest';
import { qConj, qRot, sub } from '../src/core/math';
import { ALL_ITEMS, CHAPTERS, CLUES, LEVELS, PAGES } from '../src/levels';
import { layoutOf, siteProps } from '../src/levels/site';
import { MAILS } from '../src/levels/story';
import { truckPath } from '../src/game/guide';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

describe('战役数据', () => {
  it('五章二十四份合同，编号不重复，每份都有一条线索', () => {
    expect(CHAPTERS.length).toBe(5);
    expect(LEVELS.length).toBe(24);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(24);
    expect(new Set(ALL_ITEMS.map((i) => i.id)).size).toBe(ALL_ITEMS.length);
    expect(new Set(MAILS.map((m) => m.id)).size).toBe(MAILS.length);
    for (const l of LEVELS) {
      expect(l.items.filter((i) => i.clue).length, l.id).toBe(1);
      expect(l.goals.length, l.id).toBeGreaterThan(0);
      expect(l.extras.length, `${l.id} 两个额外目标对应二、三星`).toBe(2);
      for (const g of [...l.goals, ...l.extras]) if (g.type === 'clue') expect(l.items.some((i) => i.id === g.item)).toBe(true);
      if (l.goals.some((g) => g.type === 'zone')) expect(l.zone, l.id).toBeDefined();
      if ([...l.goals, ...l.extras].some((g) => g.type === 'time' || g.type === 'evac')) expect(l.alarm, l.id).toBeGreaterThan(0);
    }
    expect(CLUES.length).toBe(6);
    expect(PAGES.length).toBe(18);
    for (const p of PAGES) expect(ALL_ITEMS.find((i) => i.id === p)!.text!.length).toBeGreaterThan(10);
  });
  it('报酬随章节上涨', () => {
    const avg = CHAPTERS.map((c) => c.levels.reduce((a, l) => a + l.fee, 0) / c.levels.length);
    for (let i = 1; i < avg.length; i++) expect(avg[i]).toBeGreaterThan(avg[i - 1]);
  });
});

describe('场地', () => {
  for (const L of LEVELS) it(`${L.name}：出生点、皮卡、物品都放得下，走得到`, () => {
    const b = new Bot(L.id, tools()), s = b.s, lay = layoutOf(L);
    const inside = (p: { x: number; y: number; z: number }, pad: number): string | null => {
      for (const m of s.sim.members) { const l = qRot(qConj(m.def.q), sub(p, m.def.pos)); if (Math.abs(l.x) < m.def.half.x + pad && Math.abs(l.y) < m.def.half.y + pad && Math.abs(l.z) < m.def.half.z + pad) return `${m.def.group}/${m.def.kind}`; }
      return null;
    };
    for (const y of [0.4, 1.2]) for (const [n, p, pad] of [['出生点', L.spawn.pos, 0.5], ['皮卡', L.truck.pos, 1.4]] as const) expect(inside({ ...p, y }, pad), n).toBeNull();
    expect(L.truck.pos.z).toBeLessThan(lay.road - 3);
    expect(Math.hypot(L.spawn.pos.x - L.truck.pos.x, L.spawn.pos.z - L.truck.pos.z)).toBeGreaterThan(5);
    for (const it0 of L.items) expect(inside(it0.pos, 0.18), it0.name).toBeNull();
    for (const o of siteProps(L)) expect(inside({ x: o.x, y: 0.6, z: o.z }, 0.3), `场边 ${o.kind}`).toBeNull();
    b.wait(1.5);
    for (const i of s.items) expect(Math.hypot(i.body.p.x - i.def.pos.x, i.body.p.y - i.def.pos.y, i.body.p.z - i.def.pos.z), i.def.name).toBeLessThan(0.5);
    // 地面物品：从出生点沿路线走过去，不穿墙
    const open = (to: { x: number; y: number; z: number }): boolean => {
      const path = [L.spawn.pos, ...truckPath(s.sim, L.spawn.pos, to)];
      for (let i = 1; i < path.length; i++) for (let t = 0; t <= 1; t += 0.05) if (inside({ x: path[i - 1].x + (path[i].x - path[i - 1].x) * t, y: 1, z: path[i - 1].z + (path[i].z - path[i - 1].z) * t }, 0.1)) return false;
      return true;
    };
    const walk = L.items.filter((i) => i.pos.y < 1 && open(i.pos)), reach = walk.length;
    if (process.env.SHOW) console.log(L.id, '够得着', walk.map((i) => i.name).join('、'), '｜要动手', L.items.filter((i) => !walk.includes(i)).map((i) => `${i.name}(${i.hint})`).join('、'));
    // 老砖房的门洞比寻路网格窄，由浏览器验收实际走进去拿
    if (L.id !== 'house') expect(reach, '至少一件不用动手就走得到').toBeGreaterThan(0);
    expect(open(L.truck.pos)).toBe(true);
    s.dispose();
  });
});
