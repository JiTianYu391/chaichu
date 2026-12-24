import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { settle } from '../src/economy/settle';
import { LEVELS, levelById } from '../src/levels';
import { endlessLevel, gradeOf, isEndless, offers } from '../src/levels/endless';
import { layoutOf, siteProps } from '../src/levels/site';
import { applySettlement, buyTool, endlessOpen, holdDeposit, releaseDeposit, reroll, rerollPrice } from '../src/save/apply';
import { type SaveData, newSave, parseSave } from '../src/save/schema';
import { Simulation } from '../src/sim/simulation';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';
import { playRandom } from './plays';

beforeAll(initPhysics);

const board = (i: number): string[] => offers(Math.floor(i * 1.7), i * 31 + 7);
const finished = (): SaveData => ({ ...newSave(1), money: 500_000, levels: Object.fromEntries(LEVELS.map((l) => [l.id, { plays: 1, stars: 1, bestNet: 0, bestPercent: 0.9, bestTime: 0 }])) });

describe('随机合同', () => {
  it('同一编号永远是同一份合同', () => {
    for (const id of board(6)) {
      const a = endlessLevel(id)!, x = a.build().bp, y = a.build().bp;
      expect(isEndless(id)).toBe(true);
      expect(x.members.length).toBe(y.members.length);
      expect(x.members.map((m) => m.pos)).toEqual(y.members.map((m) => m.pos));
      expect(levelById(id)).toBe(a);
    }
    for (const bad of ['x', 'x1.5.aa', 'x-1.0.aa', 'house', 'x1.0.', 'x99999.0.aa']) expect(endlessLevel(bad)).toBeUndefined();
  });

  it('等级越高报价越高，硬骨头要押金也给得最多', () => {
    const mean = (rank: number, g: number): number => { let s = 0; for (let k = 0; k < 40; k++) s += endlessLevel(offers(rank, k * 97 + 5)[g])!.fee; return s / 40; };
    expect(mean(20, 1)).toBeGreaterThan(mean(2, 1) * 1.4);
    expect(mean(8, 2)).toBeGreaterThan(mean(8, 0) * 1.5);
    for (const id of board(9)) expect((endlessLevel(id)!.deposit ?? 0) > 0).toBe(gradeOf(id) === 2);
  });

  it('60 份合同的场地都合理：不重叠、不出围挡、车和出生点没被占', () => {
    for (let i = 0; i < 20; i++) for (const id of board(i)) {
      const L = endlessLevel(id)!, box = new Map<string, number[]>();
      for (const m of L.build().bp.members) {
        const q = box.get(m.group) ?? [1e9, -1e9, 1e9, -1e9];
        q[0] = Math.min(q[0], m.pos.x - m.half.x); q[1] = Math.max(q[1], m.pos.x + m.half.x); q[2] = Math.min(q[2], m.pos.z - m.half.z); q[3] = Math.max(q[3], m.pos.z + m.half.z);
        box.set(m.group, q);
      }
      const bs = [...box.values()], hit = (p: number[], x: number, z: number, e: number): boolean => x + e > p[0] && x - e < p[1] && z + e > p[2] && z - e < p[3];
      bs.forEach((p, a) => bs.slice(a + 1).forEach((q) => expect(p[0] < q[1] && q[0] < p[1] && p[2] < q[3] && q[2] < p[3], id).toBe(false)));
      for (const p of bs) {
        expect(hit(p, L.spawn.pos.x, L.spawn.pos.z, 2), id).toBe(false);
        expect(hit(p, L.truck.pos.x, L.truck.pos.z, 2.5), id).toBe(false);
        for (const o of siteProps(L)) if (o.hx) expect(hit(p, o.x, o.z, Math.max(o.hx, o.hz)), `${id} ${o.kind}`).toBe(false);
        for (const it of L.items) expect(hit(p, it.pos.x, it.pos.z, 0.2), id).toBe(false);
        expect(Math.max(-p[0], p[1]), id).toBeLessThan(layoutOf(L).HX);
      }
      expect(L.goals.length).toBeGreaterThan(1);
      expect(L.extras).toHaveLength(2);
    }
  });

  it('30 份合同开工前都站得稳', () => {
    for (let i = 0; i < 10; i++) for (const id of board(i * 3 + 1)) {
      const L = endlessLevel(id)!, b = L.build(), S = new Simulation(RAPIER, b.bp, { targets: b.targets, fixed: b.fixed, wear: b.wear, tough: L.tough });
      for (let k = 0; k < 60 * 8; k++) S.step();
      expect(S.members.every((m) => m.state === 'attached'), id).toBe(true);
      expect(S.systems.every((s) => s.load!.converged), id).toBe(true);
      expect(Math.max(...S.joints.map((j) => j.util)), id).toBeLessThan(0.9);
      S.free();
    }
  });

  it('用常规打法能完成大多数合同', () => {
    let ok = 0, n = 0;
    for (const i of [1, 5, 9, 15]) for (const id of board(i).slice(0, 2)) {
      const L = endlessLevel(id)!, b = new Bot(id, tools({ hammer: 7, breaker: 7, ball: 7, blast: L.ban ? 0 : 7, dozer: 7 }));
      playRandom(b);
      n++; if (settle(L, b.s.finish(), false, []).success) ok++;
    }
    expect(ok / n).toBeGreaterThanOrEqual(0.7);
  });
});

