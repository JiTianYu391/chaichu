import type RAPIER_NS from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Sound } from './audio/audio';
import { settle } from './economy/settle';
import type { ToolId } from './economy/tools';
import { Play } from './game/play';
import { Session } from './game/session';
import { LEVELS, levelById } from './levels';
import { unreadCount } from './levels/story';
import { PIXEL_RATIO, type ReplayAngle, View } from './render/view';
import { loadTextures } from './render/assets';
import { dropSkyCache } from './render/sky';
import { applySettlement, buyTool, endlessOpen, holdDeposit, releaseDeposit, reroll } from './save/apply';
import { isEndless, offers } from './levels/endless';
import { type SaveData, type Settings, exportSave, importSave } from './save/schema';
import type { LoadStatus, SaveStore } from './save/store';
import { button, h, icon } from './ui/dom';
import { type Tab, type UiHost, dialog, mainMenu, openSettings, sandboxEnd, settlementScreen, terminal, totalStars, unlocked } from './ui/screens';

const FULL: Record<ToolId, number> = { hammer: 6, breaker: 6, ball: 6, blast: 6, dozer: 6 };

export class App implements UiHost {
  play_: Play | null = null;
  private backdrop: { s: Session; v: View } | null = null;
  readonly snd = new Sound();
  private last = 0;
  private sandbox = false;
  private closePause: (() => void) | null = null;
  private note: string | null = null;
  private runSeq = 0;
  private lost = false;

