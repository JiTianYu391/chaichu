import type { V3 } from '../core/math';
import { v3 } from '../core/math';
import { type Built, brickHouse, chimney, garage, office, tower, waterTower } from './buildings';
import type { ToolId } from '../economy/tools';
import { endlessLevel } from './endless';
import { FIRE_AND_IRON, RUINS, SKYLINE, SPANS } from './campaign';

export type Goal = { text: string; reward?: number } & (
  | { type: 'demolish'; min: number }
  | { type: 'neighbor'; max: number }
  | { type: 'zone'; min: number }
  | { type: 'budget'; max: number }
  | { type: 'steel'; min: number }
  | { type: 'time' }
  | { type: 'evac' }
  | { type: 'clue'; item: string }
);

export interface ItemDef { id: string; name: string; value: number; pos: V3; clue?: boolean; hint: string; /** 笔记正文 */ text?: string }

export interface Zone { cx: number; cz: number; hx: number; hz: number }

/** 实心土坡；rubble = 废墟瓦砾堆 */
export interface Mound { x: number; z: number; rx: number; rz: number; h: number; rubble?: boolean; /** 淌出来的粮食：按安息角堆成锥 */ grain?: boolean }
/** 坡面高度（0..1 倍 h），r 为到中心的归一化距离。画面与碰撞共用 */
export const moundProfile = (r: number, grain = false): number => (grain ? Math.max(0, 1 - Math.sqrt(r * r + 0.012) + 0.11 * (1 - r)) : Math.max(0, Math.min(1, (1 - r ** 3.2) * 1.12)));

export function moundHull(m: Mound): Float32Array {
  const out: number[] = [];
  for (const r of [1, 0.94, 0.84, 0.7, 0.5, 0.25]) for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; out.push(m.x + Math.cos(a) * r * m.rx, moundProfile(r, m.grain) * m.h, m.z + Math.sin(a) * r * m.rz); }
  return new Float32Array(out);
}

export interface Ladder { x: number; z: number; nx: number; nz: number; top: number }

export type Theme = 'village' | 'lot' | 'city' | 'works' | 'port' | 'plant' | 'ruin' | 'valley';

export interface LevelDef {
  id: string;
  name: string;
  /** 合同类型标签 */
  tag: string;
  client: string;
  brief: string;
  tip: string;
  build: () => Built;
  fee: number;
  /** 废钢分成：大体量合同的钢材归甲方，公司只拿一部分；默认全归公司 */
  scrap?: number;
  /** 警报触发后的限时（秒）；0 = 没有巡查 */
  alarm: number;
  lateFee: number;
  /** 邻楼全毁时的赔偿额 */
  neighborCost: number;
  goals: Goal[];
  extras: Goal[];
  zone?: Zone;
  items: ItemDef[];
  /** 靠在外墙上的梯子：底部位置、朝外的水平法线、能爬到的高度 */
  ladders?: Ladder[];
  spawn: { pos: V3; yaw: number };
  truck: { pos: V3; yaw: number };
  /** 布景主题 */
  theme: Theme;
  time: 'morning' | 'noon' | 'dusk' | 'overcast' | 'storm' | 'mist' | 'night';
  /** 场地半径（米），大建筑需要更大的空场；默认 14 */
  radius?: number;
  /** 主楼住过人：窗外有防盗窗、晾衣架 */
  homes?: boolean;
  /** 场边的水面：sea = 开阔海面，否则是边缘不规则的水洼 */
  /** sea：码头外的海，西边是岸壁，水面低于码头，东西掉下去会沉；其余是浅水塘、河沟，只画在地上 */
  water?: { cx: number; cz: number; hx: number; hz: number; sea?: boolean };
  /** 场地里的土坡（坝肩、桥头路堤、瓦砾堆）：人走不进去，碎块会被挡住 */
  mounds?: Mound[];
  /** 以下只有随机合同会用到 */
  /** 特殊条件的名字 */
  twists?: string[];
  /** 0 稳当活 1 正经活 2 硬骨头 */
  grade?: number;
  /** 开工押的履约保证金，没达标不退 */
  deposit?: number;
  /** 合同禁用的工具 */
  ban?: ToolId[];
  /** 构件耐打倍数，默认 1 */
  tough?: number;
}

