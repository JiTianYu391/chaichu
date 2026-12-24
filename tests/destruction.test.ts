import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, makeSim, run } from './helpers';

beforeAll(initPhysics);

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
    sim.maxAwake = 120;
    for (const i of built.key) sim.hurt(sim.members[i], 5, 'tool');
    let peak = 0;
    for (let i = 0; i < 1500; i++) { sim.step(); peak = Math.max(peak, sim.metrics.awake); }
    // 主体自身解体产生的连通块可略超预算，但不允许无限增长
    expect(peak).toBeLessThan(120 * 1.8);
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
