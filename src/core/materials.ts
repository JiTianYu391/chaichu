/**
 * 材料表。数值按“构件外包盒的等效值”给出：例如型钢是空心截面，
 * 密度和强度都按实心外包盒折算，因此看起来比钢材本身小。
 */
export type MatId = 'brick' | 'concrete' | 'steel' | 'wood' | 'glass' | 'tile' | 'panel';

export interface Material {
  id: MatId;
  name: string;
  /** kg/m³（等效） */
  density: number;
  /** 弹性模量 Pa（等效） */
  E: number;
  /** 抗压 / 抗拉 / 抗剪强度 Pa（等效） */
  fc: number;
  ft: number;
  fv: number;
  /** 工具每点伤害所除的韧性，越大越难砸 */
  toughness: number;
  /** 质量中可回收钢材的占比 */
  steelRatio: number;
  color: number;
}

export const MATERIALS: Record<MatId, Material> = {
  brick:    { id: 'brick',    name: '砖砌体',   density: 1800, E: 4e9,  fc: 5e6,  ft: 0.5e6, fv: 0.7e6, toughness: 1.0, steelRatio: 0,    color: 0xc8694a },
  concrete: { id: 'concrete', name: '钢筋混凝土', density: 2400, E: 25e9, fc: 22e6, ft: 5e6,   fv: 5e6,   toughness: 2.4, steelRatio: 0.035, color: 0xb9bcc0 },
  steel:    { id: 'steel',    name: '型钢',     density: 1300, E: 40e9, fc: 34e6, ft: 34e6,  fv: 20e6,  toughness: 3.6, steelRatio: 1,    color: 0x4f7ea8 },
  wood:     { id: 'wood',     name: '木材',     density: 600,  E: 10e9, fc: 14e6, ft: 9e6,   fv: 3e6,   toughness: 0.6, steelRatio: 0,    color: 0xc39a63 },
  glass:    { id: 'glass',    name: '玻璃幕墙',  density: 500,  E: 8e9,  fc: 6e6,  ft: 0.8e6, fv: 0.8e6, toughness: 0.25, steelRatio: 0.05, color: 0x86c5d8 },
  tile:     { id: 'tile',     name: '屋面瓦板',  density: 900,  E: 6e9,  fc: 7e6,  ft: 2e6,   fv: 2e6,   toughness: 0.5, steelRatio: 0,    color: 0x8c4b3f },
  panel:    { id: 'panel',    name: '轻质隔墙',  density: 900,  E: 3e9,  fc: 4e6,  ft: 0.6e6, fv: 0.6e6, toughness: 0.5, steelRatio: 0.01, color: 0xe6dcc6 },
};
