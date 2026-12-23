import type { Q4, V3 } from '../core/math';
import { type FxEvent, type Piece, type Simulation } from '../sim/simulation';

const STRIDE = 8; // tick + pos3 + quat4
const EVERY = 2; // 每 2 tick 采样一次（30 Hz）
const MAX_SAMPLES = 900_000;

class Track {
  buf = new Float32Array(STRIDE * 4);
  n = 0;
  cursor = 0;
  constructor(readonly piece: Piece) {}
  push(t: number, p: V3, q: Q4): void {
    if ((this.n + 1) * STRIDE > this.buf.length) { const b = new Float32Array(this.buf.length * 2); b.set(this.buf); this.buf = b; }
    this.buf.set([t, p.x, p.y, p.z, q.x, q.y, q.z, q.w], this.n * STRIDE);
    this.n++;
  }
}

/**
 * 倒塌录像：只记录真实模拟得到的位姿和事件，回放时换机位重新渲染。
 * 静止构件不占采样，所以几十秒的倒塌也只要十几 MB。
 */
export class Recorder {
  readonly tracks: Track[] = [];
  readonly events: { t: number; e: FxEvent }[] = [];
  private total = 0;
  full = false;

  constructor(private sim: Simulation) {}

  capture(): void {
    const s = this.sim;
    for (let i = this.tracks.length; i < s.pieces.length; i++) {
      const pc = s.pieces[i];
      const tr = new Track(pc);
      tr.push(pc.born, s.piecePos(pc), s.pieceRot(pc));
      this.tracks.push(tr);
    }
    if (this.full || s.tick % EVERY !== 0) return;
    for (const b of s.bodies) {
      if (!b.dynamic || (!b.awake && b.still > 2)) continue;
      for (const pc of b.pieces) {
        const tr = this.tracks[pc.id];
        const p = s.piecePos(pc), q = s.pieceRot(pc);
        const o = (tr.n - 1) * STRIDE;
        // 静止后重新动起来：补一个“保持原位”的采样，避免插值出缓慢漂移
        if (s.tick - tr.buf[o] > EVERY * 2) tr.push(s.tick - EVERY, { x: tr.buf[o + 1], y: tr.buf[o + 2], z: tr.buf[o + 3] }, { x: tr.buf[o + 4], y: tr.buf[o + 5], z: tr.buf[o + 6], w: tr.buf[o + 7] });
        tr.push(s.tick, p, q);
        this.total++;
      }
    }
    if (this.total > MAX_SAMPLES) this.full = true;
  }

  event(e: FxEvent): void { if (!this.full && e.t !== 'crack') this.events.push({ t: this.sim.tick, e }); }

  /** 取某时刻位姿；不存在则返回 false */
  pose(id: number, t: number, p: V3, q: Q4): boolean {
    const tr = this.tracks[id];
    if (!tr) return false;
    const pc = tr.piece;
    if (t < pc.born || (pc.dead >= 0 && t >= pc.dead)) return false;
    const b = tr.buf;
    let i = tr.cursor;
    if (i >= tr.n || b[i * STRIDE] > t) i = 0;
    while (i + 1 < tr.n && b[(i + 1) * STRIDE] <= t) i++;
    tr.cursor = i;
    const o = i * STRIDE;
    if (i + 1 >= tr.n) {
      p.x = b[o + 1]; p.y = b[o + 2]; p.z = b[o + 3];
      q.x = b[o + 4]; q.y = b[o + 5]; q.z = b[o + 6]; q.w = b[o + 7];
      return true;
    }
    const n = o + STRIDE;
    const f = (t - b[o]) / Math.max(1e-6, b[n] - b[o]);
    p.x = b[o + 1] + (b[n + 1] - b[o + 1]) * f;
    p.y = b[o + 2] + (b[n + 2] - b[o + 2]) * f;
    p.z = b[o + 3] + (b[n + 3] - b[o + 3]) * f;
    const d = b[o + 4] * b[n + 4] + b[o + 5] * b[n + 5] + b[o + 6] * b[n + 6] + b[o + 7] * b[n + 7];
    const s = d < 0 ? -1 : 1;
    q.x = b[o + 4] + (b[n + 4] * s - b[o + 4]) * f;
    q.y = b[o + 5] + (b[n + 5] * s - b[o + 5]) * f;
    q.z = b[o + 6] + (b[n + 6] * s - b[o + 6]) * f;
    q.w = b[o + 7] + (b[n + 7] * s - b[o + 7]) * f;
    const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
    q.x /= l; q.y /= l; q.z /= l; q.w /= l;
    return true;
  }
}
