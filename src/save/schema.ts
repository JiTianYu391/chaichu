import { LEVELS } from '../levels';
import { isEndless } from '../levels/endless';
import { MAX_LEVEL, MAX_REFINE, TOOL_IDS, type ToolId } from '../economy/tools';
import type { Settlement } from '../economy/settle';

export const SAVE_VERSION = 4;
export const APP_ID = 'chaichu-demolition';

export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  quality: Quality;
  master: number;
  sfx: number;
  ambient: number;
  /** 镜头震动强度 0..1 */
  shake: number;
  /** 走路时镜头起伏 */
  bob: boolean;
  autoSlowmo: boolean;
  sensitivity: number;
}

export interface LevelRecord {
  plays: number;
  stars: number;
  bestNet: number;
  bestPercent: number;
  /** 最短警报用时（秒），0 = 无 */
  bestTime: number;
  /** 做到过的附加目标（按位），分几次完成也算数 */
  got?: number;
}

/** 战役之后的随机合同 */
export interface EndlessState {
  /** 资质等级，决定合同难度与报价 */
  rank: number;
  done: number;
  streak: number;
  bestStreak: number;
  /** 当前合同板的种子 */
  seed: number;
  /** 最近做成的合同编号，再做按重复合同算 */
  last: string[];
  /** 押着的保证金：结算时先退回再按结果扣 */
  held: { id: string; amount: number } | null;
}

export interface SaveData {
  version: typeof SAVE_VERSION;
  /** 每次写入递增，用于发现其他标签页的更新 */
  rev: number;
  updatedAt: number;
  money: number;
  /** 0 = 未解锁，1..6 = 等级，再往上是精修 */
  tools: Record<ToolId, number>;
  levels: Record<string, LevelRecord>;
  /** 已领取的财物与线索 */
  found: string[];
  mailsRead: string[];
  /** 已发放奖励的作业编号，防止重复领取 */
  settledRuns: string[];
  lastSettlement: Settlement | null;
  endless: EndlessState;
  settings: Settings;
  tutorialDone: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'medium', master: 0.8, sfx: 0.9, ambient: 0.5, shake: 0.7, bob: true, autoSlowmo: true, sensitivity: 1,
};

export const newEndless = (seed = 1): EndlessState => ({ rank: 0, done: 0, streak: 0, bestStreak: 0, seed, last: [], held: null });

export function newSave(now = Date.now()): SaveData {
  return {
    version: SAVE_VERSION, rev: 0, updatedAt: now, money: 0,
    tools: { hammer: 1, breaker: 0, ball: 0, blast: 0, dozer: 0 },
    levels: {}, found: [], mailsRead: [], settledRuns: [], lastSettlement: null, endless: newEndless(1 + (now % 1_000_000)),
    settings: { ...DEFAULT_SETTINGS }, tutorialDone: false,
  };
}

