import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type * as THREE from 'three';
import type { Sound } from '../audio/audio';
import { MATERIALS } from '../core/materials';
import { type V3, clamp, dist } from '../core/math';
import type { RunResult } from '../economy/settle';
import { type ToolId, breakerStats } from '../economy/tools';
import type { LevelDef } from '../levels';
import type { Settings } from '../save/schema';
import { DT } from '../sim/simulation';
import { KIND_NAME } from '../sim/blueprint';
import { type ToolView, View } from '../render/view';
import { Hud, type HudAction, type HudHost, TOOL_ORDER } from '../ui/hud';
import { Input, type InputHost } from './input';
import { HAMMER_HEIGHT, HAMMER_REACH, PICK_REACH, Session } from './session';
import { truckPath } from './guide';
import { Tutorial } from './tutorial';

/** 画质不改变物理：各档用同一个活动刚体上限，同样的打法得到同样的结果 */
export const MAX_AWAKE = 200;

export interface PlayHost {
  settings(): Settings;
  pause(): void;
  /** 请求收工（由外层决定是否需要确认） */
  finish(): void;
  tutorialDone(): boolean;
  skipTutorial(): void;
}

/** 现场：把输入、规则（Session）、画面（View）、界面（Hud）和声音串起来 */
export class Play implements HudHost, InputHost {
  readonly s: Session;
  view: View;
  readonly hud: Hud;
  readonly input: Input;
  cur: ToolView = 'hammer';
  drone = false;
  slow = false;
  paused = false;
  ended = false;
  /** Tab 主动呼出鼠标，不触发暂停 */
  private freeMouse = false;
  private using = false;
  private charging = 0;
  private ballPress = 0;
  private acc = 0;
  private autoSlow = 0;
  private autoSlowUsed = 0;
  private uiT = 0;
  private sirenAt = -1;
  private tickAt = 0;
  private farHint = 0;
  private tipped = new Set<string>();
  private tut: Tutorial | null = null;
  scale = 1;
  fps = 60;

  constructor(
    R: typeof RAPIER_NS, private renderer: THREE.WebGLRenderer, readonly level: LevelDef, tools: Record<ToolId, number>, runId: string,
    private snd: Sound, private host: PlayHost, ui: HTMLElement, o: { sandbox: boolean; found: readonly string[] },
  ) {
    const q = host.settings().quality;
    this.s = new Session(R, level, tools, runId, { sandbox: o.sandbox, found: o.found, maxAwake: MAX_AWAKE });
    this.view = new View(renderer, this.s, q);
    this.hud = new Hud(this.s, this, ui);
    this.input = new Input(renderer.domElement, this, this.hud.stick, this.hud.knob);
    this.input.touch = matchMedia('(pointer: coarse)').matches;
    this.setTool('hammer');
    snd.startAmbient(level);
    this.applySettings();
    if (!o.sandbox && level.id === 'house' && !host.tutorialDone()) this.tut = new Tutorial(this, () => host.skipTutorial());
    // 预热承重求解，避免第一锤时卡一下
    for (let i = 0; i < 2; i++) this.tick({ x: 0, z: 0, run: false, jump: false });
  }

  applySettings(): void {
    const st = this.host.settings();
    this.view.shake.strength = st.shake;
    this.view.bobOn = st.bob;
    if (st.quality !== this.view.quality) {
      const old = this.view;
      this.view = new View(this.renderer, this.s, st.quality, old.rec);
      this.view.shake.strength = st.shake;
      this.view.bobOn = st.bob;
      this.view.drone = old.drone;
      this.view.mode = old.mode;
      this.view.stress = old.stress;
      this.view.tool = old.tool;
      old.dispose();
    }
  }

  // ───────────── InputHost ─────────────

  active(): boolean { return !this.paused && !this.ended; }
  firstPerson(): boolean { return !this.drone || this.s.driving; }

  look(dx: number, dy: number, touch: boolean): void {
    const k = this.host.settings().sensitivity * (touch ? 0.0052 : 0.0023);
    if (!this.firstPerson()) {
      const d = this.view.drone;
      d.yaw -= dx * k * 1.25;
      d.pitch = clamp(d.pitch + dy * k * 1.1, -0.12, 1.5);
      return;
    }
    const p = this.s.player;
    p.yaw -= dx * k;
    p.pitch = clamp(p.pitch - dy * k, this.s.driving ? -0.5 : -1.5, this.s.driving ? 0.6 : 1.5);
    this.tut?.looked(Math.abs(dx * k) + Math.abs(dy * k));
  }

