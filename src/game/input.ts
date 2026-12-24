import type { MoveInput } from './session';

export interface InputHost {
  /** 视角拖动（弧度前的像素量） */
  look(dx: number, dy: number, touch: boolean): void;
  zoom(f: number): void;
  pan(dx: number, dy: number): void;
  /** 使用工具：按下 / 松开；locked 时准星在屏幕中心 */
  useDown(): void;
  useUp(): void;
  key(code: string): boolean;
  lockChanged(on: boolean): void;
  /** 当前是否是第一人称 / 驾驶（决定手势含义） */
  firstPerson(): boolean;
  active(): boolean;
}

/** 键鼠与触屏输入。触屏用指针事件区分左右半屏 */
export class Input {
  readonly keys = new Set<string>();
  /** 归一化准星坐标 */
  nx = 0;
  ny = 0;
  locked = false;
  touch = false;
  stick = { x: 0, z: 0, on: false };
  jump = false;
  run = false;
  private off: (() => void)[] = [];
  private pts = new Map<number, { x: number; y: number; sx: number; sy: number; t: number; role: 'look' | 'stick' | 'gesture'; moved: boolean; held: boolean; timer: number }>();
  private mouseUse = false;
  private mouseLook = false;
  private pinch = 0;
  lockFailed = false;