export class SaveError extends Error {
  constructor(readonly code: 'format' | 'checksum' | 'newer' | 'invalid', message: string) { super(message); }
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const strs = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');
const bad = (what: string): never => { throw new SaveError('invalid', `存档内容不完整或被改坏了（${what}）`); };

/** v1（早期格式）→ v2 */
function v1to2(o: Record<string, unknown>): Record<string, unknown> {
  const s = newSave(0);
  const tools = { ...s.tools };
  if (strs(o.tools)) for (const t of o.tools) if (t in tools) tools[t as ToolId] = Math.max(1, tools[t as ToolId]);
  const levels: Record<string, LevelRecord> = {};
  if (isObj(o.levels)) for (const [k, v] of Object.entries(o.levels)) if (isNum(v)) levels[k] = { plays: 1, stars: v, bestNet: 0, bestPercent: 0, bestTime: 0 };
  const st = isObj(o.settings) ? o.settings : {};
  return {
    ...s, version: 2, rev: isNum(o.rev) ? o.rev : 0, money: isNum(o.cash) ? o.cash : 0, tools, levels,
    tutorialDone: Object.keys(levels).length > 0,
    settings: {
      ...s.settings,
      master: isNum(st.volume) ? st.volume : s.settings.master,
      quality: ['low', 'medium', 'high'].includes(st.quality as string) ? st.quality : s.settings.quality,
      shake: st.noShake !== true,
    },
  };
}

/** v2 → v3：镜头震动从开关改为强度 */
function v2to3(o: Record<string, unknown>): Record<string, unknown> {
  const st = isObj(o.settings) ? o.settings : {};
  return { ...o, version: 3, settings: { ...st, shake: st.shake === false ? 0 : DEFAULT_SETTINGS.shake } };
}

/** v3 → v4：战役之后的随机合同 */
const v3to4 = (o: Record<string, unknown>): Record<string, unknown> => ({ ...o, version: 4, endless: newEndless(1 + ((isNum(o.updatedAt) ? Math.abs(Math.floor(o.updatedAt)) : 0) % 1_000_000)) });

const MIGRATIONS: Record<number, (o: Record<string, unknown>) => Record<string, unknown>> = { 1: v1to2, 2: v2to3, 3: v3to4 };

/** 把任意来源的数据升级并严格校验为当前版本；不合格则抛 SaveError */
export function parseSave(raw: unknown): SaveData {
  if (!isObj(raw)) return bad('不是对象');
  if (!isNum(raw.version) || raw.version < 1 || !Number.isInteger(raw.version)) return bad('缺少版本号');
  if (raw.version > SAVE_VERSION) throw new SaveError('newer', `存档来自更新的游戏版本（v${raw.version}），当前只支持到 v${SAVE_VERSION}`);
  let o = raw;
  while ((o.version as number) < SAVE_VERSION) o = MIGRATIONS[o.version as number](o);

  if (!isNum(o.money) || o.money < 0) bad('金钱');
  if (!isObj(o.tools)) bad('工具');
  const tools = {} as Record<ToolId, number>;
  for (const id of TOOL_IDS) {
    const v = (o.tools as Record<string, unknown>)[id] ?? (id === 'hammer' ? 1 : 0);
    if (!isNum(v) || v < 0 || v > MAX_LEVEL + MAX_REFINE || !Number.isInteger(v)) return bad(`工具 ${id}`);
    tools[id] = id === 'hammer' ? Math.max(1, v) : v;
  }
  if (!isObj(o.levels)) return bad('关卡');
  const levels: Record<string, LevelRecord> = {};
  for (const [k, v] of Object.entries(o.levels)) {
    if (!LEVELS.some((l) => l.id === k)) continue;
    if (!isObj(v) || !isNum(v.plays) || !isNum(v.stars) || v.stars < 0 || v.stars > 3) return bad(`关卡 ${k}`);
    levels[k] = { plays: v.plays, stars: v.stars, bestNet: isNum(v.bestNet) ? v.bestNet : 0, bestPercent: isNum(v.bestPercent) ? v.bestPercent : 0, bestTime: isNum(v.bestTime) ? v.bestTime : 0, got: isNum(v.got) ? v.got & 3 : v.stars === 3 ? 3 : 0 };
  }
  const e = isObj(o.endless) ? o.endless : bad('随机合同');
  const count = (x: unknown): number => (isNum(x) && x >= 0 && Number.isInteger(x) ? Math.min(x, 9000) : bad('随机合同'));
  const held = isObj(e.held) && typeof e.held.id === 'string' && isNum(e.held.amount) && e.held.amount >= 0 ? { id: e.held.id, amount: Math.round(e.held.amount) } : null;
  const endless: EndlessState = { rank: count(e.rank), done: count(e.done), streak: count(e.streak), bestStreak: count(e.bestStreak), seed: isNum(e.seed) ? Math.abs(Math.floor(e.seed)) % 2 ** 31 : 1, last: strs(e.last) ? e.last.filter(isEndless).slice(-12) : [], held };
  if (!strs(o.found) || !strs(o.mailsRead) || !strs(o.settledRuns)) return bad('记录');
  const s = isObj(o.settings) ? o.settings : bad('设置');
  const unit = (x: unknown, d: number): number => (isNum(x) ? Math.min(1, Math.max(0, x)) : d);
  const D = DEFAULT_SETTINGS;
  return {
    version: SAVE_VERSION,
    rev: isNum(o.rev) ? o.rev : 0,
    updatedAt: isNum(o.updatedAt) ? o.updatedAt : 0,
    money: Math.round(o.money as number),
    tools, levels,
    found: [...new Set(o.found)], mailsRead: [...new Set(o.mailsRead)], settledRuns: o.settledRuns.slice(-100),
    lastSettlement: isObj(o.lastSettlement) && Array.isArray(o.lastSettlement.lines) && Array.isArray(o.lastSettlement.goals) && Array.isArray(o.lastSettlement.items) ? (o.lastSettlement as unknown as Settlement) : null,
    endless,
    settings: {
      quality: ['low', 'medium', 'high'].includes(s.quality as string) ? (s.quality as Quality) : D.quality,
      master: unit(s.master, D.master), sfx: unit(s.sfx, D.sfx), ambient: unit(s.ambient, D.ambient),
      shake: unit(s.shake, D.shake),
      bob: typeof s.bob === 'boolean' ? s.bob : D.bob,
      autoSlowmo: typeof s.autoSlowmo === 'boolean' ? s.autoSlowmo : D.autoSlowmo,
      sensitivity: isNum(s.sensitivity) ? Math.min(3, Math.max(0.2, s.sensitivity)) : D.sensitivity,
    },
    tutorialDone: o.tutorialDone === true,
  };
}

/** FNV-1a，仅用于发现误改与截断，不是防作弊 */
export function checksum(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function exportSave(s: SaveData): string {
  const data = JSON.stringify(s);
  return JSON.stringify({ app: APP_ID, version: s.version, checksum: checksum(data), data }, null, 1);
}

export function importSave(text: string): SaveData {
  let o: unknown;
  try { o = JSON.parse(text.trim()); } catch { throw new SaveError('format', '这不是有效的存档文件，读不出内容'); }
  if (!isObj(o) || o.app !== APP_ID || typeof o.data !== 'string') throw new SaveError('format', '这不是《拆除模拟器》的存档文件');
  if (checksum(o.data) !== o.checksum) throw new SaveError('checksum', '存档校验不通过，文件可能被截断或修改过');
  let d: unknown;
  try { d = JSON.parse(o.data); } catch { throw new SaveError('format', '存档内容损坏，无法解析'); }
  return parseSave(d);
}
