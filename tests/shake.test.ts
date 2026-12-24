import { describe, expect, it } from 'vitest';
import { CameraShake, SHAKE_MAX } from '../src/render/shake';

const DEG = Math.PI / 180;
/** 跑 sec 秒，返回每帧角度 */
function run(s: CameraShake, sec: number, each?: (t: number) => void): { pitch: number; yaw: number; roll: number }[] {
  const out = [];
  for (let i = 0; i < sec * 60; i++) { each?.(i / 60); out.push({ ...s.update(1 / 60) }); }
  return out;
}
const peak = (a: { pitch: number; yaw: number; roll: number }[]): number => Math.max(...a.map((o) => Math.hypot(o.pitch, o.yaw, o.roll)));

describe('镜头震动', () => {
  it('没有震源时镜头纹丝不动', () => expect(peak(run(new CameraShake(), 2))).toBe(0));

  it('近处爆炸：先明显一推，一秒半内停下', () => {
    const s = new CameraShake();
    s.impulse(1, 8, 75, 1);
    const a = run(s, 2.5);
    expect(peak(a.slice(0, 20))).toBeGreaterThan(0.35 * DEG);
    expect(peak(a.slice(90))).toBeLessThan(0.03 * DEG);
  });

  it('再多冲击叠加也不超过上限，横滚始终很小', () => {
    const s = new CameraShake();
    const a = run(s, 3, () => { for (let k = 0; k < 20; k++) s.impulse(1, 1, 75, 1); });
    for (const o of a) {
      expect(Math.abs(o.pitch)).toBeLessThanOrEqual(SHAKE_MAX.pitch);
      expect(Math.abs(o.yaw)).toBeLessThanOrEqual(SHAKE_MAX.yaw);
      expect(Math.abs(o.roll)).toBeLessThanOrEqual(SHAKE_MAX.roll);
    }
    expect(SHAKE_MAX.roll).toBeLessThan(0.5 * DEG);
  });

  it('长时间倒塌会越来越轻，不会一直晃', () => {
    const s = new CameraShake();
    const a = run(s, 8, () => s.rumble(1, 5, 70));
    const rms = (b: typeof a): number => Math.sqrt(b.reduce((q, o) => q + o.pitch ** 2 + o.yaw ** 2, 0) / b.length);
    expect(rms(a.slice(-120))).toBeLessThan(rms(a.slice(0, 120)) * 0.45);
  });

  it('远处的爆炸感觉不到，强度为 0 时完全关闭', () => {
    const far = new CameraShake();
    far.impulse(1, 80, 75);
    expect(peak(run(far, 1))).toBe(0);
    const off = new CameraShake();
    off.strength = 0;
    off.impulse(1, 2, 75); off.tool('breaker');
    expect(peak(run(off, 1))).toBe(0);
  });

  it('破碎锤只抖手上的工具，不抖镜头', () => {
    const s = new CameraShake();
    let hand = 0;
    const a = run(s, 2, () => { s.tool('breaker'); hand = Math.max(hand, Math.abs(s.hand.z)); });
    expect(peak(a)).toBe(0);
    expect(hand).toBeGreaterThan(0);
  });
});
