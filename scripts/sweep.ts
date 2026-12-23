import RAPIER from '@dimforge/rapier3d-compat';
import * as B from '../src/levels/buildings';
import { Simulation } from '../src/sim/simulation';
await RAPIER.init();
const name = process.argv[2] as 'garage';
const secs = Number(process.argv[3] ?? 7);
const all: [number, number, number][] = [[0.25, 0.3, 0.05], [0.25, 0.4, 0.1], [0.2, 0.3, 0.1], [0.15, 0.2, 0.05], [0.15, 0.25, 0.1], [0.35, 0.45, 0.1]];
const only = process.argv[4];
const sets = only ? [all[Number(only)]] : all;
for (const [c, bc, bs] of sets) {
  const row: string[] = [];
  for (const n of [1, 2]) {
    const b = B[name]();
    if (n > b.key.length) continue;
    const s = new Simulation(RAPIER, b.bp, { targets: { ...b.targets, 'column-ground': c, 'column-column': c, 'beam-column': bc, 'slab-wall': 0.12 }, fixed: { ...b.fixed, 'beam-slab': bs } });
    b.key.slice(0, n).forEach((i) => s.hurt(s.members[i], 2, 'tool'));
    let f = -1;
    for (let i = 0; i < secs * 60; i++) { s.step(); if (f < 0 && s.metrics.demolished > 0.1) f = i / 60; }
    row.push(`x${n}: ${(s.metrics.demolished * 100).toFixed(0)}% h${s.metrics.standing.toFixed(0)} t${f.toFixed(1)}`);
    s.free();
  }
  console.log(name, `col${c} bc${bc} 板座s=${bs}`, row.join(' | '));
}
