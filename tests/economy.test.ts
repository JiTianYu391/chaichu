import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/levels';
import { type RunResult, STEEL_PRICE, settle } from '../src/economy/settle';
import { MAX_LEVEL, TOOLS, TOOL_IDS, nextPrice } from '../src/economy/tools';
import { applySettlement, buyTool } from '../src/save/apply';
import { endlessLevel, offers } from '../src/levels/endless';
import { newSave, parseSave } from '../src/save/schema';

const L = (id: string) => LEVELS.find((l) => l.id === id)!;
const res = (o: Partial<RunResult> & { levelId: string }): RunResult => ({
  runId: 'r1', demolished: 1, neighborDamage: 0, steelKg: 0, consumables: 0, alarmTime: 0, items: [], inZone: 1, evacuated: false, ...o,
});
const amount = (s: ReturnType<typeof settle>, label: string): number => s.lines.find((l) => l.label.startsWith(label))?.amount ?? 0;

describe('结算', () => {
  it('净收入恒等于各行之和', () => {
    for (const lv of LEVELS) {
      const s = settle(lv, res({ levelId: lv.id, neighborDamage: 0.03, steelKg: 12345, consumables: 777, alarmTime: 200, items: lv.items.map((i) => i.id) }), false, []);
      expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(s.net);
    }
  });

  it('达标给合同款与 1 星，额外目标各加 1 星', () => {
    const lv = L('house');
    const a = settle(lv, res({ levelId: 'house', demolished: 0.75 }), false, []);
    expect([a.success, a.stars, amount(a, '合同款')]).toEqual([true, 1, lv.fee]);
    const b = settle(lv, res({ levelId: 'house', demolished: 0.75, items: ['house-box'] }), false, []);
    expect(b.stars).toBe(2);
    const c = settle(lv, res({ levelId: 'house', demolished: 0.95, items: ['house-box'] }), false, []);
    expect(c.stars).toBe(3);
    expect(amount(c, '超额拆除')).toBeGreaterThan(0);
  });

  it('未达标：0 星，只按量计酬，额外目标不算', () => {
    const lv = L('house');
    const s = settle(lv, res({ levelId: 'house', demolished: 0.5, items: ['house-box'] }), false, []);
    expect([s.success, s.stars]).toEqual([false, 0]);
    expect(amount(s, '合同款')).toBe(0);
    expect(amount(s, '按量计酬')).toBe(Math.round(lv.fee * 0.2 * 0.5));
    expect(s.goals.filter((g) => !g.main && g.ok)).toHaveLength(0);
  });

  it('钢材按吨计价，邻楼按损坏比例赔偿，耗材全额扣除', () => {
    const lv = L('office');
    const s = settle(lv, res({ levelId: 'office', steelKg: 10000, neighborDamage: 0.05, consumables: 430 }), false, []);
    expect(amount(s, '钢材回收')).toBe(10 * STEEL_PRICE);
    expect(amount(s, '邻楼赔偿')).toBe(-0.05 * lv.neighborCost);
    expect(amount(s, '耗材')).toBe(-430);
  });

  it('超时罚款按秒累计并封顶', () => {
    const lv = L('office');
    expect(amount(settle(lv, res({ levelId: 'office', alarmTime: lv.alarm }), false, []), '超时')).toBe(0);
    expect(amount(settle(lv, res({ levelId: 'office', alarmTime: lv.alarm + 10 }), false, []), '超时')).toBe(-10 * lv.lateFee);
    expect(amount(settle(lv, res({ levelId: 'office', alarmTime: 99999 }), false, []), '超时')).toBe(-lv.fee / 2);
  });

  it('邻楼超标、预算超支、落点不对都会导致合同失败', () => {
    expect(settle(L('office'), res({ levelId: 'office', neighborDamage: 0.2 }), false, []).success).toBe(false);
    expect(settle(L('highrise'), res({ levelId: 'highrise', consumables: 99999 }), false, []).success).toBe(false);
    expect(settle(L('chimney'), res({ levelId: 'chimney', inZone: 0.2 }), false, []).success).toBe(false);
  });

  it('重复合同六折；财物只计价一次；找到过的线索仍算完成目标', () => {
    const lv = L('house');
    const s = settle(lv, res({ levelId: 'house', items: ['house-radio'] }), true, ['house-box', 'house-radio']);
    expect(amount(s, '合同款')).toBe(Math.round(lv.fee * 0.6));
    expect(amount(s, '寻获')).toBe(0);
    expect(s.goals.find((g) => g.text.includes('铁盒'))!.ok).toBe(true);
  });
});