const TAKEOVER: LevelDef[] = [
  {
    id: 'house', name: '林奶奶的老砖房', tag: '小砖房', client: '林秀枝', theme: 'village', time: 'morning',
    brief: '房子六十岁了，墙裂得能伸进手指。儿子要在原地盖新房，请把它整栋拆掉。屋里有只铁盒，能找到就太好了。',
    tip: '砖墙垛托着圈梁，圈梁托着屋架。敲掉哪几个墙垛，屋顶会自己下来？',
    build: brickHouse, fee: 900, alarm: 0, lateFee: 0, neighborCost: 0,
    goals: [{ type: 'demolish', min: 0.7, text: '拆除至少 70%' }],
    extras: [
      { type: 'clue', item: 'house-box', text: '找到林奶奶的铁盒', reward: 200 },
      { type: 'demolish', min: 0.85, text: '拆除至少 85%', reward: 200 },
    ],
    items: [
      { id: 'house-box', name: '生锈的铁盒', value: 120, pos: v3(-2.4, 0.25, -1.4), clue: true, hint: '里屋西北角' },
      { id: 'house-radio', name: '老式收音机', value: 90, pos: v3(2.5, 0.25, -1.6), hint: '东屋墙角' },
    ],
    spawn: { pos: v3(3.5, 0, 10.5), yaw: 0.3 }, truck: { pos: v3(8.5, 0, 8), yaw: 0.6 },
  },
  {
    id: 'garage', name: '废弃立体车库', tag: '车库', client: '古氏废钢', theme: 'lot', time: 'noon', radius: 18,
    brief: '三层钢结构车库，停用十年。老古只要钢材，别炸得稀烂。拆得省、收得多才有赚头。',
    tip: '十五根钢柱里，中间三根扛的重量最多。打断一根还能撑住，两根就不一定了。',
    build: garage, fee: 2200, scrap: 0.5, alarm: 0, lateFee: 0, neighborCost: 0,
    goals: [{ type: 'demolish', min: 0.8, text: '拆除至少 80%' }],
    extras: [
      { type: 'steel', min: 78, text: '回收钢材 78 吨以上', reward: 500 },
      { type: 'budget', max: 300, text: '耗材不超过 ¥300', reward: 400 },
    ],
    items: [
      { id: 'garage-log', name: '值班日志', value: 150, pos: v3(-9.6, 0.25, -4.6), clue: true, hint: '一层西北角的岗亭位置' },
      { id: 'garage-coil', name: '一捆铜线', value: 260, pos: v3(9.4, 3.3, -4.4), hint: '二层东北角，北侧有梯子，砸开护栏进去' },
      { id: 'garage-plate', name: '限量车牌', value: 180, pos: v3(2.8, 0.25, -4.6), hint: '一层北侧，正中那根柱子东边' },
    ],
    ladders: [{ x: 8.2, z: -6.05, nx: 0, nz: -1, top: 3.2 }],
    spawn: { pos: v3(2, 0, 17), yaw: 0.1 }, truck: { pos: v3(15, 0, 14.5), yaw: 0.5 },
  },
  {
    id: 'office', name: '满仓置业旧办公楼', tag: '办公楼', client: '钱满仓', theme: 'city', time: 'dusk', radius: 21,
    brief: '周一之前要一块平地，价钱好说。隔壁小楼还有人上班，碰坏了你赔。动静大了巡查队会来，自己掂量。',
    tip: '规划阶段不限时：可以先悄悄削弱柱子、布好点位。有东西塌下来或爆破一响，倒计时才开始。',
    build: office, fee: 5200, alarm: 160, lateFee: 25, neighborCost: 6000,
    goals: [
      { type: 'demolish', min: 0.8, text: '拆除至少 80%' },
      { type: 'neighbor', max: 0.1, text: '东侧邻楼损坏不超过 10%' },
    ],
    extras: [
      { type: 'time', text: '警报后 160 秒内收工', reward: 800 },
      { type: 'neighbor', max: 0.05, text: '邻楼损坏不超过 5%', reward: 800 },
    ],
    items: [
      { id: 'office-ledger', name: '撕掉一半的账本', value: 300, pos: v3(-9.4, 3.5, -3.7), clue: true, hint: '二层西北角办公室，北墙有梯子，砸开玻璃进去' },
      { id: 'office-vase', name: '前台花瓶', value: 420, pos: v3(2.8, 0.25, 3), hint: '一层大厅' },
      { id: 'office-server', name: '服务器硬盘', value: 380, pos: v3(8.6, 6.7, -3.7), hint: '三层东北角，北墙有长梯' },
    ],
    ladders: [{ x: -8.4, z: -5.7, nx: 0, nz: -1, top: 3.4 }, { x: 8.4, z: -5.7, nx: 0, nz: -1, top: 6.6 }],
    spawn: { pos: v3(-3, 0, 20), yaw: -0.1 }, truck: { pos: v3(-17, 0, 17), yaw: -0.6 },
  },
  {
    id: 'watertower', name: '东厂水塔', tag: '水塔', client: '苏见山', theme: 'works', time: 'overcast', radius: 21,
    brief: '水样有问题，塔必须拆，但塔底管网要留着取证。西边是泵房，南边是温室，只有东边是空地：让它往东倒。',
    tip: '东侧有三条钢腿。三条都断了，塔就绕着西边的柱脚朝东躺下；只断靠边的一两条，它会歪向南边或北边。',
    build: waterTower, fee: 7200, alarm: 130, lateFee: 30, neighborCost: 5000,
    zone: { cx: 16, cz: 0, hx: 16, hz: 12 },
    goals: [
      { type: 'demolish', min: 0.85, text: '拆除至少 85%' },
      { type: 'zone', min: 0.6, text: '六成以上废墟落在东侧划线区' },
      { type: 'neighbor', max: 0.1, text: '泵房与温室损坏不超过 10%' },
    ],
    extras: [
      { type: 'zone', min: 0.75, text: '七成半以上落在划线区', reward: 1000 },
      { type: 'clue', item: 'tower-sample', text: '取回塔下的水样箱', reward: 900 },
    ],
    items: [
      { id: 'tower-sample', name: '密封水样箱', value: 300, pos: v3(0, 0.25, 0), clue: true, hint: '六条塔腿正中间' },
      { id: 'tower-valve', name: '黄铜阀门', value: 520, pos: v3(-10.6, 0.25, 5.4), hint: '泵房东南墙角外' },
    ],
    spawn: { pos: v3(12, 0, 21), yaw: 0.45 }, truck: { pos: v3(-12, 0, 23), yaw: 0.2 },
  },
  {
    id: 'chimney', name: '化工厂老烟囱', tag: '烟囱', client: '钱满仓', theme: 'works', time: 'dusk', radius: 23,
    brief: '检查组下周到，烟囱得先没。它自己已经往东歪了，三面又都是房子，东边那条空道是唯一的出路。别问为什么这么急。',
    tip: '在东侧底部开一个缺口，留住西侧的砖当“铰链”，烟囱会朝缺口方向躺下去。凿完还站着，就接着往上凿东边第二圈。',
    build: () => chimney(), fee: 10500, alarm: 130, lateFee: 40, neighborCost: 9000,
    zone: { cx: 27, cz: 0, hx: 27, hz: 12.5 },
    goals: [
      { type: 'demolish', min: 0.85, text: '拆除至少 85%' },
      { type: 'zone', min: 0.6, text: '六成以上废墟落在东侧通道' },
      { type: 'neighbor', max: 0.08, text: '三面邻楼损坏不超过 8%' },
    ],
    extras: [
      { type: 'neighbor', max: 0.04, text: '邻楼损坏不超过 4%', reward: 1500 },
      { type: 'evac', text: '警报后 130 秒内回到皮卡', reward: 1500 },
    ],
    items: [
      { id: 'chimney-probe', name: '排放监测探头', value: 500, pos: v3(0, 0.25, 0), clue: true, hint: '烟囱底部内膛，得先凿开' },
      { id: 'chimney-badge', name: '老厂徽章', value: 640, pos: v3(-10.4, 0.25, 7.2), hint: '西侧小楼的墙角外' },
    ],
    spawn: { pos: v3(14, 0, 20), yaw: 0.6 }, truck: { pos: v3(27, 0, 20), yaw: 0.9 },
  },
  {
    id: 'highrise', name: '满仓大厦', tag: '高层楼', client: '临汐市法院', theme: 'city', time: 'morning', radius: 27,
    brief: '判决生效：违建的满仓大厦依法拆除。十三层楼，左右都是居民楼，经费只有这么多。让它原地坐下去。',
    tip: '首层柱子加两道核心墙扛着整栋楼。中间先断、两边后断，楼会往里收。',
    build: tower, fee: 26000, alarm: 200, lateFee: 80, neighborCost: 20000,
    goals: [
      { type: 'demolish', min: 0.85, text: '拆除至少 85%' },
      { type: 'neighbor', max: 0.12, text: '两侧居民楼损坏不超过 12%' },
      { type: 'budget', max: 4500, text: '耗材预算 ¥4500 以内' },
    ],
    extras: [
      { type: 'neighbor', max: 0.06, text: '居民楼损坏不超过 6%', reward: 4000 },
      { type: 'evac', text: '警报后 200 秒内回到皮卡', reward: 3000 },
    ],
    items: [
      { id: 'highrise-safe', name: '董事长保险箱', value: 2000, pos: v3(0, 0.25, -2.9), clue: true, hint: '一层核心筒两道墙之间' },
      { id: 'highrise-statue', name: '镀金貔貅', value: 1600, pos: v3(6, 0.25, 3), hint: '一层东侧大堂' },
      { id: 'highrise-wine', name: '一箱陈酿', value: 1200, pos: v3(-6.6, 3.5, 3.9), hint: '二层西南角，南墙有梯子' },
    ],
    ladders: [{ x: -6, z: 6.24, nx: 0, nz: 1, top: 3.4 }],
    spawn: { pos: v3(4, 0, 25), yaw: 0.1 }, truck: { pos: v3(-13, 0, 28), yaw: -0.4 },
  },
];