  zoom(f: number): void {
    if (this.drone && !this.s.driving) { this.view.drone.dist = clamp(this.view.drone.dist * (1 + f * 0.09), 6, Math.max(90, this.s.sim.height0 * 1.9)); return; }
    if (this.cur === 'blast') { const B = this.hud.blast; if (this.input.keys.has('ShiftLeft')) B.power = clamp(B.power - Math.sign(f), 1, this.s.blast.maxPower); else B.delay = clamp(Math.round((B.delay - Math.sign(f) * 0.05) * 100) / 100, 0, 10); return; }
    if (this.cur === 'ball' && this.s.sim.ball?.mode === 'hold') { this.s.sim.setBallAngle(this.s.sim.ball.angle - f * 0.08); return; }
    const i = TOOL_ORDER.indexOf(this.cur);
    for (let k = 1; k <= TOOL_ORDER.length; k++) {
      const t = TOOL_ORDER[(i + Math.sign(f) * k + TOOL_ORDER.length * 2) % TOOL_ORDER.length];
      if (this.owned(t)) { this.setTool(t); break; }
    }
  }

  /** 手势平移：沿屏幕平面移动，上下拖动可以升降 */
  pan(dx: number, dy: number): void {
    const d = this.view.drone, k = d.dist * 0.0016;
    const sp = Math.sin(d.pitch), cp = Math.cos(d.pitch);
    this.moveDrone(-Math.cos(d.yaw) * dx * k - Math.sin(d.yaw) * dy * k * sp, dy * k * cp, Math.sin(d.yaw) * dx * k - Math.cos(d.yaw) * dy * k * sp);
  }
  private moveDrone(x: number, y: number, z: number): void {
    const t = this.view.drone.t;
    const E = Math.max(0, (this.s.level.radius ?? 14) - 14) + (this.s.level.zone ? Math.max(0, this.s.level.zone.cx + this.s.level.zone.hx - 34) : 0);
    t.set(clamp(t.x + x, -34 - E, 40 + E), clamp(t.y + y, 1, Math.max(8, this.s.sim.height0)), clamp(t.z + z, -30 - E, 34 + E));
  }

  lockChanged(on: boolean): void {
    if (on) { this.freeMouse = false; return; }
    this.useUp();
    if (this.active() && this.firstPerson() && !this.freeMouse) this.host.pause();
  }

  key(c: string): boolean {
    const n = /^(?:Digit|Numpad)([1-6])$/.exec(c);
    if (n) { this.tool(TOOL_ORDER[Number(n[1]) - 1]); return true; }
    switch (c) {
      case 'Escape': case 'KeyP': if (c === 'KeyP' && this.cur === 'blast') { this.act('preview'); return true; } this.host.pause(); return true;
      case 'KeyV': this.act('drone'); return true;
      case 'KeyT': this.act('stress'); return true;
      case 'KeyG': this.act('slow'); return true;
      case 'KeyE': if (this.drone && !this.s.driving) return false; this.act('interact'); return true;
      case 'KeyR': this.act('truck'); return true;
      case 'KeyB': this.act('detonate'); return true;
      case 'KeyZ': this.act('undo'); return true;
      case 'KeyF': if (this.cur !== 'blast') return false; this.act('fill'); return true;
      case 'KeyX': this.removeAimed(); return true;
      case 'Tab': if (this.input.locked) { this.freeMouse = true; this.input.exitLock(); } else this.input.requestLock(); return true;
    }
    return false;
  }

  // ───────────── HudHost ─────────────

