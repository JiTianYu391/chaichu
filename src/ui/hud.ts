import { TOOLS, type ToolId, ballStats, blastStats } from '../economy/tools';
import { checkGoal } from '../economy/settle';
import type { Session } from '../game/session';
import type { ToolView } from '../render/view';
import type { Charge } from '../sim/simulation';
import { button, h, icon, money } from './dom';

export type HudAction =
  | 'pause' | 'drone' | 'stress' | 'slow' | 'truck' | 'interact' | 'preview' | 'detonate' | 'undo' | 'clear' | 'fill'
  | 'ballSwing' | 'ballRelease' | 'ballRemove' | 'dozer';

export interface HudHost {
  act(a: HudAction): void;
  tool(t: ToolView): void;
  ballTurn(turn: number, lift: number): void;
  ballAngle(a: number): void;
  useDown(): void;
  useUp(): void;
  jump(on: boolean): void;
  removeCharge(id: number): void;
}

export const TOOL_ORDER: ToolView[] = ['hammer', 'breaker', 'ball', 'blast', 'dozer', 'spray'];
export const toolName = (t: ToolView): string => (t === 'spray' ? '喷漆' : t === 'none' ? '' : TOOLS[t].name);

/** 按住连续触发的小按钮 */
function repeat(ic: string, title: string, f: () => void): HTMLButtonElement {
  let id = 0;
  const stop = (): void => { clearInterval(id); id = 0; };
  const b = h('button', { class: 'mini', type: 'button', title, 'aria-label': title }, icon(ic));
  // 面板会随数值重建，松手事件挂在 window 上才收得到
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault(); stop(); f();
    let n = 0;
    id = window.setInterval(() => { if (++n > 5) f(); }, 60);
    for (const k of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(k, stop, { once: true });
  });
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') f(); });
  return b;
}

export class Hud {
  readonly root: HTMLElement;
  readonly stick: HTMLElement;
  readonly knob: HTMLElement;
  blast = { power: 1, delay: 0, step: 0.2 };
  private goalEls: { li: HTMLElement; val: HTMLElement; g: Session['level']['goals'][number]; main: boolean }[] = [];
  private toolEls = new Map<ToolView, HTMLButtonElement>();
  private timer: HTMLElement;
  private timerText: HTMLElement;
  private timerSub: HTMLElement;
  private bar: HTMLElement;
  private barText: HTMLElement;
  private cost: HTMLElement;
  private toasts: HTMLElement;
  private cross: HTMLElement;
  private ring: SVGCircleElement;
  private info: HTMLElement;
  private prompt: HTMLButtonElement;
  private panel: HTMLElement;
  private panelFor = '';
  private keysEl: HTMLElement;
  private toggles: Record<'drone' | 'stress' | 'slow', HTMLButtonElement>;
  private useBtn: HTMLButtonElement;
  private truckBtn: HTMLButtonElement;
  private way: HTMLElement;
  private wayArrow: HTMLElement;
  private wayText: HTMLElement;
  private coach: HTMLElement;
  private legend: HTMLElement;
  private lockTip: HTMLElement;

