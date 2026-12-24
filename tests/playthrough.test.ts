import { beforeAll, describe, expect, it } from 'vitest';
import { settle } from '../src/economy/settle';
import { type ToolId, nextPrice } from '../src/economy/tools';
import { LEVELS } from '../src/levels';
import { applySettlement, buyTool } from '../src/save/apply';
import { type SaveData, newSave } from '../src/save/schema';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

/** 每关一种打法，只调用与真人相同的操作 */
const PLAY: Record<string, (b: Bot) => void> = {
  house: (b) => { for (let k = 0; k < 40 && b.s.sim.metrics.demolished < 0.75; k++) { const w = b.base('wall')[0] ?? b.base('infill')[0]; if (!w) break; b.hammerDown(w); b.settle(6); } },
  garage: (b) => { for (const m of b.live(b.s.level.build().key)) { b.drill(m); b.settle(12); } for (const m of b.base('column')) { if (b.s.sim.metrics.demolished > 0.82) break; b.drill(m); b.settle(8); } },
  office: (b) => { const cs = [...b.base('column').filter((c) => c.def.pos.x < -7), ...b.base('column').filter((c) => c.def.pos.z > 4)]; for (const m of cs) { if (b.s.sim.metrics.demolished > 0.82) break; if (m.state === 'attached') b.ballAt(m, m.def.pos.x < -7 ? { x: -1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }); } b.s.sim.removeBall(); b.settle(); },
  watertower: (b) => { for (const m of b.live(b.s.level.build().key)) b.drill(m, 1.5); b.settle(); },
  chimney: (b) => { for (const m of b.live(b.s.level.build().key)) b.charge(m, 2, 0, 1); b.s.detonate(); b.settle(); },
  highrise: (b) => { for (const m of b.base('column')) b.charge(m, 3, Math.abs(m.def.pos.x) < 3 ? 0 : 0.35); for (const m of b.base('wall')) b.charge(m, 3, 0); b.s.detonate(); b.settle(30); },
};
/** 每关开工前要买到的装备（只能用前面赚到的钱） */
const SHOP: Record<string, [ToolId, number][]> = { garage: [['breaker', 1]], office: [['ball', 2]], watertower: [], chimney: [['blast', 2]], highrise: [['blast', 3]] };

describe('从 ¥0 到通关', () => {
  let save: SaveData = newSave(0);
  for (const L of LEVELS) {
    it(`${L.tag}：买得起装备，过得了关`, () => {
      for (const [id, lv] of SHOP[L.id] ?? []) while (save.tools[id] < lv) {
        const next = buyTool(save, id);
        expect(next, `买不起 ${id}，差 ${(nextPrice(id, save.tools[id]) ?? 0) - save.money}`).not.toBeNull();
        save = next!;
      }
      const b = new Bot(L.id, save.tools, `run-${L.id}`);
      PLAY[L.id](b);
      const r = b.s.finish();
      const st = settle(L, r, false, save.found);
      expect(st.goals.filter((g) => g.main && !g.ok).map((g) => `${g.text}：${g.value}`)).toEqual([]);
      expect(st.stars).toBeGreaterThanOrEqual(1);
      expect(st.net).toBeGreaterThan(0);
      save = applySettlement(save, st, r.alarmTime);
      expect(save.levels[L.id].stars).toBe(st.stars);
      b.s.dispose();
    });
  }
});

