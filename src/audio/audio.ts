import type { MatId } from '../core/materials';
import type { V3 } from '../core/math';
import { clamp } from '../core/math';
import type { LevelDef } from '../levels';
import type { FxEvent } from '../sim/simulation';

type UiSound = 'click' | 'back' | 'buy' | 'cash' | 'error' | 'star' | 'siren' | 'pickup' | 'spray' | 'place' | 'goal' | 'mail' | 'tick';

/** 全部声音由 WebAudio 实时合成，没有音频文件 */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private noise!: AudioBuffer;
  private voices = 0;
  private loops = new Map<string, { g: GainNode; stop: () => void }>();
  private ambient: { stop: () => void } | null = null;
  private vol = { master: 0.8, sfx: 0.9, ambient: 0.5 };
  private last: Record<string, number> = {};
  private ear: V3 = { x: 0, y: 0, z: 0 };
  private right: V3 = { x: 1, y: 0, z: 0 };
  /** 慢动作时整体降调 */
  rate = 1;

  /** 必须在用户手势里调用 */
  unlock(): void {
    if (!this.ctx) {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return;
      try { this.ctx = new C(); } catch { return; }
      const c = this.ctx;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 5;
      this.master = c.createGain();
      this.sfx = c.createGain();
      this.amb = c.createGain();
      this.sfx.connect(this.master);
      this.amb.connect(this.master);
      this.master.connect(comp).connect(c.destination);
      this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolumes(master: number, sfx: number, ambient: number): void { this.vol = { master, sfx, ambient }; this.applyVolumes(); }
  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.master, t, 0.05);
    this.sfx.gain.setTargetAtTime(this.vol.sfx, t, 0.05);
    this.amb.gain.setTargetAtTime(this.vol.ambient, t, 0.05);
  }
  suspend(on: boolean): void { if (!this.ctx) return; if (on) void this.ctx.suspend(); else void this.ctx.resume(); }
  listener(p: V3, yaw: number): void { this.ear = p; this.right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) }; }

  private space(p: V3 | null, r = 20): { g: number; pan: number } {
    if (!p) return { g: 1, pan: 0 };
    const dx = p.x - this.ear.x, dy = p.y - this.ear.y, dz = p.z - this.ear.z;
    const d = Math.hypot(dx, dy, dz);
    return { g: 1 / (1 + (d / r) ** 1.7), pan: d > 0.5 ? clamp((dx * this.right.x + dz * this.right.z) / d, -1, 1) * 0.7 : 0 };
  }

  private out(gain: number, pan: number, dur: number): GainNode | null {
    const c = this.ctx;
    if (!c || this.voices > 42 || gain < 0.004) return null;
    const g = c.createGain();
    g.gain.value = gain;
    if (Math.abs(pan) > 0.02 && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p).connect(this.sfx); } else g.connect(this.sfx);
    this.voices++;
    setTimeout(() => { this.voices--; g.disconnect(); }, dur * 1000 + 150);
    return g;
  }

  /** 噪声爆发：起始频率滑到结束频率 */
  private burst(o: GainNode, type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, q = 0.8, at = 0): void {
    const c = this.ctx!, t = c.currentTime + at;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.playbackRate.value = this.rate;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(Math.max(20, f0 * this.rate), t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * this.rate), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.008, dur * 0.1));
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f).connect(g).connect(o);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.02);
  }

  private tone(o: GainNode, type: OscillatorType, f0: number, f1: number, dur: number, gain: number, at = 0): void {
    const c = this.ctx!, t = c.currentTime + at;
    const s = c.createOscillator();
    s.type = type;
    s.frequency.setValueAtTime(f0 * this.rate, t);
    s.frequency.exponentialRampToValueAtTime(Math.max(18, f1 * this.rate), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur);
    s.connect(g).connect(o);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  private limited(key: string, gap: number): boolean {
    const t = this.ctx?.currentTime ?? 0;
    if (t - (this.last[key] ?? -9) < gap) return true;
    this.last[key] = t;
    return false;
  }

  /** 材质敲击声，k 为力度 0..1 */
  private material(mat: MatId, k: number, p: V3 | null, r = 18): void {
    const { g, pan } = this.space(p, r);
    const o = this.out(g * (0.35 + 0.65 * k), pan, 1.1);
    if (!o) return;
    const v = 0.92 + Math.random() * 0.16;
    if (mat === 'steel') {
      for (const [f, a, d] of [[310, 0.22, 0.7], [873, 0.17, 0.55], [1427, 0.12, 0.4], [2311, 0.08, 0.28]]) this.tone(o, 'sine', f * v, f * v * 0.995, d * (0.5 + k), a);
      this.burst(o, 'highpass', 2600, 1800, 0.05, 0.3);
      this.tone(o, 'sine', 120, 60, 0.16, 0.45 * k);
    } else if (mat === 'glass') {
      for (let i = 0; i < 6; i++) { const f = 2100 + Math.random() * 4200; this.tone(o, 'sine', f, f * 0.98, 0.1 + Math.random() * 0.25, 0.08, Math.random() * 0.12); }
      this.burst(o, 'highpass', 4200, 2600, 0.22, 0.3);
    } else if (mat === 'wood') {
      this.tone(o, 'triangle', 240 * v, 150, 0.13, 0.5);
      this.burst(o, 'bandpass', 1300 * v, 500, 0.12, 0.45, 1.1);
    } else {
      const hi = mat === 'tile' ? 1900 : mat === 'brick' ? 1150 : 780;
      this.burst(o, 'bandpass', hi * v, hi * 0.35, 0.14 + 0.1 * k, 0.75, 0.7);
      this.burst(o, 'lowpass', 420, 120, 0.2 + k * 0.15, 0.7);
      this.tone(o, 'sine', 125 * v, 48, 0.17, 0.75);
      if (k > 0.5) this.burst(o, 'highpass', 3000, 2200, 0.3, 0.07, 0.7, 0.05);
    }
  }

  event(e: FxEvent): void {
    if (!this.ctx) return;
    if (e.t === 'hit') {
      if (e.tool === 'breaker') { if (!this.limited('br', 0.06)) this.material(e.mat, 0.35, e.pos); return; }
      this.material(e.mat, e.tool === 'ball' ? 1 : 0.7, e.pos, e.tool === 'ball' ? 34 : 18);
      if (e.tool === 'ball') { const s = this.space(e.pos, 34), o = this.out(s.g, s.pan, 0.8); if (o) { this.tone(o, 'sine', 90, 34, 0.55, 1); this.burst(o, 'lowpass', 700, 90, 0.5, 0.9); } }
    } else if (e.t === 'break') {
      if (!this.limited('bk' + e.mat, 0.035)) this.material(e.mat, clamp(0.3 + e.size * 0.25, 0.3, 1), e.pos, 26);
    } else if (e.t === 'impact') {
      const k = clamp((Math.log10(Math.max(10, e.energy)) - 2.6) / 3.2, 0, 1);
      if (k < 0.08 || this.limited('im', 0.03)) return;
      const s = this.space(e.pos, 30), o = this.out(s.g * (0.2 + k * 0.9), s.pan, 1);
      if (!o) return;
      this.tone(o, 'sine', 110 - 45 * k, 30, 0.22 + 0.4 * k, 0.9);
      this.burst(o, 'lowpass', 500 + 500 * k, 80, 0.25 + 0.5 * k, 0.75);
      if (e.mat === 'steel') this.tone(o, 'sine', 420, 415, 0.5, 0.12);
    } else if (e.t === 'splash') {
      const k = clamp((Math.log10(Math.max(10, e.mass * e.v)) - 2.2) / 3, 0, 1);
      if (k < 0.05 || this.limited('sp', 0.07)) return;
      const s = this.space(e.pos, 34), o = this.out(s.g * (0.25 + 0.8 * k), s.pan, 2.4);
      if (!o) return;
      this.burst(o, 'lowpass', 900 + 700 * k, 120, 0.3 + 0.5 * k, 0.8);
      this.burst(o, 'highpass', 1500, 3200, 0.8 + 1.1 * k, 0.32, 0.6, 0.06);
      this.tone(o, 'sine', 80, 38, 0.35, 0.5 * k);
    } else if (e.t === 'explosion') {
      const s = this.space(e.pos, 60), o = this.out(s.g * (0.75 + 0.15 * e.power), s.pan, 2.6);
      if (!o) return;
      this.burst(o, 'lowpass', 5200, 60, 1.9, 1.15, 0.6);
      this.burst(o, 'bandpass', 1800, 200, 0.28, 0.9);
      this.tone(o, 'sine', 95, 24, 0.95, 1.1);
      this.burst(o, 'lowpass', 220, 50, 2.3, 0.5, 0.7, 0.12);
    } else if (e.t === 'collapse') {
      if (this.limited('co', 0.25)) return;
      const k = clamp(Math.log10(e.mass) - 3, 0.1, 2.4) / 2.4;
      this.creak(e.pos, 0.7);
      const s = this.space(e.pos, 45), o = this.out(s.g * (0.3 + 0.5 * k), s.pan, 3.6);
      if (o) { this.burst(o, 'lowpass', 160, 45, 1.6 + 1.8 * k, 1.1, 0.9); this.burst(o, 'bandpass', 380, 150, 1.2 + 1.2 * k, 0.35, 0.6, 0.15); }
    } else if (e.t === 'crack') {
      if (this.limited('cr', 0.11)) return;
      if (Math.random() < 0.25) this.creak(e.pos, 0.35);
      const s = this.space(e.pos, 20), o = this.out(s.g * 0.4, s.pan, 0.3);
      if (o) { this.burst(o, 'highpass', 1700 + Math.random() * 1500, 900, 0.045, 0.7); this.burst(o, 'bandpass', 700, 300, 0.08, 0.35, 2, 0.02); }
    }
  }

  /** 结构吱嘎声：锯齿波经带通缓慢滑动 */
  private creak(p: V3, k: number): void {
    if (this.limited('ck', 0.7)) return;
    const s = this.space(p, 26), o = this.out(s.g * k * 0.5, s.pan, 1.6);
    if (!o) return;
    const c = this.ctx!, t = c.currentTime;
    const os = c.createOscillator();
    os.type = 'sawtooth';
    const f0 = 60 + Math.random() * 50;
    os.frequency.setValueAtTime(f0, t);
    for (let i = 1; i < 9; i++) os.frequency.linearRampToValueAtTime(f0 * (0.8 + Math.random() * 0.6), t + i * 0.13);
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 7;
    f.frequency.setValueAtTime(480, t);
    f.frequency.linearRampToValueAtTime(820, t + 0.5);
    f.frequency.linearRampToValueAtTime(360, t + 1.2);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.7, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
    os.connect(f).connect(g).connect(o);
    os.start(t);
    os.stop(t + 1.35);
  }

  ui(k: UiSound, i = 0): void {
    if (!this.ctx) return;
    const o = this.out(0.5, 0, 1.4);
    if (!o) return;
    const seq = (type: OscillatorType, fs: number[], step: number, dur: number, g: number): void => fs.forEach((f, n) => this.tone(o, type, f, f, dur, g, n * step));
    switch (k) {
      case 'click': this.tone(o, 'triangle', 520, 380, 0.05, 0.35); this.burst(o, 'highpass', 3000, 2000, 0.02, 0.15); break;
      case 'back': this.tone(o, 'triangle', 380, 240, 0.07, 0.35); break;
      case 'buy': seq('triangle', [392, 523, 784], 0.07, 0.2, 0.35); this.burst(o, 'highpass', 5000, 3500, 0.12, 0.12, 0.7, 0.14); break;
      case 'cash': seq('sine', [1318, 1760], 0.06, 0.24, 0.22); this.burst(o, 'highpass', 6000, 4500, 0.07, 0.14); break;
      case 'error': seq('square', [180, 140], 0.09, 0.12, 0.14); break;
      case 'star': seq('triangle', [[523, 784], [659, 988], [784, 1318]][clamp(i, 0, 2)], 0.08, 0.5, 0.35); break;
      case 'goal': seq('triangle', [523, 659, 784, 1046], 0.09, 0.34, 0.28); break;
      case 'siren': for (let n = 0; n < 3; n++) { this.tone(o, 'sawtooth', 560, 830, 0.24, 0.12, n * 0.5); this.tone(o, 'sawtooth', 830, 560, 0.24, 0.12, n * 0.5 + 0.25); } break;
      case 'pickup': seq('sine', [880, 1174, 1568], 0.06, 0.26, 0.26); break;
      case 'spray': this.burst(o, 'highpass', 5200, 4300, 0.13, 0.22); break;
      case 'place': this.tone(o, 'square', 900, 900, 0.05, 0.1); this.tone(o, 'square', 1250, 1250, 0.06, 0.1, 0.07); this.burst(o, 'lowpass', 600, 200, 0.06, 0.4); break;
      case 'mail': seq('sine', [988, 1318], 0.1, 0.3, 0.2); break;
      case 'tick': this.tone(o, 'square', 1500, 1500, 0.03, 0.08); break;
    }
  }

  swoosh(): void { const o = this.out(0.3, 0, 0.3); if (o) this.burst(o, 'bandpass', 500, 1500, 0.18, 0.5, 1.2); }

  /** 持续声：breaker（凿击机）、engine（履带车） */
  loop(name: 'breaker' | 'engine', on: boolean, k = 1): void {
    const c = this.ctx;
    if (!c) return;
    const cur = this.loops.get(name);
    if (!on) { if (cur) { cur.stop(); this.loops.delete(name); } return; }
    if (cur) { cur.g.gain.setTargetAtTime(0.1 + 0.16 * k, c.currentTime, 0.08); return; }
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.setTargetAtTime(0.2, c.currentTime, 0.06);
    g.connect(this.sfx);
    const nodes: AudioScheduledSourceNode[] = [];
    const osc = (type: OscillatorType, f: number, to: AudioNode): OscillatorNode => { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.connect(to); o.start(); nodes.push(o); return o; };
    if (name === 'breaker') {
      const len = Math.floor(c.sampleRate * 0.5), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      const n = 6;
      for (let i = 0; i < len; i++) { const x = ((i / len) * n) % 1, t = (x * 0.5) / n; d[i] = Math.exp(-t * 95) * ((Math.random() * 2 - 1) * 0.55 + Math.sin(t * 6283 * 0.62) * 0.4 + Math.sin(t * 6283 * 0.11) * 0.8); }
      const s = c.createBufferSource();
      s.buffer = buf; s.loop = true; s.connect(g); s.start(); nodes.push(s);
    } else {
      const f = c.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 260; f.connect(g);
      osc('sawtooth', 41, f); osc('sawtooth', 62.5, f); osc('square', 20.5, f);
    }
    this.loops.set(name, { g, stop: () => { const t = c.currentTime; g.gain.setTargetAtTime(0.0001, t, 0.06); for (const x of nodes) x.stop(t + 0.35); setTimeout(() => g.disconnect(), 500); } });
  }

  /** 关卡环境声：风 + 鸟鸣 / 虫鸣 / 城市底噪 */
  startAmbient(level: Pick<LevelDef, 'theme' | 'time'> | null): void {
    this.ambient?.stop();
    this.ambient = null;
    const c = this.ctx;
    if (!c || !level) return;
    const wind = c.createBufferSource();
    wind.buffer = this.noise; wind.loop = true; wind.playbackRate.value = 0.5;
    const f = c.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = level.theme === 'city' ? 190 : 320;
    const g = c.createGain();
    g.gain.value = level.theme === 'city' ? 0.3 : 0.17;
    const lfo = c.createOscillator(), lg = c.createGain();
    lfo.frequency.value = 0.11; lg.gain.value = 0.06;
    lfo.connect(lg).connect(g.gain);
    wind.connect(f).connect(g).connect(this.amb);
    wind.start(); lfo.start();
    const chirp = (): void => {
      if (c.state !== 'running') return;
      const o = c.createGain();
      o.gain.value = 0.16;
      o.connect(this.amb);
      const r = this.rate; this.rate = 1;
      if (level.time === 'dusk') for (let i = 0; i < 7; i++) this.tone(o, 'sine', 4300, 4250, 0.035, 0.22, i * 0.055);
      else if (level.theme === 'city') { const b = 330 + Math.random() * 90; this.tone(o, 'triangle', b, b * 0.98, 0.35, 0.14); }
      else { const b = 2300 + Math.random() * 1300; for (let i = 0; i < 2 + Math.random() * 4; i++) this.tone(o, 'sine', b * (1 + Math.random() * 0.25), b * 0.85, 0.09, 0.28, i * 0.13); }
      this.rate = r;
      setTimeout(() => o.disconnect(), 1800);
    };
    const id = setInterval(() => { if (Math.random() < 0.5) chirp(); }, 2300);
    this.ambient = { stop: () => { clearInterval(id); wind.stop(); lfo.stop(); g.disconnect(); } };
  }

  stopLoops(): void { for (const l of this.loops.values()) l.stop(); this.loops.clear(); }
}
