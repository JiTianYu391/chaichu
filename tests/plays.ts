import type { ToolId } from '../src/economy/tools';
import type { Member } from '../src/sim/simulation';
import type { Bot } from './bots';

const near = (m: Member, x = 0, z = 0): number => Math.hypot(m.def.pos.x - x, m.def.pos.z - z);
/** 中间先断、四周后断 */
const implode = (b: Bot, ms: Member[], power: number, gap: number, y = 1.2): void => {
  const R = Math.max(...ms.map((m) => near(m)));
  for (const m of [...ms].sort((p, q) => near(p) - near(q))) b.charge(m, power, near(m) < R * 0.5 ? 0 : gap, y);
  b.s.detonate();
};
/** 用破碎锤一根根凿，直到达标 */
const drillUntil = (b: Bot, list: () => Member[], goal: number, y = 1.2, max = 40): void => {
  for (let i = 0; i < max && b.s.sim.metrics.demolished < goal; i++) { const m = list()[0]; if (!m) break; if (!b.drill(m, y)) { b.hammerDown(m, y, 12); } b.settle(5); }
};
/** 每关一种打法，只调用与真人相同的操作 */
export const PLAY: Record<string, (b: Bot) => void> = {
  house: (b) => { for (let k = 0; k < 40 && b.s.sim.metrics.demolished < 0.75; k++) { const w = b.base('wall')[0] ?? b.base('infill')[0]; if (!w) break; b.hammerDown(w); b.settle(6); } },
  garage: (b) => { for (const m of b.live(b.s.level.build().key)) { b.drill(m); b.settle(12); } for (const m of b.base('column')) { if (b.s.sim.metrics.demolished > 0.82) break; b.drill(m); b.settle(8); } },
  office: (b) => { const cs = [...b.base('column').filter((c) => c.def.pos.x < -7), ...b.base('column').filter((c) => c.def.pos.z > 4)]; for (const m of cs) { if (b.s.sim.metrics.demolished > 0.82) break; if (m.state === 'attached') b.ballAt(m, m.def.pos.x < -7 ? { x: -1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }); } b.settle(); },
  watertower: (b) => { for (const m of b.live(b.s.level.build().key)) b.drill(m, 1.5); b.settle(); },
  chimney: (b) => { for (const m of b.live(b.s.level.build().key)) b.charge(m, 2, 0, 1); b.s.detonate(); b.settle(); },
  highrise: (b) => { for (const m of b.base('column')) b.charge(m, 3, Math.abs(m.def.pos.x) < 3 ? 0 : 0.35); for (const m of b.base('wall')) b.charge(m, 3, 0); b.s.detonate(); b.settle(30); },

  unfinished: (b) => { implode(b, b.base('column'), 3, 0.4); b.settle(30); drillUntil(b, () => b.base('column'), 0.86); },
  crane: (b) => { for (const m of b.live(b.s.level.build().key)) b.charge(m, 3, 0, 1.6); b.s.detonate(); b.settle(30); },
  twins: (b) => { for (const m of b.base('column')) b.charge(m, 3, Math.abs(m.def.pos.x) < 12 ? 0 : 0.4); b.s.detonate(); b.settle(30); },
  supertall: (b) => { implode(b, [...b.base('column'), ...b.base('wall')], 3, 0.5); b.settle(40); },
  tanks: (b) => { for (const m of b.live(b.s.level.build().key)) b.drill(m, 1.2, 6); b.settle(); drillUntil(b, () => b.base('tank'), 0.87, 1.2, 50); drillUntil(b, () => b.base('column'), 0.87); },
  gantry: (b) => { for (const m of b.live(b.s.level.build().key)) b.drill(m, 4); b.settle(30); drillUntil(b, () => b.base('leg'), 0.87, 0.8); },
  furnace: (b) => { for (const m of b.base('column')) b.charge(m, 4, near(m) < 8 ? 0.3 : 0); for (const m of b.base('tank').filter((m) => m.def.pos.x < -23)) b.charge(m, 4, 0.6, 1.2); b.s.detonate(); b.settle(30); drillUntil(b, () => [...b.base('column'), ...b.base('tank')], 0.87); },
  cooling: (b) => { for (const m of b.live(b.s.level.build().key)) b.drill(m, 1.6, 8); b.settle(35); drillUntil(b, () => b.base('leg'), 0.87, 1.6); },
  turbine: (b) => { for (const m of b.live(b.s.level.build().key)) b.charge(m, 2, 0, 1.2); b.s.detonate(); b.settle(35); },
  viaduct: (b) => { for (const m of b.base('column')) b.charge(m, 4, 0, 1.6); b.s.detonate(); b.settle(25); drillUntil(b, () => b.base('column'), 0.82, 1.6); },
  dome: (b) => { implode(b, b.base('column'), 3, 0); b.settle(30); },
  tvtower: (b) => { for (const m of b.live(b.s.level.build().key)) b.charge(m, 4, 0, 1.4); b.s.detonate(); b.settle(40); },
  cablebridge: (b) => { for (const m of b.base('column')) b.charge(m, 4, near(m) < 16 ? 0 : 0.5, 1.6); b.s.detonate(); b.settle(30); drillUntil(b, () => b.base('column'), 0.77, 1.6); },
  dam: (b) => { for (const m of b.base('wall')) b.charge(m, 4, near(m) / 40, 1.8); b.s.detonate(); b.settle(30); drillUntil(b, () => b.base('wall'), 0.77, 1.8); },
  silo: (b) => { for (const m of b.base('ring').filter((m) => m.def.pos.z < 1)) b.charge(m, 3, 0, 1.4); b.s.detonate(); b.settle(30); drillUntil(b, () => [...b.base('ring'), ...b.base('wall')].sort((p, q) => p.def.pos.z - q.def.pos.z), 0.82, 1.4); },
  burnt: (b) => { for (const m of b.base('column')) b.charge(m, 3, 0, 1.4); b.s.detonate(); b.settle(25); drillUntil(b, () => [...b.base('column'), ...b.base('infill')], 0.87); },
  quake: (b) => { for (const m of b.base('column')) b.charge(m, 3, Math.abs(m.def.pos.x) < 5 ? 0 : 0.4); b.s.detonate(); b.settle(30); },
  reactor: (b) => { for (const m of [...b.base('wall'), ...b.base('column')].filter((m) => near(m, 0, -12) > 11)) b.charge(m, 4, m.def.pos.x > 22 ? 0 : 1, 1.5); b.s.detonate(); b.settle(40); drillUntil(b, () => [...b.base('column'), ...b.base('wall')], 0.72); },
};
/** 每关开工前要买到的装备（只能用前面赚到的钱） */
export const SHOP: Record<string, [ToolId, number][]> = {
  garage: [['breaker', 1]], office: [['ball', 2]], chimney: [['blast', 2]], highrise: [['blast', 3]],
  unfinished: [['blast', 4], ['breaker', 3]], tanks: [['breaker', 4], ['ball', 3]], furnace: [['blast', 5]], cooling: [['breaker', 5]], silo: [['blast', 6]],
};
