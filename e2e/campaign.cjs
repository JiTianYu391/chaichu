// 第二章以后的 18 份合同：用真实键鼠逐关打一遍，验证布点、铺满、起爆、收尾、走回皮卡和结算都能走通。
// 用法：npm run build && node e2e/campaign.cjs [关卡 id…]；不写 id 就全部打。
// 每关开始前把存档设成“前面都已完成、装备满级”，关内只用键鼠操作。
const fs = require('fs');
const { Driver, sleep } = require('./driver.cjs');
const { blast, detonate } = require('./levels.cjs');

const near = (m) => Math.hypot(m.x, m.z);
const col = { kind: 'column', base: true }, wall = { kind: 'wall', base: true }, tank = { kind: 'tank', base: true }, leg = { kind: 'leg', base: true }, ring = { kind: 'ring', base: true };
/** pre：逐个点的构件；fill：点一个样板后按 F 铺满同层；left：没倒干净时用破碎锤收尾的构件 */
const PLAN = {
  unfinished: { pre: [col, (m) => near(m) < 6], fill: [[col, 0.4]], power: 3, left: [col], goal: 0.86 },
  crane: { key: true, power: 3, y: 1.6, left: [leg], goal: 0.86 },
  twins: { fill: [[col, 0]], power: 3, left: [col], goal: 0.86 },
  supertall: { fill: [[wall, 0], [col, 0.25]], power: 3, left: [col, wall], goal: 0.86 },
  tanks: { fill: [[tank, 0], [col, 0]], power: 4, left: [tank, col], goal: 0.87 },
  gantry: { key: true, power: 4, y: 2, left: [leg], goal: 0.87 },
  furnace: { fill: [[col, 0], [tank, 0.5]], power: 4, left: [col, tank], goal: 0.86 },
  cooling: { fill: [[leg, 0]], power: 4, left: [leg], goal: 0.87 },
  turbine: { key: true, power: 2, y: 1.2, left: [], goal: 0.86 },
  viaduct: { fill: [[col, 0]], power: 4, y: 1.6, left: [col], goal: 0.82 },
  dome: { fill: [[col, 0]], power: 3, left: [col], goal: 0.86 },
  tvtower: { key: true, power: 4, y: 1.4, left: [], goal: 0.86 },
  cablebridge: { fill: [[col, 0]], power: 4, y: 1.6, left: [col], goal: 0.77 },
  dam: { fill: [[wall, 0]], power: 4, y: 1.8, left: [wall], goal: 0.77 },
  silo: { pre: [ring, (m) => m.z < 1], power: 3, y: 1.4, left: [ring, wall], goal: 0.86 },
  burnt: { fill: [[col, 0]], power: 3, y: 1.4, left: [col], goal: 0.87 },
  quake: { fill: [[col, 0]], power: 3, left: [col], goal: 0.86 },
  // 随机合同：x0 稳当活、x1 正经活、x2 硬骨头，打法现场判断
  x0: 'any', x1: 'any', x2: 'any',
  reactor: { pre: [col, (m) => near({ x: m.x, z: m.z + 12 }) > 11 && m.x > 22], fill: [[col, 0.6], [wall, 0.6]], power: 4, y: 1.5, left: [col, wall], goal: 0.72 },
};

async function play(d, id) {
  let P = PLAN[id];
  if (P === 'any') {
    const L = await d.ev(() => { const l = window.__game.app.play_.s.level; return { id: l.id, name: l.name, tag: l.tag, zone: !!l.zone, goal: l.goals[0].min, ban: l.ban ?? [] }; });
    console.log(`  ${L.id} ${L.name}（${L.tag}）`);
    const kinds = []; for (const k of [col, wall, leg, ring, tank]) if ((await d.members(k)).length) kinds.push(k);
    P = L.ban.length ? { left: kinds, goal: L.goal + 0.01 } : L.zone ? { key: true, power: 4, left: [], goal: 0 } : { fill: kinds.map((k) => [k, 0]), power: 4, left: kinds, goal: L.goal + 0.01 };
  }
  const y = P.y ?? 1.2;
  const pre = P.key ? await d.members({ key: true }) : P.pre ? (await d.members(P.pre[0])).filter(P.pre[1]) : [];
  const dist = Math.max(24, (await d.ev(() => window.__game.app.play_.s.level.radius ?? 14)) * 1.15);
  let n = !P.power ? 0 : await blast(d, [{ power: P.power, delay: 0, at: pre.map((m) => [m.id, y]) }], dist);
  const put = () => d.state().then((s) => s.charges);
  for (const [kind, delay] of P.fill ?? []) {
    const ms = (await d.members(kind)).sort((a, b) => near(b) - near(a)), before = await put();
    for (const m of ms.slice(0, 12)) {
      // 用面板把威力和延时调到计划值，再点一个样板
      await blast(d, [{ power: P.power, delay, at: [[m.id, y]] }], dist);
      if ((await put()) > before) break;
    }
    if (d.touch) await d.click('#fill'); else await d.key('f');
    await sleep(200);
  }
  n = await put();
  console.log(`  ${id} 布点 ${n}`);
  if (n) { await detonate(d); await sleep(2500); await d.shot(`${d.out}${id}-fall.png`); await d.settle(60000); }
  await d.key('2');
  for (let i = 0; i < 25 && (await d.state()).demolished < P.goal; i++) {
    // 先断还连着地基的，再收拾脱落了却仍然立着的
    let left = []; for (const k of P.left) left.push(...(await d.members(k)));
    if (!left.length) for (const k of P.left) left.push(...(await d.members({ kind: k.kind, loose: true })).filter((m) => m.y > 1.3));
    if (!left.length) break;
    await d.breakMember(left[i % left.length].id, { y, ms: 12000, loose: true });
    await d.settle(4000);
  }
}

(async () => {
  const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PLAN);
  const out = 'artifacts/campaign/'; fs.mkdirSync(out, { recursive: true });
  const { serve } = await import('./serve.mjs');
  const srv = await serve();
  const T0 = Date.now(), t = () => `[${((Date.now() - T0) / 1000).toFixed(0)}s]`, bad = [];
  const d = await Driver.open(srv.url, { width: 1100, height: 640, quality: 'low', scale: 0.5 });
  d.out = out;
  await d.click('#start');
  for (const id of ids) {
    await d.ev((all) => { const s = window.__game.app.store.data; for (const i of all) s.levels[i] ??= { plays: 1, stars: 1, bestNet: 1, bestPercent: 0.8, bestTime: 0 }; for (const k of Object.keys(s.tools)) s.tools[k] = 6; s.money = Math.max(s.money, 500000); }, ['house', 'garage', 'office', 'watertower', 'chimney', 'highrise', ...Object.keys(PLAN)]);
    let r;
    for (let k = 1; k <= 2; k++) {
      await d.startLevel(id);
      await play(d, id);
      const st = await d.state();
      await d.shot(`${out}${id}.png`);
      r = await d.finish();
      await d.shot(`${out}${id}-end.png`);
      console.log(t(), id, `第 ${k} 次`, r.verdict, `${r.stars} 星`, r.net, `拆 ${(st.demolished * 100).toFixed(0)}% 邻 ${(st.neighbor * 100).toFixed(1)}%`, (r.goals ?? []).join(' | '));
      await d.click('#home'); await sleep(200);
      if (r.stars > 0) break;
    }
    if (!r.stars) bad.push(id);
  }
  if (d.errors.length) { console.log(d.errors.slice(0, 5)); bad.push('脚本错误'); }
  console.log(t(), bad.length ? '没通过：' + bad.join('、') : '全部通过');
  await d.close(); srv.close();
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