export interface Chapter { name: string; blurb: string; levels: LevelDef[] }
/** 战役按章推进，合同逐份解锁 */
export const CHAPTERS: Chapter[] = [
  { name: '接手', blurb: '一把大锤，一堆旧账', levels: TAKEOVER },
  { name: '天际线', blurb: '城里那些没人敢动的高楼', levels: SKYLINE },
  { name: '铁与火', blurb: '退场的老工业', levels: FIRE_AND_IRON },
  { name: '跨越', blurb: '桥、穹顶、高塔与坝', levels: SPANS },
  { name: '废墟', blurb: '通往白礁的路', levels: RUINS },
];
export const LEVELS: LevelDef[] = CHAPTERS.flatMap((c) => c.levels);

export const levelById = (id: string): LevelDef | undefined => LEVELS.find((l) => l.id === id) ?? endlessLevel(id);
export const chapterOf = (id: string): number => CHAPTERS.findIndex((c) => c.levels.some((l) => l.id === id));
const cluesOf = (ls: LevelDef[]): string[] => ls.flatMap((l) => l.items.filter((i) => i.clue).map((i) => i.id));
/** 第一章的六件证据；其后各章是舅舅的笔记 */
export const CLUES = cluesOf(TAKEOVER);
export const PAGES = cluesOf(CHAPTERS.slice(1).flatMap((c) => c.levels));
export const ALL_ITEMS = LEVELS.flatMap((l) => l.items.map((i) => ({ ...i, level: l.id })));
