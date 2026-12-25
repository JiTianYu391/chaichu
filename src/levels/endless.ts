import { Rng, clamp, v3 } from '../core/math';
import type { ToolId } from '../economy/tools';
import { Blueprint, type FrameSpec, buildFrame } from '../sim/blueprint';
import { type Built, chimney, waterTower } from './buildings';
import type { Goal, LevelDef, Theme, Zone } from './index';
import { blastFurnace, coolingTower, silos, tankFarm, windTurbine } from './industry';
import { bare, block, grow } from './parts';
import { supertall, twins } from './skyline';
import { dome, tvTower, viaduct } from './spans';

/**
 * 战役之后的随机合同。编号里带着资质等级、难度档和种子，同一个编号永远生成同一份合同，
 * 所以存档只要记编号，回放、重做、刷新都对得上。
 */
export const GRADES = ['稳当活', '正经活', '硬骨头'] as const;
export const offerId = (rank: number, grade: number, seed: number): string => `x${rank}.${grade}.${(seed >>> 0).toString(36)}`;
const ID = /^x(\d{1,4})\.([012])\.([0-9a-z]{1,7})$/;
export const isEndless = (id: string): boolean => ID.test(id);
export const gradeOf = (id: string): number => Number(ID.exec(id)?.[2] ?? 0);

/** 一块合同板上的三份合同 */
export function offers(rank: number, seed: number): string[] {
  const r = new Rng(seed * 7919 + 13);
  return [0, 1, 2].map((g) => offerId(rank + (g === 2 ? 3 : 0), g, Math.floor(r.next() * 2 ** 31)));
}

const TITLES: [number, string][] = [[0, '临时资质'], [4, '三级资质'], [10, '二级资质'], [18, '一级资质'], [30, '特级资质'], [45, '临汐头牌'], [70, '业内传说']];
export const rankTitle = (rank: number): string => TITLES.filter(([n]) => rank >= n).at(-1)![1];

// ───────────── 建筑 ─────────────

interface Made { built: Built; tag: string; name: string; theme: Theme; topple?: boolean; /** 自己会往北倒：邻楼不放北边 */ north?: boolean; homes?: boolean; min: number; /** 正常打法大约要多少耗材 */ cost: number; tip: string }
interface Kind { weight: number; from: number; make(r: Rng, big: number): Made }

const pick = <T>(r: Rng, a: readonly T[]): T => a[Math.floor(r.next() * a.length)];
const int = (r: Rng, a: number, b: number): number => Math.floor(r.range(a, b + 1));

/** 只取主体再整体缩放；固定强度随尺寸同比变化 */
function scaled(f: () => Built, s: number): Built {
  const b = bare(f);
  grow(b.bp, s);
  return { ...b, fixed: b.fixed && Object.fromEntries(Object.entries(b.fixed).map(([k, v]) => [k, v * s])) };
}