describe('推土机', () => {
  it('能开进去撞断柱子，离开后回到地面', () => {
    const b = new Bot('garage', tools({ dozer: 1 }));
    const s = b.s;
    s.callVehicle();
    s.enterVehicle();
    expect(s.driving).toBe(true);
    const m = b.base('column').sort((p, q) => Math.hypot(p.def.pos.x - s.vehicle!.body.p.x, p.def.pos.z - s.vehicle!.body.p.z) - Math.hypot(q.def.pos.x - s.vehicle!.body.p.x, q.def.pos.z - s.vehicle!.body.p.z))[0];
    for (let i = 0; i < 60 * 25 && m.state === 'attached'; i++) {
      const p = s.vehicle!.body.p;
      const w = Math.atan2(p.x - m.def.pos.x, p.z - m.def.pos.z) - s.vehicle!.yaw;
      const d = Math.atan2(Math.sin(w), Math.cos(w));
      const back = i % 240 > 170;
      s.step({ x: back ? 0 : Math.max(-1, Math.min(1, -d * 3)), z: back ? 1 : -1, run: false, jump: false });
    }
    expect(m.state).not.toBe('attached');
    expect(s.consumables).toBeGreaterThan(0);
    s.leaveVehicle();
    b.wait(0.5);
    expect(s.driving).toBe(false);
    expect(s.player.pos.y).toBeLessThan(3);
  });
});

describe('楼上的东西拿得到', () => {
  for (const L of LEVELS) for (const it0 of L.items.filter((i) => i.pos.y > 2)) {
    it(`${L.tag}：爬梯子上去拿“${it0.name}”`, () => {
      const b = new Bot(L.id, tools());
      const s = b.s, p = s.player, it = s.items.find((i) => i.def.id === it0.id)!;
      // 选同一侧、离物品最近的梯子，站到梯子前面
      const l = [...L.ladders!].sort((q, w) => Math.abs(q.x - it0.pos.x) - Math.abs(w.x - it0.pos.x))[0];
      p.teleport({ x: l.x + l.nx * 1.5, y: 0, z: l.z + l.nz * 1.5 });
      p.yaw = Math.atan2(l.nx, l.nz);
      const go = { x: 0, z: -1, run: false, jump: false };
      for (let i = 0; i < 60 * 40 && p.pos.y < l.top - 0.1; i++) s.step(go);
      expect(p.pos.y).toBeGreaterThan(l.top - 0.15);
      // 松手停在梯子上，不会滑下去；有玻璃就砸开
      const y = p.pos.y;
      b.wait(1);
      expect(Math.abs(p.pos.y - y)).toBeLessThan(0.1);
      const inside = (): boolean => (p.pos.x - l.x) * l.nx + (p.pos.z - l.z) * l.nz < -0.7;
      for (let k = 0; k < 40 && !inside(); k++) {
        // 从下往上扫一遍，敲掉还挡在面前的残片
        for (const pitch of [-1.35, -1.2, -1, -0.8, -0.5, -0.1, 0.3]) {
          p.pitch = pitch;
          const h = s.sim.pick(p.eyePos, p.forward(), 3);
          const kind = h?.piece.member?.def.kind;
          if (kind === 'infill' || kind === undefined) { s.hammer(p.eyePos, p.forward(), false); b.wait(0.45); }
        }
        for (let i = 0; i < 40 && !inside(); i++) s.step(go);
      }
      expect(inside()).toBe(true);
      // 走到物品旁边拿走
      for (let i = 0; i < 60 * 8 && Math.hypot(it.body.p.x - p.pos.x, it.body.p.z - p.pos.z) > 1; i++) { p.yaw = Math.atan2(p.pos.x - it.body.p.x, p.pos.z - it.body.p.z); s.step(go); }
      const got = s.itemAt(p.eyePos, p.forward(), 2.6);
      expect(got?.def.id).toBe(it0.id);
      expect(p.pos.y).toBeGreaterThan(it0.pos.y - 1);
      expect(s.sim.metrics.demolished).toBeLessThan(0.1);
      s.dispose();
    });
  }
});

describe('永远不会卡死', () => {
  it('没钱没装备，只用大锤重做第一单也能赚钱', () => {
    const b = new Bot('house', tools());
    PLAY.house(b);
    const st = settle(b.s.level, b.s.finish(), true, ['house-box', 'house-radio']);
    expect(st.success).toBe(true);
    expect(st.net).toBeGreaterThan(400);
    expect(st.lines.some((l) => l.label === '耗材')).toBe(false);
  });
});