describe('奖励发放与商店', () => {
  it('同一作业编号只发一次', () => {
    const st = settle(L('house'), res({ levelId: 'house' }), false, []);
    const a = applySettlement(newSave(), st);
    const b = applySettlement(a, st);
    expect(b).toBe(a);
    expect(a.money).toBe(st.net);
    expect(applySettlement(JSON.parse(JSON.stringify(a)), st).money).toBe(st.net);
  });

  it('附加目标分几次做到也能凑齐三星；没达标的那次不算', () => {
    const lv = L('dome'), run = (runId: string, o: Partial<RunResult>) => settle(lv, res({ levelId: 'dome', runId, alarmTime: 60, ...o }), false, []);
    let s = applySettlement(newSave(), run('a', { neighborDamage: 0.02, evacuated: false }));
    expect(s.levels.dome).toMatchObject({ stars: 2, got: 1 });
    s = applySettlement(s, run('b', { demolished: 0.1, evacuated: true }));
    expect(s.levels.dome).toMatchObject({ stars: 2, got: 1 });
    s = applySettlement(s, run('c', { neighborDamage: 0.07, evacuated: true }));
    expect(s.levels.dome).toMatchObject({ stars: 3, got: 3 });
    expect(parseSave(JSON.parse(JSON.stringify(s))).levels.dome).toMatchObject({ stars: 3, got: 3 });
  });
  it('没有“几乎零损坏”这种卡人的附加目标：邻楼容许的损坏不低于 3%，也比合同要求严', () => {
    const all = [...LEVELS, ...[2, 9, 20].flatMap((k) => offers(k, k * 17)).map((id) => endlessLevel(id)!)];
    for (const l of all) for (const g of l.extras) if (g.type === 'neighbor') {
      expect(g.max, l.id).toBeGreaterThanOrEqual(0.03);
      const m = l.goals.find((x) => x.type === 'neighbor');
      if (m?.type === 'neighbor') expect(g.max, l.id).toBeLessThan(m.max);
    }
  });
  it('亏损不会让余额变负', () => {
    const st = settle(L('office'), res({ levelId: 'office', demolished: 0.1, neighborDamage: 1, consumables: 3000 }), false, []);
    expect(st.net).toBeLessThan(0);
    expect(applySettlement({ ...newSave(), money: 100 }, st).money).toBe(0);
  });

  it('没钱时仍可用免费大锤反复做第 1 关并稳定赚钱', () => {
    let s = newSave();
    for (let i = 0; i < 5; i++) {
      const before = s.money;
      const st = settle(L('house'), res({ levelId: 'house', runId: `r${i}`, demolished: 0.71 }), !!s.levels.house, s.found);
      s = applySettlement(s, st);
      expect(s.money).toBeGreaterThan(before + 300);
    }
    expect(s.tools.hammer).toBe(1);
    expect(s.money).toBeGreaterThan(TOOLS.breaker.price);
  });

  it('购买扣款、余额不足与满级都正确处理', () => {
    expect(buyTool(newSave(), 'ball')).toBeNull();
    let s = { ...newSave(), money: 1e6 };
    for (const id of TOOL_IDS) {
      while (nextPrice(id, s.tools[id]) !== null) {
        const p = nextPrice(id, s.tools[id])!;
        const n = buyTool(s, id)!;
        expect(n.money).toBe(s.money - p);
        s = n;
      }
      expect(s.tools[id]).toBe(MAX_LEVEL);
      expect(buyTool(s, id)).toBeNull();
    }
  });
});