type Look = { name: string; facade: (r: Rng) => FrameSpec['facade'] };
const LOOKS: Record<'office' | 'homes' | 'works' | 'shell', Look> = {
  office: { name: '办公楼', facade: (r) => { const t = pick(r, [0xcfd4da, 0xb9c4cc, 0xd8cfc0, 0xa9b3ba]), g = int(r, 0, 2); return (fl, side, bay) => (fl === 0 && side === 'z+' ? null : side[0] === 'z' ? (fl + bay * 2) % 7 === g + 4 ? null : { mat: 'glass', skin: 'curtain' } : { mat: 'panel', skin: 'window', tint: t }); } },
  homes: { name: '住宅楼', facade: (r) => { const t = pick(r, [0xd9c3a0, 0xcfa98a, 0xc9cfc8, 0xd8b48c, 0xbfc8cf]), u = pick(r, [0xb98a68, 0x9fb0b8, 0xc4a58a]); return (fl, side, bay) => (fl === 0 && side === 'z+' && bay % 2 === 1 ? null : { mat: 'panel', skin: 'window', tint: (fl === 0) ? u : t }); } },
  works: { name: '厂房', facade: (r) => { const t = pick(r, [0x8fa2a6, 0xa8562f, 0x7f9aa3, 0xb0a58c]); return (fl, side, bay) => (fl === 0 && side === 'z+' && bay !== 0 ? null : (fl * 3 + bay) % 5 === 2 ? { mat: 'glass', skin: 'curtain' } : { mat: 'panel', skin: 'sheet', tint: t }); } },
  shell: { name: '烂尾楼', facade: (r) => { const t = pick(r, [0x3f7d52, 0x4a6f8c]), k = int(r, 0, 8); return (fl, side, bay) => { const q = (fl * 7 + bay * 3 + side.charCodeAt(1) + k) % 9; return fl > 1 && side !== 'z-' ? (q < 5 ? { mat: 'panel', skin: 'net', tint: t } : null) : fl < 3 && q < 4 ? { mat: 'brick', tint: 0xb9a894, height: q === 0 ? 0.55 : 1 } : null; }; } },
};

/** 随机框架楼：跨数、层数、外观、核心筒、附楼都不固定 */
function frame(r: Rng, big: number): Made {
  const look = pick(r, ['office', 'office', 'homes', 'homes', 'works', 'shell'] as const), L = LOOKS[look], bp = new Blueprint();
  const steel = look === 'works' && r.next() < 0.7;
  const nx = int(r, 3, look === 'works' ? 5 : 4 + Math.round(big)) + 1, nz = r.next() < 0.25 && nx < 5 ? 4 : 3;
  const wx = r.range(5, 6.4), wz = r.range(4.8, 6.2), h = look === 'works' ? r.range(3.6, 4.4) : r.range(3.1, 3.5);
  // 每层构件数决定最多能盖多高，主体控制在七百多个构件以内
  const per = nx * nz + (nx - 1) * nz + nx * (nz - 1) + (nx - 1) * (nz - 1) + 2 * (nx + nz - 2);
  const cap = Math.min(look === 'works' ? 6 : 14, Math.floor(730 / per)), floors = Math.round(clamp(look === 'works' ? r.range(2, 4) + big * 2 : r.range(4, 7) + big * 8, 2, cap));
  const span = (n: number, w: number): number[] => Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * w);
  const xs = span(nx, wx), zs = span(nz, wz), col = 0.34 + floors * 0.032, tint = pick(r, [undefined, undefined, 0xc9c4b8, 0xbfc3c6]);
  const spec: FrameSpec = { x: 0, z: 0, xs, zs, floors, h, col, beamW: 0.26 + floors * 0.009, beamH: 0.4 + floors * 0.012, slabT: 0.19, colMat: steel ? 'steel' : 'concrete', beamMat: steel ? 'steel' : 'concrete', facade: L.facade(r), tint: steel ? pick(r, [0x7a8288, 0x8a5a3a, 0x5b6d7a]) : tint };
  const f = buildFrame(bp, spec), key = f.cols[0].slice(1, -1).flatMap((c) => c.slice(1, -1).concat(c[nz - 1]));
  let walls = 0;
  // 核心筒：中间一跨两道剪力墙，逐层上下连接
  if (!steel && floors >= 8 && r.next() < 0.6) {
    const i = Math.floor((nx - 1) / 2), cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[0] + zs[1]) / 2, cw = wz * 0.7, t = 0.3, dx = wx * 0.27, up = v3(0, 1, 0), o = { t1: v3(1, 0, 0) };
    let below: number[] = [];
    for (let k = 0; k < floors; k++) {
      const slab = f.slabs[k * (nx - 1) * (nz - 1) + i * (nz - 1)];
      const now = [-dx, dx].map((d) => bp.box('wall', 'concrete', cx + d, k * h + (h - 0.19) / 2, cz, t, h - 0.19, cw));
      now.forEach((id, s) => {
        const x = bp.members[id].pos.x;
        if (k === 0) bp.connect(id, -1, v3(x, 0, cz), v3(0, -1, 0), t, cw, o); else bp.connect(below[s], id, v3(x, k * h, cz), up, t, cw, o);
        bp.connect(id, slab, v3(x, (k + 1) * h - 0.19, cz), up, t, cw, o);
      });
      below = now.map(() => slab);
      walls = 2;
    }
  }
  // 附楼：矮一截，贴在一侧，也归主体
  if (look !== 'shell' && floors >= 5 && nx < 6 && r.next() < 0.4) {
    const s = r.next() < 0.5 ? -1 : 1, fl = Math.max(1, Math.round(floors * r.range(0.25, 0.5))), w = wx * 0.95, x = s * (xs[nx - 1] + col / 2 + w + 0.62);
    const g = buildFrame(bp, { ...spec, x, xs: [-w, 0, w], zs, floors: fl, col: 0.42, facade: L.facade(r) });
    key.push(g.cols[0][1][1]);
  }
  const legs = bp.members.filter((m) => m.group === 'main' && m.kind === 'column' && m.pos.y < h).length;
  const era = pick(r, ['老', '旧', '危', '停用的']);
  return {
    built: { bp, key, minor: f.infill.slice(0, 5), targets: { 'column-ground': 0.32, 'column-column': 0.32, 'beam-column': 0.42 }, fixed: { 'beam-slab': steel ? 0.05 : 0.1 } },
    tag: `${floors}层${L.name}`, name: `${era}${L.name}`, theme: look === 'works' ? 'works' : pick(r, ['city', 'city', 'lot'] as const), homes: look === 'homes', min: 0.82, cost: (legs + walls * 1.5) * 80 * (floors > 8 ? 3 : 2),
    tip: walls ? '中间两道剪力墙从底扛到顶，光断柱子它能吊着不下来。墙和柱子一起断。' : floors > 8 ? '先断中间，再断四周，让它往自己脚下坐。' : '底层柱子一断，上面就是一堆积木。动静小点，邻居会记得你。',
  };
}

