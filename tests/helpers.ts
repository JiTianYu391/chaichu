import RAPIER from '@dimforge/rapier3d-compat';
import type { Built } from '../src/levels/buildings';
import * as B from '../src/levels/buildings';
import { Simulation } from '../src/sim/simulation';

let ready: Promise<void> | null = null;
export const initPhysics = (): Promise<void> => (ready ??= RAPIER.init());

export const BUILDINGS: Record<string, () => Built> = {
  小砖房: B.brickHouse, 车库: B.garage, 办公楼: B.office, 水塔: B.waterTower, 烟囱: B.chimney, 高层楼: B.tower,
};

export function makeSim(name: string): { sim: Simulation; built: Built } {
  const built = BUILDINGS[name]();
  return { sim: new Simulation(RAPIER, built.bp, { targets: built.targets, fixed: built.fixed, wear: built.wear }), built };
}

export function run(sim: Simulation, secs: number): void {
  for (let i = 0; i < secs * 60; i++) sim.step();
}
