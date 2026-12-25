import RAPIER from '@dimforge/rapier3d-compat';
import { initKernel } from '../src/sim/kernel';
import type { Built } from '../src/levels/buildings';
import * as B from '../src/levels/buildings';
import * as I from '../src/levels/industry';
import * as R from '../src/levels/ruins';
import { reactor } from '../src/levels/reactor';
import * as K from '../src/levels/skyline';
import * as S from '../src/levels/spans';
import { Simulation } from '../src/sim/simulation';

let ready: Promise<void> | null = null;
export const initPhysics = (): Promise<void> => (ready ??= Promise.all([RAPIER.init(), initKernel()]).then(() => undefined));

export const BUILDINGS: Record<string, () => Built> = {
  小砖房: B.brickHouse, 车库: B.garage, 办公楼: B.office, 水塔: B.waterTower, 烟囱: B.chimney, 高层楼: B.tower,
  烂尾楼: K.unfinished, 塔吊: K.towerCrane, 双子楼: K.twins, 超高层: K.supertall,
  储油罐: I.tankFarm, 龙门吊: I.portCrane, 高炉: I.blastFurnace, 冷却塔: I.coolingTower, 风力机: I.windTurbine, 粮仓: I.silos,
  高架桥: S.viaduct, 穹顶: S.dome, 电视塔: S.tvTower, 斜拉桥: S.cableBridge, 水坝: S.dam,
  火场: R.burntWorks, 危楼: R.quakeBlock, 核电废墟: reactor,
};

export function makeSim(name: string): { sim: Simulation; built: Built } {
  const built = BUILDINGS[name]();
  return { sim: new Simulation(RAPIER, built.bp, { targets: built.targets, fixed: built.fixed, wear: built.wear }), built };
}

export function run(sim: Simulation, secs: number): void {
  for (let i = 0; i < secs * 60; i++) sim.step();
}