const KINDS: Kind[] = [
  { weight: 9, from: 0, make: frame },
  { weight: 2.2, from: 0, make: (r, big) => { const k = int(r, 13, 16 + Math.round(big * 3)), s = r.range(1.2, 1.5 + big * 0.2); return { built: bare(() => chimney(k, s)), tag: '烟囱', name: '老烟囱', theme: 'works', topple: true, min: 0.82, cost: 1300, tip: '朝空地那半圈底砖全掏掉，剩下的半圈会替你使劲。' }; } },
  { weight: 1, from: 0, make: (r) => ({ built: scaled(waterTower, r.range(0.94, 1.08)), tag: '水塔', name: '旧水塔', theme: 'works', topple: true, min: 0.82, cost: 900, tip: '朝空地那侧的三条腿，两边先断，正面最后断。' }) },
  { weight: 1.2, from: 0, make: (r, big) => ({ built: scaled(tankFarm, r.range(0.75, 0.9 + big * 0.15)), tag: '储油罐', name: '退役油库', theme: 'plant', min: 0.78, cost: 1800, tip: '罐壁薄得像易拉罐，最下面一圈豁开几块就会自己瘪下去。' }) },
  { weight: 1, from: 2, make: (r, big) => ({ built: scaled(silos, r.range(0.75, 0.95 + big * 0.12)), tag: '筒仓', name: '旧粮库', theme: 'ruin', north: true, min: 0.75, cost: 6200, tip: '筒仓站在一圈支墩上，整排往北歪。把北边的墩子断掉，它自己会往北倒。' }) },
  { weight: 1, from: 3, make: (r, big) => ({ built: scaled(coolingTower, r.range(0.66, 0.85 + big * 0.2)), tag: '冷却塔', name: '停机冷却塔', theme: 'plant', min: 0.84, cost: 5200, tip: '壳子薄，全靠底下一圈人字柱。断掉大半圈，它会拧着坐下来。' }) },
  { weight: 1, from: 3, make: (r, big) => ({ built: scaled(windTurbine, r.range(0.8, 1 + big * 0.12)), tag: '风力机', name: '到寿风机', theme: 'valley', topple: true, min: 0.78, cost: 1200, tip: '塔筒底节朝空地开口，开过半圈它自己会倒。' }) },
  { weight: 1, from: 4, make: (r, big) => ({ built: scaled(viaduct, r.range(0.8, 0.98 + big * 0.1)), tag: '高架桥', name: '废弃匝道桥', theme: 'city', min: 0.78, cost: 4800, tip: '桥墩一起断，桥面才会整条落下来。留一个墩，就得再跑一趟。' }) },
  { weight: 1, from: 5, make: (r, big) => ({ built: scaled(dome, r.range(0.75, 0.95 + big * 0.12)), tag: '穹顶', name: '老体育馆', theme: 'lot', min: 0.84, cost: 4800, tip: '拱顶往外推，全靠柱圈兜着。柱子一圈都断，顶棚自己掉。' }) },
  { weight: 0.9, from: 6, make: (r, big) => ({ built: scaled(tvTower, r.range(0.7, 0.92 + big * 0.12)), tag: '电视塔', name: '停播的发射塔', theme: 'city', topple: true, min: 0.78, cost: 3200, tip: '塔越高，倒得越准，前提是缺口开对了方向。' }) },
  { weight: 0.9, from: 6, make: (r, big) => ({ built: scaled(blastFurnace, r.range(0.75, 0.92 + big * 0.12)), tag: '高炉', name: '熄火高炉', theme: 'plant', min: 0.8, cost: 6400, tip: '炉子坐在八根柱子上，外面那圈钢架是另一套腿，两套都得断。' }) },
  { weight: 1, from: 8, make: (r, big) => ({ built: scaled(twins, r.range(0.72, 0.9 + big * 0.12)), tag: '双子楼', name: '连廊双塔', theme: 'city', min: 0.84, cost: 5400, tip: '两座楼手拉着手。先倒的会拽后倒的，想好谁先走。' }) },
  { weight: 1, from: 10, make: (r, big) => ({ built: scaled(supertall, r.range(0.62, 0.85 + big * 0.2)), tag: '超高层', name: '烂账大厦', theme: 'city', min: 0.84, cost: 8200, tip: '巨柱和核心筒各扛一半。先断里头，后断外头，间隔别太长。' }) },
];

