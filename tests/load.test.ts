import { describe, expect, it } from 'vitest';
import { type V3, tangents, v3 } from '../src/core/math';
import { G, LoadSystem, type LoadJoint, type LoadNode } from '../src/sim/loadSystem';

const node = (x: number, y: number, z: number, mass: number): LoadNode => ({ pos: v3(x, y, z), mass, ext: v3() });
function joint(a: number, b: number, p: V3, n: V3, o: Partial<LoadJoint> = {}): LoadJoint {
  const [t1, t2] = tangents(n);
  return { a, b, p, n, t1, t2, w: 0.4, h: 0.4, E: 25e9, fc: 20e6, ft: 4e6, fv: 4e6, eff: 1, L: 3, k: 1, bend: 1, ...o };
}

describe('承重求解器', () => {
  it('单柱：基底轴力等于自重，方向为受压', () => {
    const s = new LoadSystem([node(0, 1.5, 0, 1000)], [joint(0, -1, v3(0, 0, 0), v3(0, -1, 0))]);
    s.solve(1e-10);
    const r = s.stress(0);
    expect(r.N).toBeCloseTo(-1000 * G, 0);
    expect(r.mode).toBe('compression');
    expect(r.V).toBeLessThan(1);
  });

  it('叠柱：下层连接承担上方全部重量', () => {
    const s = new LoadSystem(
      [node(0, 1.5, 0, 1000), node(0, 4.5, 0, 700), node(0, 7.5, 0, 300)],
      [joint(0, -1, v3(0, 0, 0), v3(0, -1, 0)), joint(0, 1, v3(0, 3, 0), v3(0, 1, 0)), joint(1, 2, v3(0, 6, 0), v3(0, 1, 0))],
    );
    s.solve(1e-10);
    expect(-s.stress(0).N).toBeCloseTo(2000 * G, -1);
    expect(-s.stress(1).N).toBeCloseTo(1000 * G, -1);
    expect(-s.stress(2).N).toBeCloseTo(300 * G, -1);
  });

  it('悬臂梁：根部弯矩 = 重量 × 力臂', () => {
    const s = new LoadSystem([node(1, 3, 0, 500)], [joint(0, -1, v3(0, 3, 0), v3(-1, 0, 0))]);
    s.solve(1e-10);
    const r = s.stress(0);
    expect(r.M).toBeCloseTo(500 * G * 1, -1);
    expect(r.V).toBeCloseTo(500 * G, -1);
    expect(r.mode).toBe('tension');
  });

  it('门架：两柱平分横梁重量；一侧截面削弱后荷载转移到另一侧', () => {
    const nodes = [node(-2, 1.5, 0, 100), node(2, 1.5, 0, 100), node(0, 3.2, 0, 4000)];
    const js = [
      joint(0, -1, v3(-2, 0, 0), v3(0, -1, 0)), joint(1, -1, v3(2, 0, 0), v3(0, -1, 0)),
      joint(0, 2, v3(-2, 3, 0), v3(0, 1, 0), { bend: 0.01 }), joint(1, 2, v3(2, 3, 0), v3(0, 1, 0), { bend: 0.01 }),
    ];
    const s = new LoadSystem(nodes, js);
    s.solve(1e-10);
    expect(s.stress(2).N / s.stress(3).N).toBeCloseTo(1, 3);
    expect(s.stress(0).N + s.stress(1).N).toBeCloseTo(-4200 * G, -1);
    const u0 = s.stress(0).util;
    js[0].eff = 0.3;
    s.refreshStiffness();
    s.solve(1e-10);
    expect(s.stress(0).util).toBeGreaterThan(u0 * 2);
    expect(s.stress(0).N + s.stress(1).N).toBeCloseTo(-4200 * G, -1);
  });

  it('偏心外荷载会让一侧受拉', () => {
    const n = node(0, 1.5, 0, 100);
    n.ext = v3(20000, 0, 0);
    const s = new LoadSystem([n], [joint(0, -1, v3(0, 0, 0), v3(0, -1, 0))]);
    s.solve(1e-10);
    expect(s.stress(0).M).toBeCloseTo(30000, -2);
    expect(s.stress(0).mode).toBe('tension');
  });

  it('分帧迭代与一次求解结果一致', () => {
    const mk = (): LoadSystem => new LoadSystem(
      Array.from({ length: 12 }, (_, i) => node(0, 1.5 + 3 * i, 0, 500)),
      Array.from({ length: 12 }, (_, i) => (i === 0 ? joint(0, -1, v3(), v3(0, -1, 0)) : joint(i - 1, i, v3(0, 3 * i, 0), v3(0, 1, 0)))),
    );
    const a = mk(), b = mk();
    a.solve(1e-9);
    let n = 0;
    while (!b.iterate(3, 1e-9)) expect(++n).toBeLessThan(500);
    expect(b.stress(0).N).toBeCloseTo(a.stress(0).N, 0);
  });
});