  act(a: HudAction): void {
    if (this.ended) return;
    const s = this.s;
    switch (a) {
      case 'pause': this.host.pause(); break;
      case 'drone':
        if (s.driving) { this.hud.toast('先下车，再放无人机'); break; }
        this.drone = !this.drone;
        this.useUp();
        if (this.drone) { this.freeMouse = true; this.input.exitLock(); } else if (!this.input.touch) this.input.requestLock();
        this.snd.ui('click');
        break;
      case 'stress': this.view.stress = !this.view.stress; this.snd.ui('click'); this.tut?.stressed(); break;
      case 'slow': this.slow = !this.slow; this.autoSlow = 0; this.snd.ui('click'); break;
      case 'truck': this.setGuide(!this.guide); this.snd.ui('click'); break;
      case 'interact': this.interact(); break;
      case 'preview': this.view.preview(); this.snd.ui('click'); break;
      case 'detonate': this.detonate(); break;
      case 'undo': { const c = s.sim.charges[s.sim.charges.length - 1]; if (c && s.sim.detonateTick < 0) { s.sim.removeCharge(c.id); this.snd.ui('back'); } break; }
      case 'fill': {
        if (s.sim.charges.length === 0 || s.sim.detonateTick >= 0) break;
        const n = s.fillCharges(this.hud.blast.step);
        this.hud.toast(n ? `照着上一个点位，又布了 ${n} 处` : !s.sandbox && s.sim.charges.length >= s.blast.slots ? `点位用完了，最多 ${s.blast.slots} 个` : '这一层没有别的同类构件了', n ? 'info' : 'warn');
        this.snd.ui(n ? 'place' : 'error');
        break;
      }
      case 'clear': for (const c of [...s.sim.charges]) s.sim.removeCharge(c.id); break;
      case 'ballSwing': if (s.swingBall()) this.snd.swoosh(); break;
      case 'ballRelease': s.sim.releaseBall(); break;
      case 'ballRemove': s.sim.removeBall(); this.charging = 0; break;
      case 'dozer': this.toggleDozer(); break;
    }
  }
  tool(t: ToolView): void { this.owned(t) ? this.setTool(t) : (this.hud.toast(t !== 'none' && t !== 'spray' && this.s.level.ban?.includes(t) && !this.s.sandbox ? `这份合同不许用${KNAME[t]}` : `还没有${t === 'spray' ? '' : KNAME[t]}，完成合同后到“装备”里购买`, 'warn'), this.snd.ui('error')); }
  ballTurn(turn: number, lift: number): void { this.s.adjustBall(turn, lift); }
  ballAngle(a: number): void { this.s.sim.setBallAngle(a); }
  jump(on: boolean): void { this.input.jump = on; }
  removeCharge(id: number): void { if (this.s.sim.detonateTick < 0) { this.s.sim.removeCharge(id); this.snd.ui('back'); } }

  private owned(t: ToolView): boolean { return t === 'spray' || (t !== 'none' && this.s.tools[t] > 0); }

  private setTool(t: ToolView): void {
    this.useUp();
    this.cur = this.view.tool = t;
    this.hud.setTool(t);
    this.snd.ui('tick');
    const tip = t === 'breaker' ? `按住持续凿，够得着 ${breakerStats(this.s.tools.breaker).reach} 米高` : t === 'spray' ? '按住喷漆，标出要拆的构件' : t === 'hammer' && this.drone ? `无人机视角下，大锤可以点 ${HAMMER_HEIGHT} 米以下的构件` : '';
    if (tip && !this.tipped.has(tip)) { this.tipped.add(tip); this.hud.toast(tip); }
  }

  private ray(): { o: V3; d: V3 } {
    const i = this.input;
    if (!this.drone && (i.locked || i.touch)) return { o: this.s.player.eyePos, d: this.s.player.forward() };
    return this.view.ray(i.nx, i.ny);
  }

  // ───────────── 工具使用 ─────────────

  useDown(): void {
    if (!this.active() || this.s.driving) return;
    const s = this.s, { o, d } = this.ray();
    this.using = true;
    if (this.cur === 'hammer') this.swingHammer();
    else if (this.cur === 'blast') {
      const B = this.hud.blast;
      const c = s.placeCharge(o, d, B.power, B.delay);
      if (c === 'full') { this.hud.toast(`点位用完了，最多 ${s.blast.slots} 个`, 'warn'); this.snd.ui('error'); }
      else if (!c) { this.hud.toast('这里放不了药包，瞄准构件表面'); this.snd.ui('error'); }
      else { B.delay = Math.round((B.delay + B.step) * 100) / 100; this.snd.ui('place'); }
    } else if (this.cur === 'ball') {
      const b = s.sim.ball;
      if (!b || b.mode === 'free') this.aimBall(o, d);
      else if (b.mode === 'swing') { s.sim.releaseBall(); this.snd.swoosh(); }
      else { this.charging = 1; this.ballPress = performance.now(); }
    } else if (this.cur === 'dozer') this.toggleDozer();
  }

  useUp(): void {
    this.using = false;
    this.s.stopBreaker();
    if (this.charging) {
      this.charging = 0;
      const { o, d } = this.ray();
      // 短点一下是重新选落点，按住才是蓄力
      if (performance.now() - this.ballPress < 170) this.aimBall(o, d);
      else if (this.s.swingBall()) this.snd.swoosh();
    }
  }

