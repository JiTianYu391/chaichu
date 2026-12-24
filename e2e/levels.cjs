// 每一关的真人打法：全部通过键鼠 / 触屏完成，不调用游戏内部接口改状态。
const { sleep } = require('./driver.cjs');

const near0 = (m) => Math.abs(m.x) < 3;

/** 在无人机视角点构件布药包；power / delay 用面板按钮调 */
async function blast(d, plan, dist = 24) {
  if (d.touch) await d.click('[aria-label="定向爆破"]'); else await d.key('4');
  await sleep(200);
  await d.drone();
  await d.low(dist);
  // 把“每点递增”归零，延时由计划决定
  const set = async (label, cur, want) => { for (let i = 0; i < 80; i++) { const v = await cur(); if (Math.abs(v - want) < 0.02) return; await d.click(`.panel [aria-label="${label}${v > want ? '减小' : '增大'}"]`); } };
  const B = () => d.ev(() => ({ ...window.__game.app.play_.hud.blast }));
  await set('每点递增', async () => (await B()).step, 0);
  let n = 0;
  for (const g of plan) {
    await set('威力', async () => (await B()).power, g.power);
    await set('延时', async () => (await B()).delay, g.delay);
    for (const [id, y] of g.at) {
      for (let k = 0; k < 3; k++) {
        const before = (await d.state()).charges;
        const q = await d.frameMember(id, y);
        if (!q) { console.log('  点不到构件', id); break; }
        await d.tapAt(q.x, q.y); await sleep(90);
        if ((await d.state()).charges > before) { n++; break; }
      }
    }
  }
  if ((await d.state()).charges) { await d.click('.panel .btn:has-text("预览")'); await sleep(300); }
  return n;
}
const detonate = (d) => d.click('#detonate');

const LEVEL = {
  /** 第一人称走进屋里拿铁盒，再用大锤拆 */
  async house(d, o = {}) {
    if (o.walk) {
      const box = await d.ev(() => window.__game.app.play_.s.items[0].body.p);
      const taken = () => d.ev(() => window.__game.app.play_.s.items[0].taken);
      for (let k = 0; k < 3 && !(await taken()); k++) {
        await d.walkTo({ x: 0.2, y: 1, z: 4.2 }, 0.8, 9000);
        await d.walkTo({ x: box.x, y: 1, z: box.z }, 1.5, 9000);
        await d.lookAt(box); await d.key('e'); await sleep(300);
        if (!(await taken())) { await d.key('r'); await sleep(300); }
      }
      console.log('  拿到铁盒', await d.ev(() => window.__game.app.play_.s.items[0].taken));
      await d.key('r'); await sleep(200);
    }
    await d.drone();
    for (let i = 0; i < 30; i++) {
      if ((await d.state()).demolished >= 0.72) break;
      const ws = await d.members({ kind: 'wall', base: true });
      const m = ws[0] ?? (await d.members({ kind: 'infill', base: true }))[0];
      if (!m) break;
      if (!(await d.breakMember(m.id, { ms: 12000 }))) { await sleep(300); }
    }
    await d.settle(6000);
  },
  /** 破碎锤凿断承重最多的柱子 */
  async garage(d) {
    await d.key('2'); await d.drone();
    for (const m of await d.members({ key: true })) await d.breakMember(m.id, { y: 1.2 });
    await d.settle(6000);
    for (let i = 0; i < 10 && (await d.state()).demolished < 0.82; i++) {
      // 先断还连着地基的柱子，再收拾压在废墟上、仍然站着的二层钢架
      const m = (await d.members({ kind: 'column', base: true }))[0] ?? (await d.members({ kind: 'column', loose: true })).filter((c) => c.y > 1.3)[0];
      if (!m) break;
      await d.breakMember(m.id, { loose: true, ms: 9000 }); await d.settle(4000);
    }
  },
  /** 铁球从西侧打柱子，避开东边邻楼 */
  async office(d) {
    await d.key('3'); await d.drone();
    for (let k = 0; k < 14 && (await d.state()).demolished < 0.82; k++) {
      const cs = (await d.members({ kind: 'column', base: true })).filter((c) => c.x < -7 || c.z > 4).sort((a, b) => a.x - b.x);
      const m = cs[0]; if (!m) break;
      const q = await d.frameMember(m.id, 1.7); if (!q) break;
      if (['swing', 'free'].includes((await d.state()).ball)) await d.click('.panel .btn:has-text("收回")');
      await sleep(120);
      await d.tapAt(q.x, q.y); await sleep(200); // 架吊车
      if ((await d.state()).ball !== 'hold') continue;
      const c = { x: (await d.ev(() => innerWidth)) * 0.5, y: (await d.ev(() => innerHeight)) * 0.3 };
      await d.holdAt(c, () => d.ev(() => (window.__game.app.play_.s.sim.ball?.angle ?? 9) > 1.25), 6000);
      await sleep(1800);
      await d.settle(4500);
      const st = await d.state(); console.log(`  第 ${k + 1} 球 拆${(st.demolished * 100).toFixed(0)}% 邻${(st.neighbor * 100).toFixed(1)}%`);
    }
    if ((await d.state()).ball) await d.click('.panel .btn:has-text("收回")').catch(() => undefined);
    await d.settle(6000);
  },
  /** 先断外侧两条东腿，再断正东 */
  async watertower(d) {
    await d.key('2'); await d.drone();
    const legs = (await d.members({ key: true })).sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    for (const m of legs) await d.breakMember(m.id, { y: 1.5 });
    await d.settle(14000);
  },
  /** 东侧底部同时爆出缺口 */
  async chimney(d) {
    const key = await d.members({ key: true });
    const n = await blast(d, [{ power: 2, delay: 0, at: key.map((m) => [m.id, 1.0]) }]);
    console.log('  布点', n);
    await d.shot(`${d.out}chimney-plan.png`);
    await detonate(d);
    await d.settle(20000);
  },
  /** 中间先断、两侧后断，原地坐塌 */
  async highrise(d) {
    const cs = await d.members({ kind: 'column', base: true }), ws = await d.members({ kind: 'wall', base: true });
    const n = await blast(d, [{ power: 3, delay: 0, at: [...cs.filter(near0), ...ws].map((m) => [m.id, 1.2]) }, { power: 3, delay: 0.35, at: cs.filter((m) => !near0(m)).map((m) => [m.id, 1.2]) }]);
    console.log('  布点', n);
    await d.shot(`${d.out}highrise-plan.png`);
    await detonate(d);
    await sleep(2500); await d.shot(`${d.out}highrise-fall.png`);
    await d.settle(30000);
  },
};
module.exports = { LEVEL, blast, detonate };
