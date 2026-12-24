// 用真实键鼠 / 触屏事件操作游戏的小驱动。读状态通过 ?e2e=1 暴露的只读句柄。
const { chromium } = require('playwright');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Driver {
  constructor(page, touch) { this.p = page; this.touch = touch; this.errors = []; }

  static async open(url, { width = 1280, height = 720, touch = false, scale = 1, quality } = {}) {
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch, acceptDownloads: true });
    const page = await ctx.newPage();
    const d = new Driver(page, touch);
    d.browser = browser; d.ctx = ctx; d.url = url;
    page.on('pageerror', (e) => d.errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') d.errors.push('console: ' + m.text()); });
    page.on('requestfailed', (r) => d.errors.push('request: ' + r.url()));
    page.on('response', (r) => { if (r.status() >= 400) d.errors.push(`http ${r.status()}: ${r.url()}`); });
    await d.goto();
    if (quality) await d.setQuality(quality);
    return d;
  }
  async goto() { await this.p.goto(this.url + '?e2e=1'); await this.p.waitForSelector('#start', { timeout: 60000 }); if (this.touch) this.cdp = await this.ctx.newCDPSession(this.p); }
  async setQuality(q) { await this.click('#settings'); await this.click(`#q-${q}`); await this.click('#settings-close'); }
  async click(sel) { if (this.touch) await this.p.tap(sel); else await this.p.click(sel); }
  ev(fn, a) { return this.p.evaluate(fn, a); }
  shot(path) { return this.p.screenshot({ path }); }
  async close() { await this.browser.close(); }

  async startLevel(id) {
    await this.click('#tab-jobs');
    // 合同按章节折叠：先展开所在章节
    const ch = await this.ev((i) => { const d = document.querySelector(`#job-${i}`)?.closest('details'); return d && !d.open ? d.id : null; }, id);
    if (ch) { await this.click(`#${ch} > summary`); await sleep(150); }
    await this.click(`#job-${id}`); await this.click('#go'); await this.p.waitForSelector('.hud'); await sleep(250);
  }
  state() {
    return this.ev(() => {
      const g = window.__game.app.play_; if (!g) return null;
      const s = g.s, m = s.sim.metrics;
      return { tick: s.sim.tick, demolished: m.demolished, neighbor: m.neighborDamage, zone: s.zoneFraction(), quiet: s.sim.quiet, awake: m.awake, phase: s.phase, alarm: s.alarmTime, used: [...s.used], cost: s.consumables, locked: g.input.locked, paused: g.paused, drone: g.drone, driving: s.driving, tool: g.cur, ball: s.sim.ball?.mode ?? null, charges: s.sim.charges.length, pos: s.player.pos, truck: s.level.truck.pos, near: s.nearTruck };
    });
  }
  async key(k, ms = 30) { await this.p.keyboard.down(k); await sleep(ms); await this.p.keyboard.up(k); }

  /** 构件列表（只读） */
  members(filter) {
    return this.ev((f) => {
      const g = window.__game.app.play_, s = g.s.sim;
      const key = g.s.level.build().key;
      return s.members.filter((m) => (m.state === 'attached' || (f.loose && m.state === 'loose')) && m.def.group === 'main' && (f.key ? key.includes(m.id) : true) && (!f.kind || m.def.kind === f.kind) && (!f.base || m.def.pos.y - m.def.half.y < 0.2)).map((m) => ({ id: m.id, kind: m.def.kind, ...s.piecePos(m.piece), hy: m.def.half.y }));
    }, filter);
  }
  memberState(id) { return this.ev((i) => window.__game.app.play_.s.sim.members[i].state, id); }

  /** 世界坐标 → 屏幕像素；附带该像素实际会点中的构件编号 */
  project(p) {
    return this.ev((q) => {
      const { app, THREE } = window.__game; const g = app.play_, c = g.view.cam;
      c.updateMatrixWorld();
      const v = new THREE.Vector3(q.x, q.y, q.z).project(c);
      const r = g.view.ray(v.x, v.y);
      const h = g.s.sim.pick(r.o, r.d);
      return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, front: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1, hit: h?.piece.member?.id ?? null, top: document.elementFromPoint(((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight)?.id === 'view' };
    }, p);
  }

  /** 无人机：算出能点中目标构件的机位，再用拖动手势转过去；返回可点击的屏幕位置 */
  async frameMember(id, y) {
    for (let k = 0; k < 5; k++) {
      const r = await this.ev(({ id, y }) => {
        const { app, THREE } = window.__game, g = app.play_, s = g.s.sim, m = s.members[id], D = g.view.drone;
        if (!m || m.piece.dead >= 0) return { gone: true };
        const c0 = s.piecePos(m.piece), cam = g.view.cam.clone();
        const ys = y === undefined ? [c0.y, c0.y + m.def.half.y * 0.5, c0.y - m.def.half.y * 0.5] : [y, c0.y];
        const test = (yaw, pitch) => {
          const c = Math.cos(pitch);
          cam.position.set(D.t.x + Math.sin(yaw) * c * D.dist, Math.max(0.8, D.t.y + Math.sin(pitch) * D.dist), D.t.z + Math.cos(yaw) * c * D.dist);
          cam.lookAt(D.t); cam.updateMatrixWorld();
          for (const yy of ys) {
            const v = new THREE.Vector3(c0.x, yy, c0.z).project(cam);
            if (v.z > 1 || Math.abs(v.x) > 0.93 || Math.abs(v.y) > 0.93) continue;
            const x = ((v.x + 1) / 2) * innerWidth, yp = ((1 - v.y) / 2) * innerHeight;
            if (document.elementFromPoint(x, yp)?.id !== 'view') continue;
            const d = new THREE.Vector3(v.x, v.y, 0.5).unproject(cam).sub(cam.position).normalize();
            if (s.pick(cam.position, d)?.piece === m.piece) return { x, y: yp };
          }
          return null;
        };
        const now = test(D.yaw, D.pitch);
        if (now) return { hit: now };
        for (let i = 1; i <= 24; i++) for (const sg of [1, -1]) for (const dp of [0, 0.2, -0.2, 0.45, -0.4]) {
          const yaw = D.yaw + (sg * i * Math.PI) / 24, pitch = Math.max(-0.1, Math.min(1.45, D.pitch + dp));
          if (test(yaw, pitch)) return { dy: yaw - D.yaw, dp: pitch - D.pitch };
        }
        return { none: true };
      }, { id, y });
      if (r.hit) return r.hit;
      if (r.gone || r.none) return null;
      await this.orbit(r.dy, r.dp);
    }
    return null;
  }
  /** 无人机降到贴近地面的高度并拉近，方便点底层构件 */
  async low(dist) {
    const D = () => this.ev(() => { const d = window.__game.app.play_.view.drone; return { y: d.t.y, dist: d.dist }; });
    if (this.touch) {
      const T = (type, p) => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p });
      const [w, h] = await this.ev(() => [innerWidth, innerHeight]);
      for (let i = 0; i < 12 && (await D()).y > 3; i++) {
        const y = h * 0.55; // 双指上推：视角中心下降
        await T('touchStart', [{ x: w * 0.4, y, id: 1 }, { x: w * 0.6, y, id: 2 }]);
        for (let k = 1; k <= 3; k++) await T('touchMove', [{ x: w * 0.4, y: y - k * 45, id: 1 }, { x: w * 0.6, y: y - k * 45, id: 2 }]);
        await T('touchEnd', []);
      }
      for (let i = 0; i < 8 && (await D()).dist > dist; i++) {
        const y = h * 0.4;
        await T('touchStart', [{ x: w * 0.45, y, id: 1 }, { x: w * 0.55, y, id: 2 }]);
        for (let k = 1; k <= 3; k++) await T('touchMove', [{ x: w * 0.45 - k * 20, y, id: 1 }, { x: w * 0.55 + k * 20, y, id: 2 }]);
        await T('touchEnd', []);
      }
      return;
    }
    await this.p.keyboard.down('q');
    for (let i = 0; i < 60 && (await D()).y > 3; i++) await sleep(50);
    await this.p.keyboard.up('q');
    // 找一处没有被面板盖住的画面再滚轮
    const f = await this.ev(() => { for (let y = 0.4; y < 0.8; y += 0.05) for (let x = 0.3; x < 0.7; x += 0.05) if (document.elementFromPoint(innerWidth * x, innerHeight * y)?.id === 'view') return [innerWidth * x, innerHeight * y]; return [innerWidth / 2, innerHeight / 2]; });
    await this.p.mouse.move(f[0], f[1]);
    for (let i = 0; i < 20 && (await D()).dist > dist; i++) { await this.p.mouse.wheel(0, -100); await sleep(20); }
  }
  /** 拖动转视角（弧度） */
  async orbit(yaw, pitch) {
    const [w, h] = await this.ev(() => [innerWidth, innerHeight]);
    const k = this.touch ? 0.0052 : 0.0023;
    let dx = -yaw / (k * 1.25), dy = pitch / (k * 1.1);
    const mx = w * 0.4, my = h * 0.25, n = Math.max(1, Math.ceil(Math.max(Math.abs(dx) / mx, Math.abs(dy) / my)));
    dx /= n; dy /= n;
    for (let i = 0; i < n; i++) {
      const x = w * 0.5 - dx / 2, y = h * 0.45 - dy / 2;
      if (this.touch) {
        const T = (type, p) => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p });
        const l = Math.hypot(dx, dy) || 1, ex = (dx / l) * 10, ey = (dy / l) * 10; // 越过“点按/拖动”判定的 9 像素
        await T('touchStart', [{ x, y }]);
        await T('touchMove', [{ x: x + ex, y: y + ey }]);
        await T('touchMove', [{ x: x + dx, y: y + dy }]);
        await T('touchEnd', []);
      } else {
        await this.p.mouse.move(x, y); await this.p.mouse.down({ button: 'right' });
        await this.p.mouse.move(x + dx, y + dy); await this.p.mouse.up({ button: 'right' });
      }
    }
  }
  /** 第一人称转头。无头浏览器锁定指针后给不出真实位移，这里派发等价的指针事件 */
  async look(dx, dy) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 200));
    await this.ev(([x, y, k]) => { for (let i = 0; i < k; i++) window.dispatchEvent(new PointerEvent('pointermove', { movementX: x / k, movementY: y / k, pointerType: 'mouse' })); }, [dx, dy, n]);
  }
  /** 第一人称：看向某点；返回水平距离 */
  async lookAt(q) {
    const a = await this.ev((q) => { const p = window.__game.app.play_.s.player, e = p.eyePos; const w = Math.atan2(e.x - q.x, e.z - q.z) - p.yaw, l = Math.hypot(q.x - e.x, q.z - e.z); return { dy: Math.atan2(Math.sin(w), Math.cos(w)), dp: Math.atan2(q.y - e.y, l) - p.pitch, l }; }, q);
    if (this.touch) {
      const [w, h] = await this.ev(() => [innerWidth, innerHeight]);
      let left = -a.dy / 0.0052;
      while (Math.abs(left) > 12) {
        const dx = Math.max(-w * 0.4, Math.min(w * 0.4, left)), x = w * 0.72 - dx / 2, y = h * 0.42;
        const T = (type, p) => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p });
        await T('touchStart', [{ x, y }]); await T('touchMove', [{ x: x + dx / 2, y }]); await T('touchMove', [{ x: x + dx, y }]); await T('touchEnd', []);
        left -= dx;
      }
    } else await this.look(-a.dy / 0.0023, -a.dp / 0.0023);
    return a.l;
  }
  /** 等游戏内时间过去 ms 毫秒（测试机渲染慢时，真实时间会更长） */
  async simWait(ms) { const n = await this.ev(() => window.__game.app.play_.s.sim.tick) + ms * 0.06, t = Date.now(); while (Date.now() - t < ms * 8 + 500 && (await this.ev(() => window.__game.app.play_.s.sim.tick)) < n) await sleep(30); }
  /** 第一人称：走到某点附近（遇到阻挡会绕一下）；ms 是游戏内时间 */
  async walkTo(q, near = 1.6, ms = 25000) {
    const tick = () => this.ev(() => window.__game.app.play_.s.sim.tick), t0 = await tick(), T = Date.now(); let last = Infinity, side = 'a', l;
    await this.p.keyboard.down('w');
    while ((await tick()) - t0 < ms * 0.06 && Date.now() - T < ms * 8) {
      l = await this.lookAt({ ...q, y: 1.4 });
      if (l < near) break;
      if (last - l < 0.04) { await this.p.keyboard.down(side); await this.simWait(350); await this.p.keyboard.up(side); side = side === 'a' ? 'd' : 'a'; }
      last = l;
      await this.simWait(110);
    }
    await this.p.keyboard.up('w');
    return l;
  }
  async drone() { if (!(await this.state()).drone) { if (this.touch) await this.p.tap('[title^="无人机"]'); else await this.key('v'); await sleep(200); } }

  async tapAt(x, y) { if (this.touch) await this.p.touchscreen.tap(x, y); else { await this.p.mouse.move(x, y); await this.p.mouse.down(); await sleep(25); await this.p.mouse.up(); } }

  /** 按住某个屏幕位置，直到 cond 成立或超时 */
  async holdAt(q, cond, ms) {
    if (this.touch) await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: q.x, y: q.y }] });
    else { await this.p.mouse.move(q.x, q.y); await this.p.mouse.down(); }
    const t = Date.now();
    while (Date.now() - t < ms && !(await cond())) await sleep(60);
    if (this.touch) await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); else await this.p.mouse.up();
  }

  /** 用当前工具（大锤 / 破碎锤）处理一个构件直到脱落 */
  async breakMember(id, { y, ms = 20000, loose = false } = {}) {
    const t = Date.now();
    const alive = async () => { const s = await this.memberState(id); return s === 'attached' || (loose && s === 'loose'); };
    while (Date.now() - t < ms && (await alive())) {
      const q = await this.frameMember(id, y);
      if (!q) return false;
      await this.holdAt(q, async () => { if (!(await alive())) return true; const now = await this.project(await this.ev((i) => { const s = window.__game.app.play_.s.sim; return s.piecePos(s.members[i].piece); }, id)); return now.hit !== null && now.hit !== id && y === undefined; }, 2500);
    }
    return !(await alive());
  }
  async settle(ms = 25000) {
    const t = Date.now(); let ok = 0;
    await sleep(600);
    while (Date.now() - t < ms && ok < 3) { const s = await this.state(); ok = s.quiet && s.awake < 5 ? ok + 1 : 0; await sleep(200); }
  }
  /** 按游戏给的路线走回皮卡：键盘或左侧摇杆走路，拖动转头 */
  async toTruck(ms = 60000) {
    if ((await this.state()).driving) await this.key('e');
    if ((await this.state()).drone) { if (this.touch) await this.p.tap('[title^="无人机"]'); else await this.key('v'); await sleep(200); }
    const at = () => this.ev(() => { const g = window.__game.app.play_, p = g.s.player.pos; if (!g.guide) return { off: true }; const n = g.path.find((q, i) => i > 0 && Math.hypot(q.x - p.x, q.z - p.z) > 0.8) ?? g.s.level.truck.pos; return { near: g.s.nearTruck, q: { x: n.x, z: n.z } }; });
    if ((await at()).off) { if (this.touch) await this.p.tap('#to-truck'); else await this.key('r'); await sleep(250); }
    if ((await at()).near) return true;
    const t = Date.now(); let last = null, side = 'a', ok = false;
    if (!this.touch) { await this.p.keyboard.down('Shift'); await this.p.keyboard.down('w'); }
    while (Date.now() - t < ms) {
      const a = await at();
      if (a.near) { ok = true; break; }
      await this.lookAt({ ...a.q, y: 1.4 });
      if (this.touch) { // 推一会儿摇杆，松开，再对方向
        const [x, y] = await this.ev(() => [innerWidth * 0.2, innerHeight * 0.72]);
        const T = (type, p) => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p });
        await T('touchStart', [{ x, y }]); await T('touchMove', [{ x, y: y - 70 }]);
        await sleep(700); await T('touchEnd', []);
        continue;
      }
      const p = (await this.state()).pos;
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 0.03) { await this.p.keyboard.down(side); await sleep(400); await this.p.keyboard.up(side); side = side === 'a' ? 'd' : 'a'; }
      last = p;
      await sleep(120);
    }
    if (!this.touch) { await this.p.keyboard.up('w'); await this.p.keyboard.up('Shift'); }
    return ok;
  }
  async finish() {
    // 渲染很慢时松开按键前可能走过头，再走一次
    for (let k = 0; ; k++) {
      if (!(await this.toTruck())) throw new Error('没能走回皮卡');
      try { await this.p.waitForSelector('.prompt:not([hidden])', { timeout: 6000 }); break; } catch (e) { if (k > 2) throw e; }
    }
    if (this.touch) await this.p.tap('.prompt'); else await this.key('e');
    await sleep(200);
    if (await this.p.$('#finish-anyway')) await this.click('#finish-anyway');
    await this.p.waitForSelector('#verdict');
    return this.ev(() => ({ verdict: document.querySelector('#verdict').textContent, stars: Number(document.querySelector('#stars').dataset.n), net: document.querySelector('#net').textContent, goals: [...document.querySelectorAll('.settle .req li')].map((l) => (l.classList.contains('ok') ? '✔' : '✘') + l.textContent) }));
  }
  save() { return this.ev(() => { const s = window.__game.app.store.data; return JSON.parse(JSON.stringify(s)); }); }
}
module.exports = { Driver, sleep };
