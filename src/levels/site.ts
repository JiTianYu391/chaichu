import { Rng } from '../core/math';
import type { LevelDef, Theme } from './index';

/** 场边道具。hx/hz 为 0 的可以走过去（小件），其余是实心的 */
export type SiteKind = 'cabin' | 'container' | 'skip' | 'mixer' | 'spool' | 'drums' | 'toilet' | 'tower' | 'bricks' | 'cement' | 'pipes' | 'sand' | 'generator' | 'car' | 'van' | 'haystack' | 'well' | 'woodpile';
export interface SiteProp { kind: SiteKind; x: number; z: number; ry: number; hx: number; hz: number; tint: number; s: number }

const SIZE: Record<SiteKind, [number, number]> = {
  cabin: [2.8, 1.3], container: [3.05, 1.25], skip: [1.9, 0.95], mixer: [0.9, 0.6], spool: [0.6, 0.6], drums: [0.9, 0.6], toilet: [0.6, 0.6], tower: [0.9, 1.3],
  bricks: [0.6, 0.6], cement: [0.65, 0.5], pipes: [0.7, 2.1], sand: [1.7, 1.7], generator: [1.2, 0.55], car: [0.95, 2.25], van: [1.0, 2.5], haystack: [1.4, 1.4], well: [0.8, 0.8], woodpile: [1.2, 0.5],
};
const SET: Record<Theme, SiteKind[]> = {
  village: ['haystack', 'woodpile', 'well', 'bricks', 'sand', 'woodpile', 'drums'],
  lot: ['cabin', 'skip', 'spool', 'drums', 'bricks', 'cement', 'toilet', 'car', 'pipes'],
  city: ['cabin', 'container', 'toilet', 'mixer', 'bricks', 'cement', 'tower', 'sand', 'skip', 'pipes', 'generator', 'spool'],
  works: ['cabin', 'container', 'drums', 'pipes', 'spool', 'sand', 'generator', 'skip', 'bricks', 'tower'],
  port: ['container', 'container', 'container', 'cabin', 'drums', 'spool', 'generator', 'pipes', 'container'],
  plant: ['cabin', 'container', 'pipes', 'drums', 'tower', 'generator', 'spool', 'sand', 'skip'],
  ruin: ['container', 'generator', 'tower', 'drums', 'sand', 'cement', 'toilet', 'cabin'],
  valley: ['cabin', 'container', 'pipes', 'generator', 'cement', 'sand', 'tower', 'spool'],
};
const PAINT = [0x2f6d9c, 0xa3472c, 0x4c7a56, 0xb98a35, 0x7d8388];

/** 海：岸壁位置 x，水面低于码头 1.7 米，海床在 8 米深 */
export const SEA_LEVEL = -1.7, SEA_BED = -8;
export const quayOf = (level: Pick<LevelDef, 'water'>): number | null => (level.water?.sea ? level.water.cx - level.water.hx : null);

/** 场地尺寸：R 建筑空场半径，HX 围挡半宽，back 后围挡 z，road 门前道路中线 z */
export interface Layout { R: number; HX: number; back: number; road: number }
export function layoutOf(level: Pick<LevelDef, 'radius'>): Layout {
  const R = level.radius ?? 14;
  return { R, HX: R + 9.5, back: -R - 5.5, road: Math.max(27, R + 9) };
}

/** 沿场地左、右、后三边排开；种子固定，画面与碰撞用同一份布局 */
export function siteProps(level: LevelDef): SiteProp[] {
  const r = new Rng([...level.id].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5));
  const { R, HX, road } = layoutOf(level), out: SiteProp[] = [];
  const free = (x: number, z: number, pad: number): boolean => {
    if (Math.hypot(x - level.truck.pos.x, z - level.truck.pos.z) < 6 + pad || Math.hypot(x - level.spawn.pos.x, z - level.spawn.pos.z) < 3.5 + pad) return false;
    if (level.zone && Math.abs(x - level.zone.cx) < level.zone.hx + 1 + pad && Math.abs(z - level.zone.cz) < level.zone.hz + 1 + pad) return false;
    if (level.mounds?.some((m) => ((x - m.x) / (m.rx + pad + 1)) ** 2 + ((z - m.z) / (m.rz + pad + 1)) ** 2 < 1)) return false;
    const w = level.water;
    if (w && Math.abs(x - w.cx) < w.hx + 1.5 + pad && Math.abs(z - w.cz) < w.hz + 1.5 + pad) return false;
    return !out.some((o) => Math.hypot(o.x - x, o.z - z) < Math.max(o.hx, o.hz) + pad + 0.6);
  };
  // 三条边上的候选位
  const line: { x: number; z: number; ry: number }[] = [];
  for (let z = road - 11; z > -R - 3; z -= 1.5) line.push({ x: -HX + 2.4, z, ry: Math.PI / 2 }, { x: HX - 2.4, z, ry: -Math.PI / 2 });
  for (let x = -HX + 5; x < HX - 4; x += 1.5) line.push({ x, z: -R - 3.6, ry: 0 });
  let at = Math.floor(r.range(0, 6));
  for (const kind of SET[level.theme]) {
    const [hx, hz] = SIZE[kind], pad = Math.max(hx, hz);
    for (let k = 0; k < line.length; k++) {
      const p = line[(at + k * 5) % line.length];
      if (!free(p.x, p.z, pad)) continue;
      const long = hx >= hz; // 长边贴着围挡
      out.push({ kind, x: p.x, z: p.z, ry: p.ry + (long ? 0 : Math.PI / 2) + r.range(-0.05, 0.05), hx, hz, tint: PAINT[Math.floor(r.range(0, PAINT.length))], s: r.next() });
      at = (at + k * 5 + 3) % line.length;
      break;
    }
  }
  return out;
}