  private aimBall(o: V3, d: V3): void {
    if (this.s.aimBall(o, d)) { this.snd.ui('place'); } else { this.hud.toast('瞄准建筑，再点一下架设吊车'); this.snd.ui('error'); }
  }

  private swingHammer(): void {
    const { o, d } = this.ray();
    const r = this.s.hammer(o, d, this.drone);
    if (r === 'wait') return;
    if (!this.drone) { this.view.hammerSwing(); this.snd.swoosh(); }
    if (r === 'far' || r === 'high') {
      if (this.view.camAt && performance.now() - this.farHint > 2600) { this.farHint = performance.now(); this.hud.toast(r === 'far' ? '够不着，再走近一点' : `大锤只够得着 ${HAMMER_HEIGHT} 米以下`); }
    } else if (r) this.tut?.hammered();
  }

  private detonate(): void {
    if (this.s.sim.charges.length === 0) { this.hud.toast('还没有布置点位'); return; }
    if (this.s.detonate()) { this.snd.ui('tick'); if (this.host.settings().autoSlowmo) this.autoSlow = 1.6; }
  }

  private toggleDozer(): void {
    const s = this.s;
    if (!this.owned('dozer')) return;
    if (s.driving) { s.leaveVehicle(); this.snd.loop('engine', false); return; }
    this.drone = false;
    if (!s.vehicle) { s.callVehicle(); this.hud.toast('推土机到位'); }
    s.enterVehicle();
    s.player.yaw = 0; s.player.pitch = 0;
    if (!this.input.touch) this.input.requestLock();
  }

  private removeAimed(): void {
    const { o, d } = this.ray();
    const s = this.s.sim;
    let best: { id: number; a: number } | null = null;
    for (const c of s.charges) {
      const p = s.chargePos(c), l = dist(p, o);
      const a = l - ((p.x - o.x) * d.x + (p.y - o.y) * d.y + (p.z - o.z) * d.z);
      if (a / l < 0.004 && (!best || a < best.a)) best = { id: c.id, a };
    }
    if (best) this.removeCharge(best.id);
  }

  /** 带路：地面箭头和屏幕路标指向皮卡 */
  private setGuide(on: boolean): void {
    this.guide = on;
    this.guideT = 0;
    if (!on) { this.path = []; this.view.guide(null); return; }
    if (this.drone && !this.s.driving) { this.act('drone'); this.hud.toast('无人机收回来了，跟着地上的箭头走'); }
  }
  guide = false;
  /** 当前路线，供画面与自动化验收读取 */
  path: V3[] = [];
  private guideT = 0;
  private guided = false;
  private updateGuide(): void {
    const s = this.s;
    // 达标后自动开始带路；警报快到点时也提醒往回走
    if (!this.guided && (s.goalReached || (s.alarmTick >= 0 && !s.sandbox && s.alarmLeft < 25))) {
      this.guided = true;
      if (!this.guide) { this.guide = true; this.guideT = 0; }
      if (!s.goalReached) this.hud.toast('时间不多了，跟着箭头回皮卡', 'warn');
    }
    s.homing = this.guide;
    if (!this.guide) return;
    if (--this.guideT > 0) return;
    this.guideT = 5;
    if (s.nearTruck && !s.driving) { this.path = []; this.view.guide(null); return; }
    this.path = truckPath(s.sim, s.driving && s.vehicle ? s.vehicle.body.p : s.player.pos, s.level.truck.pos, s.level.mounds);
    this.view.guide(this.path);
  }

  private interact(): void {
    const s = this.s;
    if (s.driving) { this.toggleDozer(); return; }
    const it = this.nearItem();
    if (it) { s.take(it); this.snd.ui('pickup'); return; }
    if (s.vehicle && dist(s.vehicle.body.p, s.player.pos) < 4) { this.toggleDozer(); return; }
    if (s.nearTruck) this.host.finish();
  }

  private nearItem(): ReturnType<Session['itemAt']> {
    if (this.drone) return null;
    const { o, d } = this.ray();
    return this.s.itemAt(o, d, PICK_REACH);
  }

  // ───────────── 循环 ─────────────