describe('随机合同的存档与账目', () => {
  const st = (id: string, success: boolean, runId: string, net = 1000) => ({ runId, levelId: id, success, stars: (success ? 1 : 0) as 0 | 1, lines: [], net, goals: [], repeat: false, percent: 0.9, items: [] });

  it('打完战役才开放；做成一份升资质、换一批，失败只断连胜', () => {
    expect(endlessOpen(newSave())).toBe(false);
    let s = finished();
    expect(endlessOpen(s)).toBe(true);
    const a = offers(s.endless.rank, s.endless.seed);
    s = applySettlement(s, st(a[1], true, 'r1'));
    expect(s.endless).toMatchObject({ rank: 1, done: 1, streak: 1, last: [a[1]] });
    expect(offers(s.endless.rank, s.endless.seed)).not.toEqual(a);
    expect(s.levels[a[1]]).toBeUndefined();
    // 同一作业重复结算、同一合同重复做，都不再升级
    expect(applySettlement(s, st(a[1], true, 'r1'))).toBe(s);
    expect(applySettlement(s, st(a[1], true, 'r2')).endless.rank).toBe(1);
    const hard = offers(1, s.endless.seed)[2];
    expect(applySettlement(s, st(hard, true, 'r3')).endless.rank).toBe(3);
    expect(applySettlement(s, st(hard, false, 'r4')).endless).toMatchObject({ rank: 1, streak: 0, bestStreak: 1 });
  });

  it('保证金：达标退回，没达标扣掉，放弃没收，意外关页面退回', () => {
    const s = finished(), id = offers(5, 3)[2], L = endlessLevel(id)!, D = L.deposit!;
    const h = holdDeposit(s, id, D)!;
    expect(h.money).toBe(s.money - D);
    expect(applySettlement(h, st(id, true, 'a', 1000)).money).toBe(s.money + 1000);
    const lost = settle(L, { runId: 'b', levelId: id, demolished: 0, neighborDamage: 0, steelKg: 0, consumables: 0, alarmTime: 0, items: [], inZone: 0, evacuated: true }, false, []);
    expect(lost.net).toBe(-D);
    expect(applySettlement(h, lost).money).toBe(s.money - D);
    expect(applySettlement(h, lost).endless.held).toBeNull();
    expect(releaseDeposit(h, false).money).toBe(s.money - D);
    expect(releaseDeposit(h, true).money).toBe(s.money);
    expect(holdDeposit({ ...s, money: D - 1 }, id, D)).toBeNull();
  });

  it('换一批要付钱；工具满级后只有随机合同开放了才能精修', () => {
    const s = finished(), n = reroll(s)!;
    expect(n.money).toBe(s.money - rerollPrice(s));
    expect(n.endless.seed).not.toBe(s.endless.seed);
    expect(reroll({ ...s, money: 10 })).toBeNull();
    const full = { ...s, tools: { ...s.tools, hammer: 6 } };
    expect(buyTool(full, 'hammer')!.tools.hammer).toBe(7);
    expect(buyTool({ ...full, levels: {} }, 'hammer')).toBeNull();
  });

  it('旧存档升级后带上随机合同；坏数据会被拒绝', () => {
    const { endless: _, ...old } = finished();
    const up = parseSave({ ...old, version: 3, updatedAt: 1234 });
    expect(up.endless).toMatchObject({ rank: 0, done: 0, held: null });
    expect(up.money).toBe(500_000);
    expect(parseSave(JSON.parse(JSON.stringify(up)))).toEqual(up);
    expect(() => parseSave({ ...finished(), endless: { rank: -3 } })).toThrow();
  });
});
