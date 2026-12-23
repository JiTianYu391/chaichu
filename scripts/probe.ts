import RAPIER from '@dimforge/rapier3d-compat';
import * as B from '../src/levels/buildings';
import { Simulation } from '../src/sim/simulation';
await RAPIER.init();
const all = { brickHouse: B.brickHouse, garage: B.garage, office: B.office, waterTower: B.waterTower, chimney: B.chimney, tower: B.tower };
const only = process.argv[2];
const brief = process.argv[3] === 'brief';
for (const [name, fn] of Object.entries(all)) {
  if (only && only !== name) continue;
  const run = (label: string, act: (s: Simulation, b: B.Built) => void, secs: number) => {
    const b = fn();
    const s = new Simulation(RAPIER, b.bp, { targets: b.targets, fixed: b.fixed });
    for (let i = 0; i < 120; i++) s.step();
    act(s, b);
    const t = performance.now();
    let mx = 0, maxAwake = 0, first = -1, last = 0;
    for (let i = 0; i < secs * 60; i++) { const a = performance.now(); s.step(); mx = Math.max(mx, performance.now() - a); maxAwake = Math.max(maxAwake, s.metrics.awake); if (s.metrics.demolished > 0.1 && first < 0) first = i / 60; if (!s.quiet) last = i / 60; }
    const drift = (() => { let x = 0, z = 0, M = 0; for (const m of s.members) if (m.def.group === 'main' && m.state !== 'attached' && m.piece.dead < 0) { const p = s.piecePos(m.piece); x += p.x * m.mass; z += p.z * m.mass; M += m.mass; } return M ? `重心偏移(${(x / M).toFixed(1)},${(z / M).toFixed(1)})` : ''; })();
    const nb = s.systems.filter((q) => q.group !== 'main').map((q) => { let d = 0, t = 0; for (const m of s.members) if (m.def.group === q.group) { t += m.mass; d += m.mass * (m.state === 'attached' ? 1 - m.integrity : 1); } return `${q.group}:${(d / t * 100).toFixed(0)}`; }).join(' ');
    const tot = performance.now() - t;
    if (brief) console.log(`${name.padEnd(11)} ${label.padEnd(6)} 拆=${(s.metrics.demolished * 100).toFixed(0)}% 高=${s.metrics.standing.toFixed(1)} aw=${maxAwake} avg=${(tot / secs / 60).toFixed(1)} t10=${first.toFixed(1)} 静@${last.toFixed(1)} ${drift} ${nb}`);
    else console.log(`${name.padEnd(11)} ${label.padEnd(7)} 构件${s.members.length} 连接${s.joints.length} peakU=${s.peakUtil.toFixed(2)} 拆除=${(s.metrics.demolished * 100).toFixed(1)}% 邻损=${(s.metrics.neighborDamage * 100).toFixed(1)}% 残高=${s.metrics.standing.toFixed(1)}/${s.height0.toFixed(1)} bodies=${s.metrics.bodies} maxAwake=${maxAwake} avg=${(tot / secs / 60).toFixed(2)}ms max=${mx.toFixed(1)}ms t10%=${first.toFixed(1)}s 静止@${last.toFixed(1)}s ${drift} ${nb} it=${s.systems.map((x) => x.load?.lastIterations).join('/')}`);
    s.free();
  };
  if (!brief) run('静置', () => {}, 5);
  run('次要', (s, b) => b.minor.forEach((i) => s.hurt(s.members[i], 2, 'tool')), 10);
  for (const n of [1, 2, 3]) if (n < 3 || fn().key.length > 2) run('关键x' + n, (s, b) => b.key.slice(0, n).forEach((i) => s.hurt(s.members[i], 2, 'tool')), 10);
  run('关键全', (s, b) => b.key.forEach((i) => s.hurt(s.members[i], 2, 'tool')), 12);
}