// ───────────── 特殊条件 ─────────────

interface Twist { id: string; name: string; text: string; pay: number; from: number; ok?: (m: Made) => boolean }
const TWISTS: Twist[] = [
  { id: 'night', name: '夜班', text: '白天这条路要通车，只能夜里干。', pay: 1.06, from: 0 },
  { id: 'near', name: '贴邻', text: '邻楼就在隔壁，窗户都能递东西。', pay: 1.25, from: 0 },
  { id: 'rush', name: '赶工', text: '巡查队离得近，警报一响时间很紧。', pay: 1.18, from: 0 },
  { id: 'noblast', name: '禁爆', text: '附近有医院，不许用炸药。', pay: 1.3, from: 0, ok: (m) => m.cost <= 1800 && !/双子|超高/.test(m.tag) },
  { id: 'worn', name: '危房', text: '年久失修，好些构件已经裂了，靠近要当心。', pay: 1.1, from: 0, ok: (m) => m.name.endsWith('楼') },
  { id: 'hard', name: '加固过', text: '前几年做过抗震加固，比看上去硬得多。', pay: 1.22, from: 4 },
];

const ROADS = ['桐油巷', '船厂路', '盐仓街', '南门外', '柳营里', '灯塔路', '煤场街', '新塘村', '北坡道', '鱼市口', '铁轨西', '石桥头', '面粉厂巷', '渡口街', '红星里', '纱厂路'];
const CLIENTS = ['临汐市住建局', '街道拆迁办', '临钢资产处', '城投集团', '业主委员会', '铁路局房产段', '港务局', '法院执行局', '市水务公司', '老厂留守处', '文旅公司', '应急管理局'];
const BRIEFS = ['图纸找不全了，只知道当年盖得挺实在。', '拖了六年，三任负责人都说“下个月拆”。', '这块地已经卖了，买家每天打两个电话来问。', '上一家公司干到一半跑了，留下一地螺栓。', '楼里早就搬空，只剩看门的老头和他的收音机。', '规划要在这里修一座公园，先得把天空腾出来。', '台风季前必须放倒，不能再等。', '周围的人都等着看热闹，记得把警戒线拉好。', '当年剪彩的照片还挂在大厅里，人已经找不到了。', '每年都有人来估价，每年都没有下文。这回签了字。'];
const LOOT = ['没兑的存单', '老式怀表', '一匣铜件', '镀金门牌', '旧邮票册', '成箱的铜线', '落款不清的画', '封着蜡的酒'];

