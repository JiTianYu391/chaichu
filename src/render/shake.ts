import { clamp } from '../core/math';

/**
 * 镜头震动。做法参考虚幻引擎的镜头震动组件与常见的 trauma² 模型，并针对晕动做了限制：
 *  - 冲击：阻尼弹簧。被“推”一下，回弹一次就停，不来回晃；
 *  - 余震：平滑噪声（不是正弦），幅度按包络的平方衰减，几乎不带横滚；
 *  - 远近衰减，而且连续震动会“脱敏”：大楼塌很久时，只有开头最明显；
 *  - 只转镜头，不平移，第一人称不会穿墙；手上工具的抖动只作用在工具模型上。
 */
export interface ShakeOut { pitch: number; yaw: number; roll: number }

const DEG = Math.PI / 180;
/** 单轴上限：再大的爆炸也不超过这个角度 */
export const SHAKE_MAX: ShakeOut = { pitch: 1.1 * DEG, yaw: 0.8 * DEG, roll: 0.35 * DEG };

/** 一维值噪声，C1 连续，输出 -1..1 */
export function noise1(x: number, seed: number): number {
  const i = Math.floor(x), f = x - i;
  const h = (n: number): number => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return h(i) * (1 - u) + h(i + 1) * u;
}

class Spring {
  x = 0;
  v = 0;
  /** 频率 Hz 与阻尼比 */
  constructor(private f: number, private z: number) {}
  step(dt: number): void {
    const w = this.f * Math.PI * 2;
    for (let n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n; n > 0; n--) {
      this.v += (-w * w * this.x - 2 * this.z * w * this.v) * h;
      this.x += this.v * h;
    }
  }
  /** 使峰值约为 a 的冲量 */
  push(a: number): void { this.v += a * this.f * Math.PI * 2 * 1.75; }
}

export class CameraShake {
  /** 0..1，设置里的强度 */
  strength = 1;
  readonly out: ShakeOut = { pitch: 0, yaw: 0, roll: 0 };
  /** 手上工具的后坐：只移动工具模型 */
  readonly hand = { y: 0, z: 0, pitch: 0 };
  private p = new Spring(3.2, 0.5);
  private y = new Spring(2.8, 0.55);
  private hz = new Spring(5, 0.6);
  private want = 0;
  private env = 0;
  private dose = 0;
  private t = 0;
  private buzz = 0;

  /**
   * @param power 0..1 冲击强度
   * @param dist 距离（米），reach 为衰减到零的距离
   * @param side 震源在画面的左右（-1..1），决定偏航方向
   */
  impulse(power: number, dist: number, reach: number, side = 0): void {
    const near = clamp(1 - dist / reach, 0, 1);
    const k = clamp(power, 0, 1) * near * near * (3 - 2 * near) * this.gain();
    if (k < 0.01) return;
    this.p.push(0.8 * DEG * k);
    this.y.push(-0.5 * DEG * k * clamp(side, -1, 1));
    this.rumble(power * 0.8, dist, reach);
  }

  /** 持续的低沉震动（倒塌、滚落） */
  rumble(power: number, dist: number, reach: number): void {
    const near = clamp(1 - dist / reach, 0, 1);
    // 取最大值而不是累加：一百块砖同时落地也不会叠成地震
    this.want = Math.max(this.want, clamp(power, 0, 1) * near * near * (3 - 2 * near));
  }

  /** 工具命中：手上有后坐，镜头只轻轻点一下 */
  tool(kind: 'hammer' | 'breaker'): void {
    if (kind === 'hammer') { this.hz.push(0.05); this.p.push(0.14 * DEG * this.gain()); }
    else this.buzz = 0.12;
  }

  private gain(): number { return 1 / (1 + this.dose * 1.6); }

  update(dt: number): ShakeOut {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    // 包络：60 毫秒内升起，随后约 0.7 秒退去
    this.env += (this.want - this.env) * (1 - Math.exp(-dt / (this.want > this.env ? 0.05 : 0.28)));
    this.want = Math.max(0, this.want - dt * 1.5);
    this.dose = Math.max(0, this.dose + dt * (this.env * this.env * 2.2 - 0.22));
    this.p.step(dt); this.y.step(dt); this.hz.step(dt);
    const k = this.env * this.env * this.gain();
    const t = this.t;
    const s = this.strength;
    const cap = (v: number, m: number): number => m * Math.tanh(v / m);
    this.out.pitch = s * cap(this.p.x + k * 0.55 * DEG * (noise1(t * 9, 1) * 0.7 + noise1(t * 17, 2) * 0.3), SHAKE_MAX.pitch);
    this.out.yaw = s * cap(this.y.x + k * 0.4 * DEG * (noise1(t * 8, 3) * 0.7 + noise1(t * 15, 4) * 0.3), SHAKE_MAX.yaw);
    this.out.roll = s * cap(k * 0.22 * DEG * noise1(t * 6, 5), SHAKE_MAX.roll);
    this.buzz = Math.max(0, this.buzz - dt);
    const b = this.buzz > 0 ? s * 0.004 : 0;
    this.hand.z = this.hz.x + b * noise1(t * 40, 6);
    this.hand.y = b * noise1(t * 46, 7);
    this.hand.pitch = this.hz.x * 1.2;
    return this.out;
  }

  reset(): void {
    for (const q of [this.p, this.y, this.hz]) { q.x = 0; q.v = 0; }
    this.want = this.env = this.dose = this.buzz = 0;
  }
}
