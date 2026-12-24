import { beforeAll, describe, expect, it } from 'vitest';
import type { Simulation } from '../src/sim/simulation';
import { Bot, tools } from './bots';
import { initPhysics } from './helpers';

beforeAll(initPhysics);

const harden = (s: Simulation, k: number): void => { (s as unknown as { tough: number }).tough = k; };

/** 界面上的“炸不断”提示必须和真炸的结果一致 */
describe('药包威力提示', () => {
  for (const [id, kind] of [['highrise', 'column'], ['supertall', 'column'], ['chimney', 'ring'], ['cooling', 'leg']] as const) {
    for (const tough of [1, 1.6, 2.4]) {
      it(`${id} 的 ${kind}，硬度 ${tough}：提示断得了就断，提示断不了就还连着`, () => {
        let strong = 0, weak = 0;
        for (const power of [1, 3, 6, 9]) {
          const b = new Bot(id, tools({ blast: 6 }), 'x');
          const m = b.base(kind)[0], sim = b.s.sim;
          harden(sim, tough);
          sim.addCharge(m.piece, { x: m.def.pos.x, y: 1.2, z: m.def.pos.z }, { x: 0, y: 0, z: 1 }, power, 0);
          const says = sim.weakCharges().size === 1;
          sim.detonate();
          for (let i = 0; i < 3; i++) sim.step();
          // 被切掉一段的构件会变成 split，整根没了是 gone
          const cut = m.state === 'split' || m.state === 'gone';
          expect(cut, `威力 ${power}`).toBe(!says);
          if (says) weak++; else strong++;
        }
        expect(strong + weak).toBe(4);
      });
    }
  }

  it('同一根柱子上两个不够劲的药包加起来能断，提示随之消失', () => {
    const b = new Bot('highrise', tools({ blast: 6 }), 'x'), sim = b.s.sim, m = b.base('column')[0];
    harden(sim, 2.2);
    let p = 1;
    while (sim.blastBite(m, p + 1) < 0.9) p++;
    const put = (y: number): void => { sim.addCharge(m.piece, { x: m.def.pos.x, y, z: m.def.pos.z }, { x: 0, y: 0, z: 1 }, p, 0); };
    put(1);
    expect(sim.weakCharges().size).toBe(1);
    put(1.8);
    expect(sim.weakCharges().size).toBe(0);
    sim.detonate();
    for (let i = 0; i < 3; i++) sim.step();
    expect(m.state === 'split' || m.state === 'gone').toBe(true);
  });
});
