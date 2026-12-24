// 完整流程验收：从零开始，用真实键鼠操作打完 6 关，中途只用赚到的钱买装备。
// 用法：npm run build && node e2e/career.cjs [截图目录]
const fs = require('fs');
const { Driver, sleep } = require('./driver.cjs');
const { LEVEL } = require('./levels.cjs');

const ok = (c, m) => { if (!c) throw new Error('验收失败：' + m); console.log('✔ ' + m); };

(async () => {
  const out = (process.argv[2] ?? 'artifacts/career') + '/';
  fs.mkdirSync(out, { recursive: true });
  const { serve } = await import('./serve.mjs');
  const srv = await serve();
  const T0 = Date.now(), t = () => `[${((Date.now() - T0) / 1000).toFixed(0)}s]`;
  const d = await Driver.open(srv.url, { width: 1100, height: 640, quality: 'low', scale: 0.5 });
  d.out = out;
  await d.click('#start'); await sleep(300);
  let s = await d.save();
  ok(s.money === 0 && Object.keys(s.levels).length === 0, '新存档从 ¥0 开始');

  const buy = async (id, times = 1) => {
    await d.click('#tab-shop');
    for (let i = 0; i < times; i++) {
      const m = (await d.save()).money;
      const b = await d.p.$(`#buy-${id}:not([disabled])`);
      if (!b) { console.log(`  买不起 ${id}（¥${m}）`); return; }
      await d.click(`#buy-${id}`); await sleep(120);
      const n = await d.save(); console.log(`  买 ${id} → ${n.tools[id]} 级，¥${m} → ¥${n.money}`);
    }
  };
  const run = async (id, o) => {
    for (let tries = 1; tries <= 3; tries++) {
      await d.startLevel(id);
      await LEVEL[id](d, o);
      const st = await d.state();
      await d.shot(`${out}${id}.png`);
      const r = await d.finish();
      await sleep(300); await d.shot(`${out}${id}-end.png`);
      s = await d.save();
      console.log(t(), id, `第 ${tries} 次`, r.verdict, `${r.stars} 星`, r.net, `工具 ${st.used.join('+')}`, `余额 ¥${s.money}`);
      if (r.stars > 0) { ok(s.levels[id].stars === r.stars && s.lastSettlement.levelId === id, `${id} 通关并已存档`); return r; }
      await d.click('#home'); await sleep(200);
    }
    ok(false, `${id} 三次都没通过`);
  };
  const home = async () => { await d.click('#home'); await sleep(250); };

  await run('house', { walk: true });
  // 回放：换机位、拖进度、返回
  await d.click('#replay'); await d.p.waitForSelector('.replaybar'); await sleep(900);
  await d.click('#ang-side'); await sleep(500); await d.shot(out + 'replay.png');
  await d.click('#replay-close'); ok(await d.p.$('#verdict'), '回放换机位后能回到结算页');
  // 刷新：奖励不重复发放
  const before = await d.save();
  await d.goto(); s = await d.save();
  ok(s.money === before.money && s.levels.house.stars === before.levels.house.stars && s.settledRuns.length === 1, `刷新后进度还在且没有重复入账（¥${s.money}）`);
  await d.click('#start'); await sleep(200);
  await buy('breaker');
  await run('garage'); await home();
  await buy('ball', 2);
  await run('office'); await home();
  await buy('blast');
  await run('watertower'); await home();
  await buy('blast', 1);
  await run('chimney'); await home();
  await buy('blast', 1);
  await run('highrise'); await home();
  s = await d.save();
  ok(['house', 'garage', 'office', 'watertower', 'chimney', 'highrise'].every((k) => s.levels[k].stars > 0), '6 关全部通关');
  await d.shot(out + 'ending.png');
  await buy('dozer');

  // 导出 → 重置 → 导入，数据一致
  await d.click('#to-menu'); await d.click('#settings');
  const [dl] = await Promise.all([d.p.waitForEvent('download'), d.click('#export')]);
  const file = out + 'save.json'; await dl.saveAs(file);
  const full = await d.save();
  await d.click('#reset'); await d.click('#reset-1'); await d.click('#reset-2'); await sleep(300);
  ok((await d.save()).money === 0, '重置需要两次确认，之后归零');
  await d.p.setInputFiles('#import-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"oops":1}') });
  await d.click('#import-yes'); await sleep(200);
  ok(/导入失败/.test(await d.p.textContent('.dialog')), '坏文件只提示，不影响现有进度');
  await d.p.setInputFiles('#import-file', file); await d.click('#import-yes'); await sleep(400);
  const back = await d.save();
  const strip = ({ rev, updatedAt, ...x }) => JSON.stringify(x);
  ok(strip(back) === strip(full), '导出再导入，数据完全一致');
  await d.goto(); ok(strip(await d.save()) === strip(full), '刷新后仍一致');

  ok(d.errors.length === 0, '全程没有脚本错误、控制台错误或 404' + (d.errors.length ? JSON.stringify(d.errors.slice(0, 3)) : ''));
  console.log(t(), '全部通过');
  await d.close(); srv.close();
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
