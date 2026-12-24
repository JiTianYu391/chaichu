import type { Goal, LevelDef } from '../levels';

/** 一次作业的客观结果，由模拟给出 */
export interface RunResult {
  runId: string;
  levelId: string;
  /** 0..1 */
  demolished: number;
  neighborDamage: number;
  steelKg: number;
  consumables: number;
  /** 警报后经过的秒数；没触发为 0 */
  alarmTime: number;
  /** 本次拿到的物品 id */
  items: string[];
  /** 落在指定区域内的废墟比例 0..1（无此要求为 1） */
  inZone: number;
  /** 收工时是否已回到皮卡旁 */
  evacuated: boolean;
}

export interface Line { label: string; amount: number; note?: string }
export interface GoalResult { text: string; ok: boolean; main: boolean; value: string; reward?: number }

export interface Settlement {
  runId: string;
  levelId: string;
  success: boolean;
  stars: 0 | 1 | 2 | 3;
  lines: Line[];
  net: number;
  goals: GoalResult[];
  repeat: boolean;
  percent: number;
  items: string[];
}

export const STEEL_PRICE = 48; // 每吨
const REPEAT_RATE = 0.6;
const PARTIAL_RATE = 0.2;

const pct = (x: number): string => `${(x * 100).toFixed(x < 0.1 && x > 0 ? 1 : 0)}%`;

export function checkGoal(g: Goal, r: RunResult, L: LevelDef): { ok: boolean; value: string } {
  switch (g.type) {
    case 'demolish': return { ok: r.demolished >= g.min - 1e-9, value: pct(r.demolished) };
    case 'neighbor': return { ok: r.neighborDamage <= g.max + 1e-9, value: pct(r.neighborDamage) };
    case 'zone': return { ok: r.demolished > 0.05 && r.inZone >= g.min - 1e-9, value: pct(r.inZone) };
    case 'budget': return { ok: r.consumables <= g.max, value: `¥${Math.round(r.consumables)}` };
    case 'steel': return { ok: r.steelKg >= g.min * 1000, value: `${(r.steelKg / 1000).toFixed(1)} t` };
    case 'time': return { ok: L.alarm > 0 && r.alarmTime <= L.alarm, value: `${Math.round(r.alarmTime)} 秒` };
    case 'evac': return { ok: r.evacuated && r.alarmTime <= L.alarm, value: r.evacuated ? `${Math.round(r.alarmTime)} 秒` : '未回皮卡' };
    case 'clue': { const ok = r.items.includes(g.item); return { ok, value: ok ? '已找到' : '未找到' }; }
  }
}

/**
 * 结算（纯函数）。
 * @param played 之前是否已经完成过该合同
 * @param found 之前已经领取过的物品，避免重复计价
 */
export function settle(L: LevelDef, r: RunResult, played: boolean, found: readonly string[]): Settlement {
  const goals: GoalResult[] = [];
  for (const g of L.goals) goals.push({ text: g.text, main: true, ...checkGoal(g, r, L) });
  const success = goals.every((g) => g.ok);
  // 之前找到过的线索视为已完成
  const rr: RunResult = { ...r, items: [...r.items, ...found.filter((i) => L.items.some((x) => x.id === i))] };
  for (const g of L.extras) {
    const c = checkGoal(g, rr, L);
    goals.push({ text: g.text, main: false, reward: g.reward, value: c.value, ok: success && c.ok });
  }
  const stars = (success ? 1 + goals.filter((g) => !g.main && g.ok).length : 0) as Settlement['stars'];

  const lines: Line[] = [];
  const add = (label: string, amount: number, note?: string): void => { const a = Math.round(amount); if (a !== 0) lines.push({ label, amount: a, note }); };
  if (success) add('合同款', L.fee * (played ? REPEAT_RATE : 1), played ? '重复合同按六折' : undefined);
  else add('按量计酬', L.fee * PARTIAL_RATE * r.demolished, '合同未达标，只付已完成工作量');
  const min = L.goals.find((g) => g.type === 'demolish');
  const over = min && min.type === 'demolish' ? Math.max(0, r.demolished - min.min) : 0;
  if (success) add('超额拆除', (over * 100) * (L.fee * 0.008), `超出 ${pct(over)}`);
  const share = L.scrap ?? 1;
  add('钢材回收', (r.steelKg / 1000) * STEEL_PRICE * share, `${(r.steelKg / 1000).toFixed(1)} t × ¥${STEEL_PRICE}${share < 1 ? `，按合同分得 ${Math.round(share * 100)}%` : ''}`);
  for (const g of L.extras) {
    const k = goals.find((x) => !x.main && x.text === g.text)!;
    if (k.ok && g.reward) add(`额外目标：${g.text}`, g.reward * (played ? REPEAT_RATE : 1));
  }
  const fresh = L.items.filter((i) => r.items.includes(i.id) && !found.includes(i.id));
  for (const i of fresh) add(`寻获：${i.name}`, i.value);
  add('邻楼赔偿', -r.neighborDamage * L.neighborCost, r.neighborDamage > 0 ? `损坏 ${pct(r.neighborDamage)}` : undefined);
  const late = L.alarm > 0 ? Math.max(0, r.alarmTime - L.alarm) : 0;
  add('超时罚款', -Math.min(late * L.lateFee, L.fee * 0.5), late > 0 ? `${Math.round(late)} 秒 × ¥${L.lateFee}（封顶合同款一半）` : undefined);
  add('耗材', -r.consumables, '油料、药包、台班');
  if (!success && L.deposit) add('履约保证金', -L.deposit, '没达标，不退');
  const net = lines.reduce((s, l) => s + l.amount, 0);
  return { runId: r.runId, levelId: L.id, success, stars, lines, net, goals, repeat: played, percent: r.demolished, items: fresh.map((i) => i.id) };
}