  constructor(private s: Session, private host: HudHost, parent: HTMLElement) {
    const L = s.level;
    const top = (a: HudAction, ic: string, text: string, key: string): HTMLButtonElement => h('button', { class: 'tog', type: 'button', title: `${text}（${key}）`, 'aria-label': text, onclick: () => host.act(a) }, icon(ic), h('span', null, text), h('kbd', null, key));
    this.toggles = { stress: top('stress', 'stress', '受力', 'T'), drone: top('drone', 'drone', '无人机', 'V'), slow: top('slow', 'slow', '慢动作', 'G') };
    const goals = h('ul', { class: 'goals' });
    if (!s.sandbox) for (const [g, main] of [...L.goals.map((x) => [x, true] as const), ...L.extras.map((x) => [x, false] as const)]) {
      const val = h('b');
      const li = h('li', { class: main ? 'main' : 'extra' }, h('i'), h('span', null, g.text), val);
      goals.append(li);
      this.goalEls.push({ li, val, g, main });
    }
    this.barText = h('b', null, '0%');
    this.bar = h('i');
    this.cost = h('span', { class: 'cost' });
    const card = h('section', { class: 'job' },
      h('header', { onclick: () => card.classList.toggle('open') }, h('h2', null, L.name), h('em', null, s.sandbox ? '沙盒' : L.tag), icon('down', 'fold')),
      h('div', { class: 'prog' }, h('span', null, '拆除'), h('div', { class: 'bar' }, this.bar), this.barText),
      goals, this.cost);
    this.timerText = h('strong');
    this.timerSub = h('span');
    this.timer = h('div', { class: 'timer' }, this.timerText, this.timerSub);
    this.toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 60 60');
    this.ring = document.createElementNS(ns, 'circle');
    for (const [k, v] of Object.entries({ cx: '30', cy: '30', r: '24', pathLength: '100', 'stroke-dasharray': '0 100' })) this.ring.setAttribute(k, v);
    svg.append(this.ring);
    this.cross = h('div', { class: 'cross' }, svg, h('i'));
    this.info = h('div', { class: 'info' });
    this.prompt = h('button', { class: 'prompt', type: 'button', hidden: true, onclick: () => host.act('interact') });
    this.panel = h('section', { class: 'panel', hidden: true });
    this.keysEl = h('div', { class: 'keys' });
    this.coach = h('section', { class: 'coach', hidden: true });
    this.legend = h('div', { class: 'legend', hidden: true }, h('span', null, '受力'), h('i'), h('small', null, '轻松'), h('small', null, '吃力'), h('small', null, '要断了'));
    this.lockTip = h('div', { class: 'locktip', hidden: true }, '点击画面开始操作');

    const bar = h('nav', { class: 'tools', 'aria-label': '工具' });
    TOOL_ORDER.forEach((t, i) => {
      const lv = t === 'spray' ? 1 : s.tools[t as ToolId];
      const b = h('button', { class: `tool ${lv ? '' : 'locked'}`, type: 'button', 'aria-label': toolName(t), title: `${toolName(t)}（${i + 1}）`, onclick: () => host.tool(t) }, icon(t), h('span', null, toolName(t)), h('kbd', null, i + 1), lv ? null : icon('lock', 'lk'));
      this.toolEls.set(t, b);
      bar.append(b);
    });

    this.stick = h('div', { class: 'stick' });
    this.knob = h('i');
    this.stick.append(this.knob);
    this.useBtn = h('button', { class: 'use', type: 'button', 'aria-label': '使用工具' }, icon('hammer'));
    this.useBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); this.useBtn.setPointerCapture(e.pointerId); this.useBtn.classList.add('on'); host.useDown(); });
    for (const k of ['pointerup', 'pointercancel']) this.useBtn.addEventListener(k, () => { this.useBtn.classList.remove('on'); host.useUp(); });
    const jump = h('button', { class: 'jump', type: 'button', 'aria-label': '跳' }, icon('jump'));
    jump.addEventListener('pointerdown', (e) => { e.preventDefault(); host.jump(true); });
    for (const k of ['pointerup', 'pointercancel', 'pointerleave']) jump.addEventListener(k, () => host.jump(false));

    this.truckBtn = button('回皮卡', () => host.act('truck'), { icon: 'truck', cls: 'ghost', title: '指路回皮卡，上车收工（R）', id: 'to-truck' });
    this.wayArrow = h('i');
    this.wayText = h('span');
    this.way = h('div', { class: 'way', hidden: true }, this.wayArrow, icon('truck'), this.wayText);

    this.root = h('div', { class: 'hud' },
      h('div', { class: 'leftcol' }, card, this.coach),
      h('div', { class: 'topright' }, h('div', { class: 'togs' }, this.toggles.stress, this.toggles.drone, this.toggles.slow, h('button', { class: 'tog', type: 'button', title: '暂停（Esc）', 'aria-label': '暂停', id: 'pause', onclick: () => host.act('pause') }, icon('pause'))), h('div', { class: 'jobacts' }, this.truckBtn), this.legend),
      this.way, this.timer, this.toasts, this.cross, this.info, this.lockTip,
      h('div', { class: 'bottom' }, bar), this.panel, this.prompt,
      this.keysEl, this.stick, h('div', { class: 'pads' }, jump, this.useBtn));
    parent.append(this.root);
    this.blast.power = blastStats(s.tools.blast).maxPower;
  }

  toast(text: string, kind: 'info' | 'good' | 'warn' = 'info'): void {
    const e = h('div', { class: `toast ${kind}` }, text);
    this.toasts.append(e);
    while (this.toasts.children.length > 3) this.toasts.firstChild!.remove();
    setTimeout(() => e.classList.add('out'), 3600);
    setTimeout(() => e.remove(), 4100);
  }

  setCoach(title: string | null, body = '', step = '', onSkip?: () => void): void {
    this.coach.hidden = !title;
    this.coach.replaceChildren();
    if (!title) return;
    this.coach.append(h('small', null, step), h('strong', null, title), h('p', null, body), h('button', { class: 'link', type: 'button', onclick: onSkip }, '跳过教学'));
  }

  /** 准星旁的进度环，0..1 */
  progress(x: number): void { this.ring.setAttribute('stroke-dasharray', `${Math.round(x * 100)} 100`); }

  /** at：无人机视角下跟随鼠标的像素位置；第一人称固定在准星下方 */
  aimInfo(text: string, ok: boolean, at: { x: number; y: number } | null = null): void {
    const st = this.info.style;
    if (at) {
      // 靠近右侧时让开工具面板，改到光标左边
      const w = this.info.offsetWidth, p = this.panel.hidden ? null : this.panel.getBoundingClientRect();
      const edge = p && at.y + 50 > p.top && at.y + 20 < p.bottom ? p.left : innerWidth;
      st.left = `${at.x + 18 + w > edge - 8 ? Math.max(12, at.x - w - 14) : at.x + 18}px`; st.top = `${at.y + 20}px`;
    } else if (st.left) st.left = st.top = '';
    if (this.info.textContent !== text) this.info.textContent = text; this.info.classList.toggle('no', !ok);
  }

  setTool(t: ToolView): void {
    for (const [k, e] of this.toolEls) e.classList.toggle('on', k === t);
    this.useBtn.replaceChildren(icon(t === 'none' ? 'hand' : t));
    this.panelFor = '';
  }

  mode(fp: boolean, driving: boolean, touch: boolean, locked: boolean, needLock: boolean): void {
    const c = this.root.classList;
    c.toggle('fp', fp); c.toggle('driving', driving); c.toggle('touch', touch); c.toggle('locked', locked);
    this.lockTip.hidden = !needLock;
    this.cross.hidden = !(fp && (touch || locked)) || driving;
    const k: [string, string][] = driving ? [['W A S D', '行驶'], ['E', '下车']] : fp ? [['W A S D', '走动'], ['Shift', '跑'], ['空格', '跳'], ['左键', '使用'], ['E', '互动'], ['V', '无人机'], ['Tab', '呼出鼠标']] : [['左键', '使用工具'], ['右键拖动', '转视角'], ['滚轮', '远近'], ['W A S D', '平移'], ['Q E', '升降'], ['V', '回到地面']];
    const sig = k.map((x) => x[1]).join();
    if (this.keysEl.dataset.sig !== sig) { this.keysEl.dataset.sig = sig; this.keysEl.replaceChildren(...k.map(([a, b]) => h('span', null, h('kbd', null, a), b))); }
  }

  /** 屏幕路标：目标在画面外时贴着边缘，箭头指过去。at 为 -1..1 的屏幕坐标 */
  waypoint(at: { x: number; y: number; behind: boolean } | null, dist: number, drone: boolean): void {
    this.way.hidden = !at;
    if (!at) return;
    const W = this.root.clientWidth, H = this.root.clientHeight;
    let x = at.x, y = at.y;
    if (at.behind) y = -Math.abs(y) - 1;
    const top = 150 / H, mx = 1 - 74 / W, my = 1 - 2 * Math.max(top, 0.2);
    const out = at.behind || Math.abs(x) > mx || y > my || y < -0.45;
    if (out) { const k = Math.max(Math.abs(x) / mx, y > 0 ? y / my : -y / 0.45, 1e-3); x /= k; y /= k; }
    this.way.style.transform = `translate(-50%, -50%) translate(${(((x + 1) / 2) * W).toFixed(1)}px, ${(((1 - y) / 2) * H).toFixed(1)}px)`;
    this.wayArrow.style.transform = out ? `rotate(${Math.atan2(x * W, y * H).toFixed(3)}rad)` : 'rotate(3.1416rad)';
    const t = drone ? `皮卡 ${Math.round(dist)} 米 · 先收回无人机` : `皮卡 ${Math.round(dist)} 米`;
    if (this.wayText.textContent !== t) this.wayText.textContent = t;
  }

  setPrompt(text: string | null, ic = 'hand', key = true): void {
    this.prompt.hidden = !text;
    this.prompt.classList.toggle('nokey', !key);
    if (text && this.prompt.dataset.t !== text) { this.prompt.dataset.t = text; this.prompt.replaceChildren(icon(ic), h('span', null, text), h('kbd', null, 'E')); }
  }

  update(tool: ToolView, st: { stress: boolean; drone: boolean; slow: boolean; driving: boolean; guide: boolean }): void {
    const s = this.s, m = s.sim.metrics;
    for (const k of ['stress', 'drone', 'slow'] as const) { this.toggles[k].classList.toggle('on', st[k]); this.toggles[k].setAttribute('aria-pressed', String(st[k])); }
    this.legend.hidden = !st.stress;
    const p = Math.floor(m.demolished * 100 + 1e-6);
    this.barText.textContent = `${p}%`;
    this.bar.style.width = `${Math.min(100, p)}%`;
    if (!s.sandbox) {
      const r = s.result();
      for (const e of this.goalEls) {
        const c = checkGoal(e.g, r, s.level);
        // “不超过”类目标在动工前就算达成会误导，等有拆除量再打勾
        const early = (e.g.type === 'neighbor' || e.g.type === 'budget' || e.g.type === 'time' || e.g.type === 'evac') && m.demolished < 0.05;
        e.val.textContent = early || (e.g.type === 'zone' && m.demolished < 0.05) ? '—' : c.value;
        e.li.classList.toggle('ok', c.ok && !early);
        e.li.classList.toggle('bad', !c.ok && (e.g.type === 'neighbor' || e.g.type === 'budget' || (e.g.type === 'time' && s.alarmTick >= 0)));
      }
      this.cost.textContent = `耗材 ${money(s.consumables)}`;
    } else this.cost.textContent = '不计费 · 无奖励';
    // 计时
    const T = this.timer;
    if (s.sandbox || s.level.alarm <= 0) { T.className = 'timer calm'; this.timerText.textContent = s.sandbox ? '自由拆除' : '不限时'; this.timerSub.textContent = ''; }
    else if (s.alarmTick < 0) { T.className = 'timer calm'; this.timerText.textContent = '规划阶段'; this.timerSub.textContent = `不限时，触发警报后 ${s.level.alarm} 秒`; }
    else {
      const left = s.alarmLeft;
      T.className = `timer ${left < 0 ? 'late' : left < 20 ? 'hot' : 'run'}`;
      const v = Math.abs(left);
      this.timerText.textContent = `${left < 0 ? '+' : ''}${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;
      this.timerSub.textContent = left < 0 ? `超时罚款 ${money(-Math.min(-left * s.level.lateFee, s.level.fee * 0.5))}` : '巡查队到场倒计时';
    }
    this.truckBtn.classList.toggle('on', st.guide);
    this.truckBtn.setAttribute('aria-pressed', String(st.guide));
    this.toolPanel(tool, st.driving);
  }

  private toolPanel(tool: ToolView, driving: boolean): void {
    const s = this.s, host = this.host;
    const b = s.sim.ball;
    let sig: string = tool;
    if (tool === 'ball') sig = `ball-${b?.mode ?? 'none'}`;
    if (tool === 'blast') sig = `blast-${s.sim.detonateTick >= 0}-${s.sim.charges.map((c) => `${c.id}:${c.delay.toFixed(2)}:${c.power}`).join()}-${this.blast.power}-${this.blast.delay}-${this.blast.step}`;
    if (tool === 'dozer') sig = `dozer-${driving}-${!!s.vehicle}`;
    if (sig === this.panelFor) { if (tool === 'ball' && b?.mode === 'hold') { const r = this.panel.querySelector('input'); if (r && document.activeElement !== r) r.value = String(Math.round(b.angle * 100)); } return; }
    this.panelFor = sig;
    const P = this.panel;
    P.hidden = false;
    P.className = `panel ${tool}`;
    if (tool === 'hammer' || tool === 'spray' || tool === 'breaker') { P.hidden = true; return; }
    if (tool === 'dozer') { P.replaceChildren(h('p', null, driving ? '用铲刀正面撞，速度越快越狠。' : '每秒 ¥4 油料，撞墙、推废墟都行。'), button(driving ? '下车' : s.vehicle ? '上车' : '呼叫推土机', () => host.act('dozer'), { icon: driving ? 'exit' : 'dozer', cls: 'small' })); return; }
    if (tool === 'ball') {
      const st = ballStats(s.tools.ball);
      if (!b || b.mode === 'free') P.replaceChildren(h('p', null, b ? '球已脱钩。瞄准下一个目标重新架设。' : `瞄准目标点一下，把吊车架到位。每次摆动 ${money(st.costPerSwing)}。`), ...(b ? [button('收回', () => host.act('ballRemove'), { cls: 'small ghost', icon: 'close' })] : []));
      else if (b.mode === 'hold') {
        const r = h('input', { type: 'range', min: '0', max: '135', value: String(Math.round(b.angle * 100)), 'aria-label': '拉高角度' });
        r.addEventListener('input', () => host.ballAngle(Number(r.value) / 100));
        P.replaceChildren(
          h('div', { class: 'row' }, h('label', null, '方位'), repeat('left', '方位向左', () => host.ballTurn(0.05, 0)), repeat('right', '方位向右', () => host.ballTurn(-0.05, 0)), h('label', null, '高度'), repeat('up', '升高', () => host.ballTurn(0, 0.12)), repeat('down', '降低', () => host.ballTurn(0, -0.12))),
          h('div', { class: 'row' }, h('label', null, '拉高'), r),
          h('div', { class: 'row' }, button('放开', () => host.act('ballSwing'), { cls: 'small', icon: 'ball' }), button('收回', () => host.act('ballRemove'), { cls: 'small ghost', icon: 'close' })),
          h('p', { class: 'tip' }, this.root.classList.contains('touch') ? '按住屏幕蓄力，松开就摆出去。' : '按住左键蓄力，松开就摆出去；方向键微调。'));
      } else P.replaceChildren(h('p', null, '摆到最快时脱钩，球会直飞出去。'), h('div', { class: 'row' }, button('脱钩', () => host.act('ballRelease'), { cls: 'small', icon: 'bolt' }), button('收回', () => host.act('ballRemove'), { cls: 'small ghost', icon: 'close' })));
      return;
    }
    if (tool === 'blast') {
      const st = blastStats(s.tools.blast), B = this.blast, cs = s.sim.charges;
      const num = (label: string, val: string, dec: () => void, inc: () => void): HTMLElement => h('div', { class: 'num' }, h('label', null, label), repeat('left', `${label}减小`, dec), h('b', null, val), repeat('right', `${label}增大`, inc));
      const r2 = (x: number): number => Math.round(x * 100) / 100;
      const armed = s.sim.detonateTick >= 0;
      const order = [...cs].sort((x, y) => x.delay - y.delay);
      const weak = armed ? new Set<number>() : s.sim.weakCharges();
      P.classList.toggle('warned', weak.size > 0);
      const item = (c: Charge, i: number): HTMLElement => h('li', null, h('b', null, i + 1), h('span', null, `威力 ${c.power}`, weak.has(c.id) ? h('em', null, '炸不断') : null),
        repeat('left', '提前', () => { c.delay = r2(Math.max(0, c.delay - 0.05)); }), h('span', { class: 'd' }, `${c.delay.toFixed(2)} s`), repeat('right', '推后', () => { c.delay = r2(Math.min(10, c.delay + 0.05)); }),
        h('button', { class: 'mini', type: 'button', 'aria-label': '删除点位', onclick: () => host.removeCharge(c.id) }, icon('trash')));
      const old = this.panel.querySelector('details');
      const wasOpen = old ? old.open : !this.root.classList.contains('touch');
      const kids: (Node | null)[] = [
        h('div', { class: 'row' }, num('威力', String(B.power), () => { B.power = Math.max(1, B.power - 1); }, () => { B.power = Math.min(st.maxPower, B.power + 1); }), num('延时', `${B.delay.toFixed(2)}s`, () => { B.delay = r2(Math.max(0, B.delay - 0.05)); }, () => { B.delay = r2(Math.min(10, B.delay + 0.05)); })),
        h('div', { class: 'row' }, num('每点递增', `${B.step.toFixed(2)}s`, () => { B.step = r2(Math.max(0, B.step - 0.05)); }, () => { B.step = r2(Math.min(2, B.step + 0.05)); }), h('span', { class: 'cnt' }, s.sandbox ? `${cs.length} 点` : `${cs.length}/${st.slots} 点 · ${money(s.chargeCost())}`)),
        cs.length ? h('details', { open: wasOpen }, h('summary', null, '点位与起爆顺序'), h('ol', null, order.map(item))) : h('p', { class: 'tip' }, '点构件布点，编号就是起爆顺序。布好一个，可以照样铺满同一层。'),
        weak.size ? h('p', { class: 'warn' }, `有 ${weak.size} 个点威力不够，构件炸不断。加大威力重布，或在同一根上再补一个。`) : null,
        cs.length ? h('div', { class: 'row' }, button('同层铺满（F）', () => host.act('fill'), { cls: 'small ghost', icon: 'plus', disabled: armed, id: 'fill' })) : null,
        h('div', { class: 'row' }, button('预览', () => host.act('preview'), { cls: 'small ghost', icon: 'play', disabled: !cs.length || armed }), button('撤销', () => host.act('undo'), { cls: 'small ghost', icon: 'back', disabled: !cs.length || armed }), button(armed ? '起爆中' : '起爆', () => host.act('detonate'), { cls: 'small danger', icon: 'bolt', disabled: !cs.length || armed, id: 'detonate' })),
      ];
      P.replaceChildren(...kids.filter((x): x is Node => !!x));
      return;
    }
    P.hidden = true;
  }

  dispose(): void { this.root.remove(); }
}