  private tick(m: { x: number; z: number; run: boolean; jump: boolean }): void {
    const s = this.s;
    if (this.using && this.cur === 'breaker' && !s.driving) {
      const { o, d } = this.ray();
      const r = s.breaker(o, d);
      if (r === 'high' && performance.now() - this.farHint > 2600) { this.farHint = performance.now(); this.hud.toast('臂展不够，升级后能够到更高', 'warn'); }
    }
    s.step(m);
    this.view.tick();
    for (const e of s.fx) {
      this.view.onEvent(e);
      this.snd.event(e);
      if (e.t === 'collapse' && e.mass > 4000 && this.host.settings().autoSlowmo && this.autoSlowUsed < 2 && this.autoSlow <= 0) { this.autoSlow = 2.4; this.autoSlowUsed++; }
    }
    s.fx.length = 0;
    for (const n of s.notices) {
      this.hud.toast(n.text, n.kind);
      if (n.kind === 'warn' && s.alarmTick === s.sim.tick) this.snd.ui('siren');
      if (n.text.includes('达成')) this.snd.ui('goal');
    }
    s.notices.length = 0;
  }

  frame(dt: number): void {
    const s = this.s, i = this.input;
    this.fps += (1 / Math.max(0.001, dt) - this.fps) * 0.05;
    if (this.view.replay || this.ended) { this.view.frame(dt, 1); return; }
    if (this.paused) { this.view.frame(0, 1, 0); return; }
    const driving = s.driving;
    if (this.autoSlow > 0) this.autoSlow -= dt;
    const target = this.slow ? 0.25 : this.autoSlow > 0 ? 0.35 : 1;
    this.scale += (target - this.scale) * Math.min(1, dt * 8);
    this.snd.rate = 0.55 + 0.45 * this.scale;
    if (this.charging) {
      const b = s.sim.ball;
      if (b?.mode === 'hold') s.sim.setBallAngle(performance.now() - this.ballPress < 170 ? b.angle : b.angle + dt * 0.85);
      else this.charging = 0;
    }
    const holdBall = s.sim.ball?.mode === 'hold' && this.cur === 'ball';
    if (holdBall) {
      const k = i.keys;
      const t = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0), l = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
      if (t || l) s.adjustBall(t * dt * 0.9, l * dt * 2.4);
    }
    const mv = i.move3(!holdBall);
    if (this.drone && !driving) {
      const D = this.view.drone, v = dt * D.dist * 0.75, sn = Math.sin(D.yaw), cs = Math.cos(D.yaw);
      const up = (i.keys.has('KeyE') ? 1 : 0) - (i.keys.has('KeyQ') ? 1 : 0);
      if (mv.x || mv.z || up) this.moveDrone((mv.x * cs + mv.z * sn) * v, up * v * 0.7, (-mv.x * sn + mv.z * cs) * v);
      mv.x = mv.z = 0; mv.jump = false;
    }
    this.acc += dt * this.scale;
    // 每帧至少走一步；补算的步数受时间预算限制，不然倒塌最忙的时候一帧补四步，越补越慢
    const t0 = performance.now();
    let n = 0;
    while (this.acc >= DT && n < 4 && (n === 0 || performance.now() - t0 < 9)) { this.tick(mv); this.acc -= DT; n++; }
    this.acc = Math.min(this.acc, DT); // 机器太慢时放慢时间，不追帧

    if (this.using && this.cur === 'hammer' && !s.driving) this.swingHammer();
    if (this.using && this.cur === 'spray') {
      const { o, d } = this.ray();
      if (s.spray(o, d, this.drone ? 400 : 6)) this.snd.ui('spray');
    }
    this.view.mode = s.driving ? 'chase' : this.drone ? 'drone' : 'fp';
    this.view.frame(dt, clamp(this.acc / DT, 0, 1), dt * this.scale);
    this.snd.listener(this.view.camAt, this.drone ? this.view.drone.yaw : s.player.yaw);
    this.snd.loop('breaker', !!s.breaking && s.breaking.ticks > 20);
    this.snd.loop('engine', s.driving, s.vehicle ? Math.min(1, Math.abs(s.vehicle.speed) / 5 + 0.3) : 0);
    this.aimFeedback();
    if (this.guide) this.hud.waypoint(s.nearTruck ? null : this.view.project(s.level.truck.pos, 2.4), Math.hypot(s.level.truck.pos.x - s.player.pos.x, s.level.truck.pos.z - s.player.pos.z), this.drone);
    else this.hud.waypoint(null, 0, false);