const cache = new Map<string, LevelDef>();
export function endlessLevel(id: string): LevelDef | undefined {
  const hit = cache.get(id);
  if (hit) return hit;
  const m = ID.exec(id);
  if (!m) return undefined;
  const L = generate(id, Number(m[1]), Number(m[2]), parseInt(m[3], 36));
  if (cache.size > 24) cache.delete(cache.keys().next().value!);
  cache.set(id, L);
  return L;
}

const round = (x: number, k: number): number => Math.round(x / k) * k;
const yuan = (n: number): string => `¥${n.toLocaleString('zh-CN')}`;

function generate(id: string, rank: number, grade: number, seed: number): LevelDef {
  const r = new Rng(seed ^ 0x5f3759df), lvl = Math.max(0, rank + [-2, 0, 3][grade]);
  /** 难度 0..1，越往后越接近 1 */
  const hard = clamp(1 - Math.exp(-lvl / 16), 0, 0.97), big = clamp(hard * 0.8 + r.range(-0.1, 0.2), 0, 1);
  const pool = KINDS.filter((k) => lvl >= k.from);
  let t = r.next() * pool.reduce((a, k) => a + k.weight, 0), kind = pool[0];
  for (const k of pool) { t -= k.weight; if (t <= 0) { kind = k; break; } }
  const shape = Math.floor(r.next() * 2 ** 31), make = (): Made => kind.make(new Rng(shape), big), M = make();

  const want = grade === 0 ? (r.next() < 0.3 ? 1 : 0) : grade === 1 ? 1 : 2, twists: Twist[] = [];
  const bag = TWISTS.filter((w) => lvl >= w.from && (!w.ok || w.ok(M)));
  while (twists.length < want && bag.length) twists.push(bag.splice(Math.floor(r.next() * bag.length), 1)[0]);
  const has = (k: string): boolean => twists.some((w) => w.id === k);

  // 主体外廓
  let ex = 0, ez = 0, H = 0;
  for (const m of M.built.bp.members) { const q = m.q ? Math.hypot(m.half.x, m.half.z) : 0; ex = Math.max(ex, Math.abs(m.pos.x) + (q || m.half.x)); ez = Math.max(ez, Math.abs(m.pos.z) + (q || m.half.z)); H = Math.max(H, m.pos.y + m.half.y); }
  const main = M.built.bp.members.length;
  let zone: Zone | undefined;
  if (M.topple) {
    const wide = M.tag === '水塔' ? 4 : 1.5, reach = M.tag === '水塔' ? 0.76 : M.tag === '烟囱' ? 0.58 : 0.53;
    zone = { cx: round(H * reach, 0.5), cz: 0, hx: round(H * reach, 0.5), hz: round(3 + wide + H * 0.12, 0.5) };
  }
  // 邻楼
  const gap = (5 + H * (M.topple ? 0.07 : 0.1) + (1 - hard) * 4) * (has('near') ? 0.62 : 1);
  const near: { x: number; z: number; w: number; d: number; floors: number; h: number; mat: 'brick' | 'panel'; tint: number }[] = [];
  const put = (side: 'w' | 'e' | 'n' | 's'): void => {
    const w = round(r.range(8, 13), 0.5), d = round(r.range(7, 11), 0.5), along = side === 'w' || side === 'e';
    const out = along ? ex + gap + w / 2 : Math.max(ez + gap, zone ? zone.hz + 1.5 : 0) + d / 2, off = along && M.north ? r.range(0.5, 1) * ez : r.range(-0.25, 0.25) * (along ? ez : ex);
    near.push({ x: round(side === 'w' ? -out : side === 'e' ? out : zone ? -Math.abs(off) : off, 0.5), z: round(side === 'n' ? -out : side === 's' ? out : off, 0.5), w, d, floors: int(r, 1, H > 30 ? 4 : 2 + Math.round(hard)), h: 3.1, mat: r.next() < 0.6 ? 'brick' : 'panel', tint: pick(r, [0xc98f6d, 0xb9c7d2, 0xd2a27f, 0xdfe3e0, 0xb98a68, 0xcfa98a]) });
  };
  if (M.north) { put('s'); if (r.next() < 0.3 + hard * 0.5) put('w'); if (r.next() < hard * 0.5) put('e'); }
  else if (M.topple) { put('w'); if (r.next() < 0.5 + hard * 0.5) put('n'); if (r.next() < 0.2 + hard * 0.5) put('s'); } else { put(r.next() < 0.5 ? 'w' : 'e'); if (r.next() < 0.35 + hard * 0.6) put(near[0].x < 0 ? 'e' : 'w'); if (hard > 0.4 && r.next() < 0.5) put('n'); }

  const reachX = Math.max(ex + 11, ...near.map((n) => Math.abs(n.x) + n.w / 2 - 3.5)), reachZ = Math.max(ez + 12, ...near.map((n) => Math.abs(n.z) + n.d / 2 - (n.z < 0 ? 0 : -5)));
  const R = Math.ceil(Math.max(17, reachX, reachZ, zone ? zone.hz + 10 : 0, 17 + H * 0.16));
  const spawn = zone ? { pos: v3(round(R * 0.6, 0.5), 0, R - 3), yaw: 0.6 } : { pos: v3(4, 0, R - 2), yaw: 0.1 };
  const truck = zone ? { pos: v3(round(R * 0.95, 0.5), 0, R - 1), yaw: 0.8 } : { pos: v3(-round(R * 0.45, 0.5), 0, R + 0.5), yaw: -0.4 };

  const alarm = round((85 + H * 0.45 + R) * (1.45 - hard * 0.35) * (has('rush') ? 0.62 : 1), 5);
  const pay = (26000 + main * 52 + H * 260) * (1 + rank * 0.045) * [0.82, 1, 1.45][grade] * twists.reduce((a, w) => a * w.pay, 1), fee = round(pay, 500);
  const cap = round(13 - hard * 6 + (grade === 0 ? 2 : 0), 1) / 100;
  const min = round(clamp(M.min + (grade - 1) * 0.02, 0.7, 0.88), 0.01), goals: Goal[] = [{ type: 'demolish', min, text: `拆除至少 ${Math.round(min * 100)}%` }];
  if (zone) goals.push({ type: 'zone', min: grade === 2 ? 0.6 : 0.5, text: `${grade === 2 ? '六成' : '一半'}以上废墟落在东侧划线区` });
  goals.push({ type: 'neighbor', max: cap, text: `邻楼损坏不超过 ${Math.round(cap * 100)}%` });
  const budget = round(Math.max(400, M.cost * (1.75 - hard * 0.35)), 100);
  if (!has('noblast') && grade > 0 && r.next() < 0.45) goals.push({ type: 'budget', max: budget, text: `耗材预算 ${yuan(budget)} 以内` });
  const tight = round(Math.max(300, M.cost * (goals.some((g) => g.type === 'budget') ? 0.95 : 1.2)), 100), bonus = (k: number): number => round(fee * k, 100);
  const snug = Math.max(0.03, Math.ceil(cap * 50) / 100);
  const extraPool: Goal[] = [
    { type: 'neighbor', max: snug, text: `邻楼损坏不超过 ${Math.round(snug * 100)}%`, reward: bonus(0.12) },
    { type: 'evac', text: `警报后 ${alarm} 秒内回到皮卡`, reward: bonus(0.09) },
    { type: 'demolish', min: 0.92, text: '拆除至少 92%', reward: bonus(0.1) },
    { type: 'budget', max: tight, text: `耗材不超过 ${yuan(tight)}`, reward: bonus(0.09) },
  ];
  if (zone) extraPool.push({ type: 'zone', min: 0.75, text: '七成半以上落在划线区', reward: bonus(0.12) });
  const extras: Goal[] = [];
  while (extras.length < 2) extras.push(extraPool.splice(Math.floor(r.next() * extraPool.length), 1)[0]);

  // 半数工地上有点小外快，藏在邻楼背后或场地角上
  const items: LevelDef['items'] = [];
  if (r.next() < 0.6) {
    const n = near[0], s = Math.sign(n.x) || 1;
    items.push({ id: 'x-loot', name: pick(r, LOOT), value: round((900 + r.next() * 1800) * (1 + rank * 0.03), 10), pos: v3(n.x + s * (n.w / 2 + 0.9), 0.25, n.z + (r.next() < 0.5 ? -1 : 1) * n.d * 0.3), hint: `${s < 0 ? '西' : '东'}侧邻楼背后` });
  }
  const place = `${pick(r, ROADS)}${int(r, 2, 88)}号`, brief = pick(r, BRIEFS), client = pick(r, CLIENTS);
  const deposit = grade === 2 ? round(fee * 0.25, 500) : 0;
  const times = ['morning', 'noon', 'dusk', 'overcast', 'morning', 'noon', 'mist', 'storm'] as const, time = has('night') ? 'night' : pick(r, times);
  const wearSeed = Math.floor(r.next() * 2 ** 31);
  return {
    id, name: `${place}${M.name}`, tag: M.tag, client, theme: M.theme, time, radius: R, homes: M.homes,
    brief: [brief, ...twists.map((w) => w.text)].join(''), tip: M.tip,
    build: () => {
      const b = make().built, B = b.bp;
      near.forEach((n, i) => block(B, { ...n, group: `near${i}` }));
      if (has('hard')) b.targets = Object.fromEntries(Object.entries(b.targets ?? {}).map(([k, v]) => [k, v * 0.72]));
      if (has('worn')) {
        const q = new Rng(wearSeed), wear: Record<number, number> = { ...b.wear };
        B.members.forEach((m, i) => { if (m.group === 'main' && (m.kind === 'column' || m.kind === 'wall' || m.kind === 'infill') && q.next() < 0.14) wear[i] = 0.15 + q.next() * 0.3; });
        b.wear = wear;
      }
      return b;
    },
    fee, scrap: 0.15, alarm, lateFee: round(fee * 0.0032, 10), neighborCost: round(fee * (has('near') ? 1.1 : 0.8), 500),
    goals, extras, zone, items, spawn, truck,
    twists: twists.map((w) => w.name), grade, deposit, ban: has('noblast') ? (['blast'] as ToolId[]) : undefined, tough: round((1 + Math.min(1.5, rank * 0.012)) * (has('hard') ? 1.3 : 1), 0.01),
  };
}
