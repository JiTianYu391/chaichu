import { beforeAll, describe, expect, it } from 'vitest';
import { G } from '../../src/sim/loadSystem';
import { initPhysics, makeSim, run } from '../helpers';

/** 每栋楼都要通过的四项承重验收 */
export function structureSuite(name: string): void {
  beforeAll(initPhysics);
  describe(name, () => {
  it('无人操作静置 60 秒：不掉构件、不超载、不产生活动刚体', () => {
    const { sim, built } = makeSim(name);
    run(sim, 60);
    expect(sim.members.every((m) => m.state === 'attached' && m.integrity === 1 - (built.wear?.[m.id] ?? 0))).toBe(true);
    expect(sim.joints.every((j) => j.alive)).toBe(true);
    expect(sim.metrics.demolished).toBe(0);
    expect(sim.metrics.awake).toBe(0);
    for (const s of sim.systems) expect(s.load!.converged).toBe(true);
    // 真的算过承重：利用率非零且留有余量
    const max = Math.max(...sim.joints.map((j) => j.util));
    expect(max).toBeGreaterThan(0.1);
    expect(max).toBeLessThan(0.75);
    sim.free();
  });

  it('地基反力等于总重量（力平衡）', () => {
    const { sim } = makeSim(name);
    run(sim, 2);
    for (const s of sim.systems) {
      s.load!.solve(1e-8);
      s.load!.restart();
      s.load!.solve(1e-8);
      const w = s.ids.reduce((a, i) => a + sim.members[i].mass * G, 0);
      expect(s.load!.groundReaction() / w).toBeCloseTo(1, 4);
    }
    sim.free();
  });

  it('打断次要构件：主体不倒', () => {
    const { sim, built } = makeSim(name);
    for (const i of built.minor) sim.hurt(sim.members[i], 5, 'tool');
    run(sim, 12);
    expect(sim.metrics.demolished).toBeLessThan(0.1);
    expect(sim.metrics.standing).toBeGreaterThan(sim.height0 * 0.9);
    sim.free();
  });

  it('打断关键承重构件：荷载重新分配后连锁倒塌', () => {
    const { sim, built } = makeSim(name);
    const direct = built.key.reduce((a, i) => a + sim.members[i].mass, 0) / sim.metrics.total;
    for (const i of built.key) sim.hurt(sim.members[i], 5, 'tool');
    run(sim, 16);
    // 连带倒塌的质量至少是直接打掉部分的 3 倍，且占整栋楼三成以上
    expect(sim.metrics.demolished).toBeGreaterThan(0.3);
    expect(sim.metrics.demolished - direct).toBeGreaterThan(direct * 3);
    sim.free();
  });
  });
}
