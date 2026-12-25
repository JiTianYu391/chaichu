import { LEVELS } from '../levels';
import { gradeOf, isEndless } from '../levels/endless';
import type { Settlement } from '../economy/settle';
import { TOOLS, type ToolId, nextPrice } from '../economy/tools';
import type { SaveData } from './schema';

/** 本次做到的附加目标，按位 */
export const extrasBits = (st: Settlement): number => st.goals.filter((g) => !g.main).reduce((b, g, i) => b | (g.ok ? 1 << i : 0), 0);

/**
 * 发放结算奖励。以作业编号去重：同一编号无论调用几次只生效一次。
 */
export function applySettlement(s: SaveData, st: Settlement, alarmTime = 0): SaveData {
  if (s.settledRuns.includes(st.runId)) return s;
  if (isEndless(st.levelId)) return applyEndless(s, st);
  const prev = s.levels[st.levelId] ?? { plays: 0, stars: 0, bestNet: 0, bestPercent: 0, bestTime: 0 };
  const got = (prev.got ?? 0) | extrasBits(st), sum = st.success ? 1 + (got & 1) + ((got >> 1) & 1) : 0;
  return {
    ...s,
    money: Math.max(0, s.money + st.net),
    levels: {
      ...s.levels,
      [st.levelId]: {
        plays: prev.plays + 1,
        stars: Math.max(prev.stars, st.stars, sum),
        got,
        bestNet: Math.max(prev.bestNet, st.net),
        bestPercent: Math.max(prev.bestPercent, st.percent),
        bestTime: st.success && alarmTime > 0 ? (prev.bestTime > 0 ? Math.min(prev.bestTime, alarmTime) : alarmTime) : prev.bestTime,
      },
    },
    found: [...new Set([...s.found, ...st.items])],
    settledRuns: [...s.settledRuns, st.runId].slice(-100),
    lastSettlement: st,
    tutorialDone: s.tutorialDone || (st.success && st.levelId === 'house'),
  };
}

/** 战役打完后，合同板上才会挂出随机合同 */
export const endlessOpen = (s: SaveData): boolean => (s.levels[LEVELS[LEVELS.length - 1].id]?.stars ?? 0) > 0;

/** 随机合同：不留关卡记录，做成一份就升资质、换一批合同 */
function applyEndless(s: SaveData, st: Settlement): SaveData {
  const e = s.endless, back = e.held?.id === st.levelId ? e.held.amount : 0;
  const first = st.success && !e.last.includes(st.levelId), streak = st.success ? e.streak + (first ? 1 : 0) : 0;
  return {
    ...s,
    money: Math.max(0, s.money + back + st.net),
    settledRuns: [...s.settledRuns, st.runId].slice(-100),
    lastSettlement: st,
    endless: {
      ...e, held: back ? null : e.held, streak, bestStreak: Math.max(e.bestStreak, streak),
      ...(first ? { rank: e.rank + (gradeOf(st.levelId) === 2 ? 2 : 1), done: e.done + 1, seed: nextSeed(e.seed), last: [...e.last, st.levelId].slice(-12) } : {}),
    },
  };
}

const nextSeed = (n: number): number => (Math.imul(n, 1103515245) + 12345) & 0x7fffffff;

/** 换一批合同要付的中介费 */
export const rerollPrice = (s: SaveData): number => 1500 + s.endless.rank * 250;
export function reroll(s: SaveData): SaveData | null {
  const p = rerollPrice(s);
  return s.money < p ? null : { ...s, money: s.money - p, endless: { ...s.endless, seed: nextSeed(s.endless.seed) } };
}

/** 开工押上保证金；之前押着没结清的视为放弃 */
export function holdDeposit(s: SaveData, id: string, amount: number): SaveData | null {
  return s.money < amount ? null : { ...s, money: s.money - amount, endless: { ...s.endless, held: { id, amount } } };
}
/** back = 退回（页面被刷新、浏览器崩溃）；否则没收（主动放弃） */
export const releaseDeposit = (s: SaveData, back: boolean): SaveData => (s.endless.held ? { ...s, money: s.money + (back ? s.endless.held.amount : 0), endless: { ...s.endless, held: null } } : s);

/** 购买或升级；钱不够或已满级返回 null */
export function buyTool(s: SaveData, id: ToolId): SaveData | null {
  if (!(id in TOOLS)) return null;
  const price = nextPrice(id, s.tools[id], endlessOpen(s));
  if (price === null || s.money < price) return null;
  return { ...s, money: s.money - price, tools: { ...s.tools, [id]: s.tools[id] + 1 } };
}