    this.uiT += dt;
    if (this.uiT > 0.1) { this.uiT = 0; this.refreshUi(); }
  }

  private aimFeedback(): void {
    const s = this.s;
    const show = !s.driving && this.cur !== 'spray' && this.cur !== 'none' && this.cur !== 'dozer' && !(this.drone && this.input.touch && !this.using) && s.sim.ball?.mode !== 'swing';
    if (!show) { this.view.aim(null); this.hud.aimInfo('', true); this.hud.progress(0); return; }
    const { o, d } = this.ray();
    const h = s.sim.pick(o, d);
    let ok = !!h;
    if (h && this.cur === 'hammer') ok = this.drone ? h.point.y <= HAMMER_HEIGHT : dist(o, h.point) <= HAMMER_REACH;
    if (h && this.cur === 'blast') ok = !!h.piece.member;
    this.view.aim(h && (this.cur !== 'hammer' || ok || this.drone || this.view.stress) ? h : null, ok ? (h?.piece.group === 'main' || !h?.piece.member ? 0xffc21a : 0xff5040) : 0x9aa0a6);
    const m = h?.piece.member;
    if (h && m) {
      const guard = m.def.group !== 'main' ? '邻楼，别碰 · ' : '';
      const util = m.state === 'attached' ? ` · 受力 ${Math.round(clamp(m.util, 0, 9.99) * 100)}%` : ' · 已脱落';
      let dent = 0;
      for (const q of m.dents) dent = Math.max(dent, q.d);
      const i = this.input, at = this.drone && !i.touch ? { x: ((i.nx + 1) / 2) * innerWidth, y: ((1 - i.ny) / 2) * innerHeight } : null;
      this.hud.aimInfo(`${guard}${MATERIALS[m.def.mat].name}${KIND_NAME[m.def.kind]}${util} · 完好 ${Math.round(Math.min(m.integrity, 1 - dent * 0.9) * 100)}%`, ok && !guard, at);
      this.hud.progress(this.using && (this.cur === 'breaker' || this.cur === 'hammer') ? Math.max(1 - m.integrity, dent) : this.charging ? (s.sim.ball?.angle ?? 0) / 1.35 : 0);
    } else { this.hud.aimInfo(h ? '碎块' : '', ok); this.hud.progress(this.charging ? (s.sim.ball?.angle ?? 0) / 1.35 : 0); }
  }

  refreshUi(): void {
    const s = this.s, i = this.input;
    this.hud.mode(this.firstPerson() && !s.driving, s.driving, i.touch, i.locked, this.firstPerson() && !i.touch && !i.locked && !i.lockFailed && !this.freeMouse);
    this.hud.update(this.cur, { stress: this.view.stress, drone: this.drone, slow: this.slow, driving: s.driving, guide: this.guide });
    const it = this.nearItem();
    this.updateGuide();
    if (s.driving) this.hud.setPrompt(null); // 右侧面板已有下车键
    else if (it) this.hud.setPrompt(`拿起 ${it.def.name}`, 'hand');
    else if (s.vehicle && !this.drone && dist(s.vehicle.body.p, s.player.pos) < 4) this.hud.setPrompt('开推土机', 'dozer');
    else if (s.nearTruck && s.sim.metrics.demolished > 0.02) this.hud.setPrompt('上车收工', 'truck', !this.drone); // 人站在车边放无人机也能收工
    else this.hud.setPrompt(null);
    const left = s.alarmLeft;
    if (s.alarmTick >= 0 && left > 0 && left < 10 && performance.now() - this.tickAt > 950) { this.tickAt = performance.now(); this.snd.ui('tick'); }
    if (s.alarmTick >= 0 && left < 0 && this.sirenAt < 0) { this.sirenAt = 1; this.snd.ui('siren'); this.hud.toast('巡查队到了，开始计超时罚款', 'warn'); }
    this.tut?.update();
  }

  setPaused(on: boolean): void {
    this.paused = on;
    this.input.release();
    this.useUp();
    this.hud.root.classList.toggle('dim', on);
    if (on) { this.input.exitLock(); this.snd.stopLoops(); }
    else if (this.firstPerson() && !this.input.touch) { this.freeMouse = false; this.input.requestLock(); }
  }

  /** 收工：冻结规则层，返回结果 */
  end(): RunResult {
    this.ended = true;
    this.input.release();
    this.input.exitLock();
    this.snd.stopLoops();
    this.view.aim(null);
    this.view.mode = 'orbit';
    this.view.stress = false;
    this.hud.root.hidden = true;
    return this.s.finish();
  }

  dispose(): void {
    this.input.dispose();
    this.input.exitLock();
    this.snd.stopLoops();
    this.snd.startAmbient(null);
    this.hud.dispose();
    this.view.dispose();
    this.s.dispose();
  }
}

const KNAME: Record<string, string> = { hammer: '大锤', breaker: '破碎锤', ball: '铁球', blast: '爆破许可', dozer: '推土机' };
