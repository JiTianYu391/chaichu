import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { LEVELS } from '../src/levels';
import { dropKernel, initKernel, kernelReady } from '../src/sim/kernel';
import { Simulation } from '../src/sim/simulation';
import { initPhysics } from './helpers';

beforeAll(initPhysics);
afterAll(async () => { await initKernel(); });

/** 起爆后跑一段，把所有刚体的位置收成一串 */
const run = (id: string, ticks: number): number[] => {
  const L = LEVELS.find((l) => l.id === id)!, B = L.build();
  const S = new Simulation(RAPIER, B.bp, { targets: B.targets, fixed: B.fixed, wear: B.wear, tough: L.tough });
  for (const i of B.key) { const m = S.members[i]; S.addCharge(m.piece!, S.piecePos(m.piece!), { x: 0, y: 0, z: 1 }, 3, 0); }
  S.detonate();
  for (let i = 0; i < ticks; i++) S.step();
  return [S.metrics.demolished, ...S.bodies.flatMap((b) => [b.p.x, b.p.y, b.p.z, b.q.w])];
};

describe('承重求解内核', () => {
  it('WASM 版与 JS 版逐位一致，没有 SIMD 的浏览器玩到的是同一个结果', async () => {
    for (const id of ['watertower', 'office', 'silo']) {
      expect(await initKernel()).toBe(true);
      const a = run(id, 90);
      dropKernel(); expect(kernelReady()).toBe(false);
      const b = run(id, 90);
      expect(b).toEqual(a);
    }
  });
});
