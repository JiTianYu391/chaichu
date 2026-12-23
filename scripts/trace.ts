import RAPIER from '@dimforge/rapier3d-compat';
import * as B from '../src/levels/buildings';
import { Simulation } from '../src/sim/simulation';
await RAPIER.init();
const name = process.argv[2] as 'garage';
const n = Number(process.argv[3] ?? 1);
const b = B[name]();
const sc = Number(process.argv[4] ?? 0);
if (sc) { b.targets = { ...b.targets, 'column-ground': sc, 'column-column': sc, 'beam-column': sc * 1.5 }; b.fixed = { ...b.fixed, 'beam-slab': 0.1 }; }
const s = new Simulation(RAPIER, b.bp, { targets: b.targets, fixed: b.fixed });
const cls = new Map<string, { s: number; u: number }>();
for (let i = 0; i < 60; i++) s.step();
for (const J of s.joints) { const c = J.def.cls; const o = cls.get(c) ?? { s: J.def.s, u: 0 }; o.u = Math.max(o.u, J.util); cls.set(c, o); }
for (const [c, o] of cls) console.log(c.padEnd(28), 's=' + o.s.toFixed(3), 'u=' + o.u.toFixed(2));
b.key.slice(0, n).forEach((i) => s.hurt(s.members[i], 2, 'tool'));
const orig = (s as unknown as { evaluate: (x: unknown) => void }).evaluate.bind(s);
(s as unknown as { evaluate: (x: unknown) => void }).evaluate = (sys) => {
  orig(sys);
  if ((sys as { group: string }).group !== 'main') return;
  const m = new Map<string, [number, number]>();
  for (const id of (sys as { jointIds: number[] }).jointIds) { const J = s.joints[id]; if (J && J.util > 1) { const e = m.get(J.def.cls) ?? [0, 0]; e[0]++; e[1] = Math.max(e[1], J.util); m.set(J.def.cls, e); } }
  if (m.size) { const worst = [...s.joints].filter((J) => J.alive).sort((x, y) => y.util - x.util).slice(0, 3).map((J) => { const A = s.members[J.def.a], B = J.def.b >= 0 ? s.members[J.def.b] : null; const pp = (q: any) => q ? `${q.def.kind}${q.id}(${q.def.pos.x.toFixed(1)},${q.def.pos.y.toFixed(1)},${q.def.pos.z.toFixed(1)})` : '地'; return pp(A) + '-' + pp(B) + ' u' + J.util.toFixed(1) + ' h' + J.health.toFixed(2); }); console.log('     ', worst.join(' ; ')); }
  if (m.size) console.log('t', s.tick - 60, [...m].map(([k, v]) => `${k.replace('main:', '')}×${v[0]}(${v[1].toFixed(1)})`).join('  '));
};
for (let i = 0; i < 300; i++) {
  s.step();
  if (i % 20 === 0) {
    const big = s.bodies.filter((x) => x.dynamic).sort((x, y) => y.mass - x.mass)[0];
    if (big) { const up = 1 - 2 * (big.q.x ** 2 + big.q.z ** 2); console.log('  t', i, '最大块', big.pieces.length, '件', (big.mass / 1000).toFixed(0) + 't', 'pos', big.p.x.toFixed(2), big.p.y.toFixed(2), big.p.z.toFixed(2), '倾角', (Math.acos(Math.min(1, up)) * 57.3).toFixed(1), 'bodies', s.bodies.length, '附着', s.members.filter((m) => m.state === 'attached' && m.def.group === 'main').length); }
  }
}
console.log('拆除', (s.metrics.demolished * 100).toFixed(1));