  constructor(private R: typeof RAPIER_NS, readonly renderer: THREE.WebGLRenderer, readonly store: SaveStore, status: LoadStatus, private ui: HTMLElement) {
    if ('message' in status) this.note = status.message;
    store.onConflict = () => this.toast('另一个标签页更新过进度，已合并');
    store.onError = (m) => this.toast(m);
    this.applySettings();
    this.resize();
    addEventListener('resize', () => this.resize());
    for (const t of ['pointerdown', 'keydown']) addEventListener(t, () => this.snd.unlock(), { capture: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.pause(); this.snd.suspend(true); void store.flush(); } else { this.snd.suspend(false); this.last = 0; } });
    renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; this.pause(); this.toast('显卡暂时断开，正在恢复'); });
    renderer.domElement.addEventListener('webglcontextrestored', () => { this.lost = false; dropSkyCache(); (this.play_?.view ?? this.backdrop?.v)?.restore(); });
    this.menu();
    requestAnimationFrame(this.frame);
  }

  private frame = (t: number): void => {
    requestAnimationFrame(this.frame);
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 1 / 60;
    this.last = t;
    if (this.lost) return;
    if (this.play_) this.play_.frame(dt);
    else if (this.backdrop && this.showing) this.backdrop.v.frame(dt, 1); // 公司终端盖满屏幕时不必渲染背后的场景
    this.onFrame?.();
  };
  onFrame: (() => void) | null = null;
  private showing = false;

  private resize(): void {
    const w = innerWidth, hh = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, PIXEL_RATIO[this.store.data.settings.quality]));
    this.renderer.setSize(w, hh);
    this.play_?.view.resize();
    this.backdrop?.v.resize();
  }

  private screen(e: HTMLElement | null): void {
    this.ui.querySelectorAll('.screen').forEach((x) => x.remove());
    if (e) { this.ui.append(e); e.scrollTop = 0; }
    this.showing = !!e?.classList.contains('menu');
    this.renderer.domElement.classList.toggle('blur', !!e && !e.classList.contains('menu'));
  }

  toast(text: string): void {
    if (this.play_ && !this.play_.ended) { this.play_.hud.toast(text); return; }
    const e = h('div', { class: 'toast float', role: 'status' }, text);
    this.ui.append(e);
    setTimeout(() => e.remove(), 4200);
  }

  // ───────────── UiHost ─────────────

  save(): SaveData { return this.store.data; }
  click(): void { this.snd.ui('click'); }

  menu(): void {
    this.leave();
    this.snd.ui('back');
    if (!this.backdrop) {
      let i = 0;
      LEVELS.forEach((_, k) => { if (unlocked(this.save(), k)) i = k; });
      if (totalStars(this.save()) === 0) i = 2;
      const s = new Session(this.R, LEVELS[i], FULL, 'backdrop', { sandbox: true });
      const v = new View(this.renderer, s, this.save().settings.quality);
      v.mode = 'orbit';
      v.drone.pitch = 0.16;
      v.drone.dist *= 1.05;
      this.backdrop = { s, v };
      v.resize();
    }
    this.screen(mainMenu(this, this.note));
  }

  terminal(tab: Tab = 'jobs'): void { this.leave(); this.snd.ui(tab === 'mail' ? 'mail' : 'click'); this.note = null;
    const t = terminal(this, tab);
    // 手机上第一次打开邮件时直接展开正文
    if (tab === 'mail' && this.save().mailsRead.length <= 1) t.classList.add('detail');
    this.screen(t);
  }

  private leave(): void {
    this.closePause?.();
    this.closePause = null;
    this.play_?.dispose();
    this.play_ = null;
    this.ui.querySelector('.replaybar')?.remove();
  }

  play(id: string, sandbox: boolean): void {
    const L = levelById(id);
    if (!L) return;
    const s = this.save();
    if (!sandbox && (isEndless(id) ? !endlessOpen(s) || !(offers(s.endless.rank, s.endless.seed).includes(id) || s.endless.last.includes(id)) : !unlocked(s, LEVELS.indexOf(L)))) return;
    if (!sandbox && L.deposit) {
      if (s.money < L.deposit) { this.toast(`保证金要 ¥${L.deposit.toLocaleString('zh-CN')}，账上不够`); return; }
      void this.store.update((x) => holdDeposit(x, id, L.deposit!) ?? x);
    }
    this.snd.ui('click');
    this.leave();
    this.sandbox = sandbox;
    this.screen(null);
    if (this.backdrop) { this.backdrop.v.dispose(); this.backdrop.s.dispose(); this.backdrop = null; }
    const runId = `${id}-${Date.now().toString(36)}-${this.runSeq++}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.play_ = new Play(this.R, this.renderer, L, sandbox ? FULL : L.ban ? { ...s.tools, ...Object.fromEntries(L.ban.map((t) => [t, 0])) } : s.tools, runId, this.snd, {
      settings: () => this.save().settings,
      pause: () => this.pause(),
      finish: () => this.askFinish(),
      tutorialDone: () => this.save().tutorialDone,
      skipTutorial: () => { void this.store.update((x) => ({ ...x, tutorialDone: true })); },
    }, this.ui, { sandbox, found: s.endless.last.includes(id) ? [...s.found, ...L.items.map((i) => i.id)] : s.found });
    this.play_.view.resize();
    this.last = 0;
    if (!this.play_.input.touch) this.play_.input.requestLock();
  }

  pause(): void {
    const p = this.play_;
    if (!p || p.paused || p.ended) return;
    p.setPaused(true);
    const resume = (): void => { this.closePause = null; p.setPaused(false); this.last = 0; };
    const show = (): void => {
      this.closePause = dialog('暂停', [
        h('p', { class: 'from' }, `${p.level.name}${this.sandbox ? ' · 沙盒' : ''}`),
        h('p', { class: 'tipbox' }, h('b', null, '段姨批注'), p.level.tip),
        !this.sandbox && p.level.deposit ? h('p', { class: 'from' }, `押着 ¥${p.level.deposit.toLocaleString('zh-CN')} 保证金，重来或放弃都不退。`) : '',
      ], [
        { text: '继续', cls: 'primary', id: 'resume', run: resume },
        { text: '重来', id: 'restart', run: () => this.play(p.level.id, this.sandbox) },
        { text: '设置', id: 'pause-settings', run: () => { this.closePause = null; openSettings(this, show); } },
        { text: this.sandbox ? '回主菜单' : '放弃作业', cls: 'danger', id: 'quit', run: () => { this.closePause = null; if (this.sandbox) this.menu(); else { void this.store.update((x) => releaseDeposit(x, false)); this.terminal('jobs'); } } },
      ], resume);
    };
    show();
  }

  private askFinish(): void {
    const p = this.play_;
    if (!p || p.ended || p.paused) return;
    if (this.sandbox || p.s.mainGoalsMet()) { this.finish(); return; }
    p.setPaused(true);
    dialog('现在收工？', ['合同目标还没达成，只能按完成量拿两成以内的工钱。'], [
      { text: '接着拆', cls: 'primary', id: 'keep', run: () => { p.setPaused(false); this.last = 0; } },
      { text: '收工', id: 'finish-anyway', run: () => { p.setPaused(false); this.finish(); } },
    ], () => { p.setPaused(false); this.last = 0; });
  }

  /** 付中介费换一批随机合同 */
  reroll(): void {
    let ok = false;
    void this.store.update((s) => { const n = reroll(s); ok = !!n; return n ?? s; });
    this.snd.ui(ok ? 'cash' : 'error');
    if (ok) this.terminal('jobs');
  }

  private finish(): void {
    const p = this.play_!;
    const r = p.end();
    const L = p.level;
    const replay = p.view.rec.events.length > 0 ? (): void => this.startReplay(() => show()) : null;
    let show: () => void;
    if (this.sandbox) {
      show = () => this.screen(sandboxEnd(L, r.demolished, { replay, again: () => this.play(L.id, true), home: () => this.menu() }));
    } else {
      const before = this.save();
      const st = settle(L, r, isEndless(L.id) ? before.endless.last.includes(L.id) : (before.levels[L.id]?.stars ?? 0) > 0, before.found);
      void this.store.update((s) => applySettlement(s, st, r.alarmTime));
      show = () => this.screen(settlementScreen(L, st, this.save().money, { stars: isEndless(L.id) ? undefined : this.save().levels[L.id]?.stars, got: this.save().levels[L.id]?.got, replay, again: () => this.play(L.id, false), home: () => this.terminal(unreadCount(this.save()) ? 'mail' : 'jobs'), news: unreadCount(this.save()), rank: isEndless(L.id) && this.save().endless.rank > before.endless.rank ? this.save().endless.rank : 0 }));
      for (let i = 0; i < Math.max(st.stars, st.success && !isEndless(L.id) ? this.save().levels[L.id]?.stars ?? 0 : 0); i++) setTimeout(() => this.snd.ui('star', i), 350 + i * 380);
      setTimeout(() => this.snd.ui(st.net > 0 ? 'cash' : 'error'), 200);
    }
    show();
  }

  // ───────────── 回放 ─────────────

  private startReplay(back: () => void): void {
    const p = this.play_;
    if (!p || !p.view.startReplay()) { this.toast('这一单没有倒塌可以回放'); return; }
    this.screen(null);
    this.renderer.domElement.classList.remove('blur');
    const v = p.view;
    v.onReplayEvent = (e) => this.snd.event(e);
    const angles: [ReplayAngle, string][] = [['orbit', '环绕'], ['front', '正面'], ['side', '侧面'], ['top', '俯视'], ['low', '低机位']];
    const seg = h('div', { class: 'seg' }, angles.map(([a, t]) => { const b = h('button', { type: 'button', id: `ang-${a}`, class: a === 'orbit' ? 'on' : '', onclick: () => { v.replay!.angle = a; for (const x of seg.children) x.classList.toggle('on', x === b); } }, t); return b; }));
    const speeds: [number, string][] = [[0.25, '¼×'], [0.5, '½×'], [1, '1×'], [2, '2×']];
    const sp = h('div', { class: 'seg' }, speeds.map(([x, t]) => { const b = h('button', { type: 'button', class: x === 1 ? 'on' : '', onclick: () => { v.replay!.speed = x; this.snd.rate = Math.max(0.6, Math.min(1, x)); for (const q of sp.children) q.classList.toggle('on', q === b); } }, t); return b; }));
    const R = v.replay!;
    const line = h('input', { type: 'range', min: String(R.from), max: String(R.to), value: String(R.from), 'aria-label': '回放进度', id: 'replay-line' });
    line.addEventListener('input', () => v.seek(Number(line.value)));
    const pp = h('button', { class: 'tog', type: 'button', 'aria-label': '播放或暂停', id: 'replay-play' }, icon('pause'));
    pp.addEventListener('click', () => { const x = v.replay!; if (x.t >= x.to) { v.seek(x.from); x.paused = false; } else x.paused = !x.paused; });
    const bar = h('div', { class: 'replaybar' }, h('div', { class: 'row' }, pp, line), h('div', { class: 'row wrap' }, seg, sp, button('返回结算', () => { this.onFrame = null; v.stopReplay(); this.snd.rate = 1; bar.remove(); back(); }, { icon: 'close', cls: 'small', id: 'replay-close' })));
    this.ui.append(bar);
    let shown = '';
    this.onFrame = () => { const x = v.replay; if (!x) return; if (document.activeElement !== line || !x.paused) line.value = String(x.t); const ic = x.paused || x.t >= x.to ? 'play' : 'pause'; if (ic !== shown) { shown = ic; pp.replaceChildren(icon(ic)); } };
  }

  // ───────────── 数据操作 ─────────────

  buy(id: ToolId): boolean {
    let ok = false;
    void this.store.update((s) => { const n = buyTool(s, id); ok = !!n; return n ?? s; });
    this.snd.ui(ok ? 'buy' : 'error');
    return ok;
  }
  readMail(id: string): void { void this.store.update((s) => (s.mailsRead.includes(id) ? s : { ...s, mailsRead: [...s.mailsRead, id] })); }

  setSettings(p: Partial<Settings>): void {
    void this.store.update((s) => ({ ...s, settings: { ...s.settings, ...p } }));
    this.applySettings();
    if ('quality' in p) {
      this.resize();
      this.play_?.applySettings();
      if (this.backdrop) { const { s, v } = this.backdrop; const n = new View(this.renderer, s, p.quality!); n.mode = 'orbit'; n.drone = v.drone; v.dispose(); this.backdrop.v = n; }
      this.resize();
    } else this.play_?.applySettings();
  }
  private applySettings(): void { const s = this.save().settings; void loadTextures(s.quality); this.snd.setVolumes(s.master, s.sfx, s.ambient); }

  exportSave(): void {
    const url = URL.createObjectURL(new Blob([exportSave(this.save())], { type: 'application/json' }));
    const a = h('a', { href: url, download: `拆除模拟器存档-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async importSave(text: string): Promise<string | null> {
    let s: SaveData;
    try { s = importSave(text); } catch (e) { return e instanceof Error ? e.message : '文件无法识别'; }
    await this.store.replace(s);
    this.applySettings();
    this.refresh();
    return null;
  }
  async resetSave(): Promise<void> { await this.store.reset(); this.refresh(); }

  /** 数据整体变化后刷新当前页面；在工地上导入或重置则直接离场 */
  private refresh(): void {
    if (this.play_) this.leave();
    if (this.ui.querySelector('.terminal')) this.terminal('jobs'); else this.menu();
  }
}