  constructor(private el: HTMLElement, private host: InputHost, private stickEl: HTMLElement, private knob: HTMLElement) {
    const on = <K extends keyof WindowEventMap>(t: EventTarget, k: K | string, f: (e: never) => void, o?: AddEventListenerOptions): void => { t.addEventListener(k, f as unknown as EventListener, o); this.off.push(() => t.removeEventListener(k, f as unknown as EventListener, o)); };
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (!host.active()) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F5'].includes(e.code) && e.code !== 'F5') e.preventDefault();
      if (!e.repeat && host.key(e.code)) { e.preventDefault(); return; }
      this.keys.add(e.code);
    });
    on(window, 'keyup', (e: KeyboardEvent) => { this.keys.delete(e.code); });
    on(window, 'blur', () => this.release());
    on(document, 'pointerlockchange', () => {
      // 锁定请求是异步的：批准下来时可能已经暂停或收工，这时要把鼠标还给界面
      if (document.pointerLockElement === el && !this.host.active()) { document.exitPointerLock(); return; }
      this.locked = document.pointerLockElement === el; if (this.locked) { this.nx = this.ny = 0; } this.host.lockChanged(this.locked); });
    on(document, 'pointerlockerror', () => { this.lockFailed = true; });
    on(el, 'contextmenu', (e: Event) => e.preventDefault());
    on(el, 'wheel', (e: WheelEvent) => { e.preventDefault(); if (host.active()) host.zoom(Math.sign(e.deltaY)); }, { passive: false });
    on(el, 'pointerdown', (e: PointerEvent) => this.down(e));
    on(window, 'pointermove', (e: PointerEvent) => this.move(e));
    on(window, 'pointerup', (e: PointerEvent) => this.up(e));
    on(window, 'pointercancel', (e: PointerEvent) => this.up(e));
  }

  private setAim(e: PointerEvent): void {
    const r = this.el.getBoundingClientRect();
    this.nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    this.ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
  }

  requestLock(): void {
    if (this.touch || this.lockFailed || this.locked) return;
    try {
      const p = this.el.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => { this.lockFailed = true; });
    } catch { this.lockFailed = true; }
  }
  exitLock(): void { if (document.pointerLockElement) document.exitPointerLock(); }

  private down(e: PointerEvent): void {
    if (!this.host.active()) return;
    if (e.pointerType === 'touch') {
      this.touch = true;
      e.preventDefault();
      const fp = this.host.firstPerson();
      const left = e.clientX < innerWidth * 0.42 && e.clientY > innerHeight * 0.35;
      const role = !fp ? 'gesture' : left && ![...this.pts.values()].some((p) => p.role === 'stick') ? 'stick' : 'look';
      const p = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), role, moved: false, held: false, timer: 0 } as const;
      const pt = { ...p, role: role as 'look' | 'stick' | 'gesture', timer: 0, moved: false, held: false };
      this.pts.set(e.pointerId, pt);
      if (role === 'stick') this.showStick(e.clientX, e.clientY);
      if (role === 'gesture') {
        if (this.pts.size === 1) {
          this.setAim(e);
          pt.timer = window.setTimeout(() => { if (!pt.moved && this.pts.size === 1) { pt.held = true; this.host.useDown(); } }, 260);
        } else { for (const q of this.pts.values()) { clearTimeout(q.timer); q.moved = true; if (q.held) { q.held = false; this.host.useUp(); } } this.pinch = this.span(); }
      }
      return;
    }
    if (e.button === 0) {
      if (!this.locked) this.setAim(e);
      if (this.host.firstPerson() && !this.locked && !this.lockFailed) { this.requestLock(); return; }
      this.mouseUse = true;
      this.host.useDown();
    } else { this.mouseLook = true; }
  }

  private span(): number { const a = [...this.pts.values()]; return a.length < 2 ? 0 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }

  private move(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(p.x - p.sx, p.y - p.sy) > 9) { p.moved = true; if (!p.held) clearTimeout(p.timer); }
      if (p.role === 'stick') {
        const R = 46, vx = p.x - p.sx, vy = p.y - p.sy, l = Math.hypot(vx, vy), k = l > R ? R / l : 1;
        this.stick = { x: (vx * k) / R, z: (vy * k) / R, on: true };
        this.run = l > R * 1.45;
        this.knob.style.transform = `translate(${vx * k}px, ${vy * k}px)`;
      } else if (p.role === 'look') this.host.look(dx, dy, true);
      else if (this.pts.size >= 2) {
        const s = this.span();
        if (this.pinch > 0 && s > 0) this.host.zoom((this.pinch - s) * 0.06);
        this.pinch = s;
        this.host.pan(dx / this.pts.size, dy / this.pts.size);
      } else if (p.held) this.setAim(e);
      else if (p.moved) this.host.look(dx, dy, true);
      return;
    }
    if (this.locked) {
      // 部分浏览器锁定指针后偶发几百像素的假位移，直接丢弃
      if (this.host.active() && Math.abs(e.movementX) < 300 && Math.abs(e.movementY) < 300) this.host.look(e.movementX, e.movementY, false);
      return;
    }
    if (e.target === this.el || this.mouseUse || this.mouseLook) this.setAim(e);
    if (this.mouseLook && this.host.active()) { if (e.shiftKey && !this.host.firstPerson()) this.host.pan(e.movementX, e.movementY); else this.host.look(e.movementX, e.movementY, false); }
  }

  private up(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      clearTimeout(p.timer);
      this.pts.delete(e.pointerId);
      if (p.role === 'stick') this.hideStick();
      else if (p.role === 'gesture') {
        if (p.held) this.host.useUp();
        else if (!p.moved && e.type === 'pointerup' && this.host.active()) { this.setAim(e); this.host.useDown(); this.host.useUp(); }
        this.pinch = 0;
      }
      return;
    }
    if (e.button === 0 && this.mouseUse) { this.mouseUse = false; this.host.useUp(); }
    if (e.button !== 0) this.mouseLook = false;
  }

  private showStick(x: number, y: number): void { this.stickEl.style.left = `${x}px`; this.stickEl.style.top = `${y}px`; this.stickEl.classList.add('on'); }
  private hideStick(): void { this.stick = { x: 0, z: 0, on: false }; this.run = false; this.knob.style.transform = ''; this.stickEl.classList.remove('on'); }

  /** arrows=false 时方向键留给铁球微调 */
  move3(arrows = true): MoveInput {
    const k = this.keys;
    const x = (k.has('KeyD') || (arrows && k.has('ArrowRight')) ? 1 : 0) - (k.has('KeyA') || (arrows && k.has('ArrowLeft')) ? 1 : 0);
    const z = (k.has('KeyS') || (arrows && k.has('ArrowDown')) ? 1 : 0) - (k.has('KeyW') || (arrows && k.has('ArrowUp')) ? 1 : 0);
    const j = this.jump || k.has('Space');
    return { x: this.stick.on ? this.stick.x : x, z: this.stick.on ? this.stick.z : z, run: this.run || k.has('ShiftLeft') || k.has('ShiftRight'), jump: j };
  }

  release(): void {
    this.keys.clear();
    for (const p of this.pts.values()) clearTimeout(p.timer);
    this.pts.clear();
    if (this.mouseUse) this.host.useUp();
    this.mouseUse = this.mouseLook = false;
    this.jump = false;
    this.hideStick();
  }

  dispose(): void { this.release(); for (const f of this.off) f(); }
}
