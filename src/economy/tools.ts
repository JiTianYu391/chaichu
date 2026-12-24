export type ToolId = 'hammer' | 'breaker' | 'ball' | 'blast' | 'dozer';

export interface ToolDef {
  id: ToolId;
  name: string;
  desc: string;
  /** 解锁价；0 = 开局自带 */
  price: number;
  /** 升到 2、3…级的价格 */
  upgrades: number[];
  /** 每级效果说明 */
  levels: string[];
  /** 耗材说明 */
  cost: string;
}

export const MAX_LEVEL = 6;

export const TOOLS: Record<ToolId, ToolDef> = {
  hammer: {
    id: 'hammer', name: '大锤', price: 0, upgrades: [350, 1100, 2800, 12000, 36000], cost: '免费',
    desc: '永远免费。墙能砸出洞，柱子能砸断，够不着高处。',
    levels: ['力道 1.0×', '力道 1.5×', '力道 2.1×', '力道 2.9×', '力道 4.2×', '力道 5.8×'],
  },
  breaker: {
    id: 'breaker', name: '破碎锤', price: 700, upgrades: [900, 2200, 4200, 26000, 80000], cost: '每秒 ¥6 油料',
    desc: '履带机械臂，按住持续凿击同一个构件，适合悄悄削弱柱子。',
    levels: ['臂展 6 m', '臂展 8.5 m · 1.5×', '臂展 11 m · 2.2×', '臂展 14 m · 3.2×', '臂展 18 m · 4.6×', '臂展 24 m · 6.5×'],
  },
  ball: {
    id: 'ball', name: '铁球', price: 2400, upgrades: [1800, 3600, 6500, 34000, 98000], cost: '每次摆动 ¥90',
    desc: '吊车铁球：选方位、拉高、放开，摆到最快时还能脱钩甩出去。',
    levels: ['1.8 吨', '2.8 吨', '4.2 吨', '6.0 吨', '9.0 吨', '13 吨'],
  },
  blast: {
    id: 'blast', name: '定向爆破', price: 4200, upgrades: [2600, 4800, 8000, 48000, 150000], cost: '每个药包 ¥80 × 威力',
    desc: '在构件上布点，设好威力和延时，预览顺序后一键起爆。',
    levels: ['6 个点位 · 威力 1', '10 个点位 · 威力 2', '16 个点位 · 威力 3', '26 个点位 · 威力 3', '40 个点位 · 威力 4', '64 个点位 · 威力 5'],
  },
  dozer: {
    id: 'dozer', name: '推土机', price: 3000, upgrades: [2000, 4000, 7000, 30000, 88000], cost: '每秒 ¥4 油料',
    desc: '亲自驾驶，直接撞墙、推废墟、撞断柱子。',
    levels: ['8 吨', '10 吨 · 更快', '13 吨 · 更快', '17 吨 · 更快', '24 吨 · 更快', '34 吨 · 更快'],
  },
};

export const TOOL_IDS = Object.keys(TOOLS) as ToolId[];

const at = <T>(a: readonly T[], lv: number): T => a[Math.max(0, Math.min(a.length - 1, lv - 1))];

/** 满级以后还能继续精修，每级多一点；只在无限合同开放后卖 */
export const MAX_REFINE = 60;
const over = (lv: number): number => Math.max(0, lv - MAX_LEVEL);
const extra = (lv: number, k: number, cap: number): number => Math.min(cap, 1 + over(lv) * k);
const REFINE: Record<ToolId, { price: number; text: (n: number) => string }> = {
  hammer: { price: 30000, text: (n) => `力道 +${n * 6}%` },
  breaker: { price: 55000, text: (n) => `凿击 +${n * 6}%` },
  ball: { price: 60000, text: (n) => `球重 +${Math.min(n * 5, 80)}%` },
  blast: { price: 90000, text: (n) => `${64 + n * 4} 个点位 · 威力 ${Math.min(9, 5 + Math.floor(n / 3))}` },
  dozer: { price: 50000, text: (n) => `车重 +${Math.min(n * 5, 80)}%` },
};
export const refineText = (id: ToolId, lv: number): string => REFINE[id].text(over(lv));

export const hammerStats = (lv: number) => ({ strength: at([0.24, 0.36, 0.5, 0.7, 1.0, 1.4], lv) * extra(lv, 0.06, 99), radius: at([0.5, 0.55, 0.62, 0.7, 0.78, 0.88], lv), cooldown: 0.42 });
export const breakerStats = (lv: number) => ({ dps: at([1.0, 1.5, 2.2, 3.2, 4.6, 6.5], lv) * extra(lv, 0.06, 99), reach: at([6, 8.5, 11, 14, 18, 24], lv), costPerSec: 6 });
export const ballStats = (lv: number) => ({ mass: at([1800, 2800, 4200, 6000, 9000, 13000], lv) * extra(lv, 0.05, 1.8), radius: at([0.55, 0.65, 0.75, 0.85, 0.98, 1.1], lv), rope: at([7, 8.5, 10, 12, 14, 17], lv), costPerSwing: 90 });
export const blastStats = (lv: number) => ({ slots: at([6, 10, 16, 26, 40, 64], lv) + over(lv) * 4, maxPower: at([1, 2, 3, 3, 4, 5], lv) + Math.min(4, Math.floor(over(lv) / 3)), costPerPower: 80 });
export const dozerStats = (lv: number) => ({ mass: at([8000, 10000, 13000, 17000, 24000, 34000], lv) * extra(lv, 0.05, 1.8), speed: at([5, 6, 7, 8.5, 9.2, 10], lv), costPerSec: 4 });

/** 下一步购买价；null 表示已满级。refine = 满级后继续精修 */
export function nextPrice(id: ToolId, level: number, refine = false): number | null {
  if (level <= 0) return TOOLS[id].price;
  if (level >= MAX_LEVEL) return refine && level < MAX_LEVEL + MAX_REFINE ? Math.round((REFINE[id].price * 1.16 ** over(level)) / 1000) * 1000 : null;
  return TOOLS[id].upgrades[level - 1];
}
