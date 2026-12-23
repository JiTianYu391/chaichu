import { levelById } from '../levels';
import type { Settlement } from '../economy/settle';
import { TOOLS, type ToolId, nextPrice } from '../economy/tools';
import type { SaveData } from './schema';

/**
 * 发放结算奖励。以作业编号去重：同一编号无论调用几次只生效一次。
 */
export function applySettlement(s: SaveData, st: Settlement, alarmTime = 0): SaveData {
  if (s.settledRuns.includes(st.runId)) return s;
  const prev = s.levels[st.levelId] ?? { plays: 0, stars: 0, bestNet: 0, bestPercent: 0, bestTime: 0 };
  return {
    ...s,
    money: Math.max(0, s.money + st.net),
    levels: {
      ...s.levels,
      [st.levelId]: {
        plays: prev.plays + 1,
        stars: Math.max(prev.stars, st.stars),
        bestNet: Math.max(prev.bestNet, st.net),
        bestPercent: Math.max(prev.bestPercent, st.percent),
        bestTime: st.success && alarmTime > 0 ? (prev.bestTime > 0 ? Math.min(prev.bestTime, alarmTime) : alarmTime) : prev.bestTime,
      },
    },
    found: [...new Set([...s.found, ...st.items])],
    settledRuns: [...s.settledRuns, st.runId].slice(-100),
    lastSettlement: st,
    tutorialDone: s.tutorialDone || (st.success && levelById(st.levelId)?.id === 'house'),
  };
}

/** 购买或升级；钱不够或已满级返回 null */
export function buyTool(s: SaveData, id: ToolId): SaveData | null {
  if (!(id in TOOLS)) return null;
  const price = nextPrice(id, s.tools[id]);
  if (price === null || s.money < price) return null;
  return { ...s, money: s.money - price, tools: { ...s.tools, [id]: s.tools[id] + 1 } };
}
