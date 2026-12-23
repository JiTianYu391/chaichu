import { beforeAll, describe, expect, it } from 'vitest';
import { G } from '../src/sim/loadSystem';
import { BUILDINGS, initPhysics, makeSim, run } from './helpers';

beforeAll(initPhysics);
const names = Object.keys(BUILDINGS);

describe.each(names)('%s', (name) => {
  it('无人操作静置 60 秒：不掉构件、不超载、不产生活动刚体', () => {
    const { sim } = makeSim(name);
    run(sim, 60);
    expect(sim.members.every((m) => m.state === 'attached' && m.integrity === 1)).toBe(true);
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
    // 倒塌质量远大于直接打掉的那几根
    expect(sim.metrics.demolished).toBeGreaterThan(0.3);
    expect(sim.metrics.demolished).toBeGreaterThan(direct * 5);
    sim.free();
  });
});

describe('局部打穿', () => {
  it('墙上开洞后质量守恒，洞口周围仍承重', () => {
    const { sim } = makeSim('小砖房');
    const wall = sim.members.find((m) => m.def.kind === 'wall' && m.def.half.x > 0.55)!;
    const total = sim.metrics.total;
    const p = { ...wall.def.pos };
    for (let i = 0; i < 40 && wall.state === 'attached'; i++) sim.strike(wall.piece, p, { x: 0, y: 0, z: -1 }, 0.3, 'hammer', 0.35);
    expect(wall.state).toBe('split');
    run(sim, 3);
    const alive = sim.members.filter((m) => m.def.group === 'main' && m.state !== 'split');
    const gone = sim.metrics.demolished * total;
    const kept = alive.filter((m) => m.state === 'attached').reduce((a, m) => a + m.mass, 0);
    expect((gone + kept) / total).toBeCloseTo(1, 2);
    expect(sim.metrics.demolished).toBeLessThan(0.1);
    sim.free();
  });

  it('楼板打洞不影响整栋楼', () => {
    const { sim } = makeSim('办公楼');
    const slab = sim.members.filter((m) => m.def.kind === 'slab')[10];
    for (let i = 0; i < 80 && slab.state === 'attached'; i++) sim.strike(slab.piece, slab.def.pos, { x: 0, y: -1, z: 0 }, 0.4, 'breaker');
    expect(slab.state).toBe('split');
    run(sim, 6);
    expect(sim.metrics.demolished).toBeLessThan(0.05);
    sim.free();
  });
});

describe('定向与性能约束', () => {
  it('烟囱东侧开缺口后向东倾倒', () => {
    const { sim, built } = makeSim('烟囱');
    for (const i of built.key) sim.hurt(sim.members[i], 5, 'tool');
    run(sim, 12);
    let x = 0, z = 0, m = 0;
    for (const k of sim.members) if (k.def.group === 'main' && k.piece.dead < 0) { const p = sim.piecePos(k.piece); x += p.x * k.mass; z += p.z * k.mass; m += k.mass; }
    expect(x / m).toBeGreaterThan(4);
    expect(Math.abs(z / m)).toBeLessThan(3);
    sim.free();
  });

  it('活动刚体数量受上限约束，静止后全部休眠', () => {
    const { sim, built } = makeSim('办公楼');
    sim.maxAwake = 90;
    for (const i of built.key) sim.hurt(sim.members[i], 5, 'tool');
    let peak = 0;
    for (let i = 0; i < 1500; i++) { sim.step(); peak = Math.max(peak, sim.metrics.awake); }
    // 主体自身解体产生的连通块可略超预算，但不允许无限增长
    expect(peak).toBeLessThan(90 * 1.8);
    expect(sim.metrics.awake).toBeLessThan(6);
    sim.free();
  });

  it('同样的操作得到同样的结果（可复现）', () => {
    const go = (): string => {
      const { sim, built } = makeSim('车库');
      for (const i of built.key) sim.hurt(sim.members[i], 5, 'tool');
      run(sim, 5);
      const r = `${sim.metrics.demolished.toFixed(9)}|${sim.bodies.length}|${sim.bodies.map((b) => b.p.x.toFixed(6)).join()}`;
      sim.free();
      return r;
    };
    expect(go()).toBe(go());
  });
});
