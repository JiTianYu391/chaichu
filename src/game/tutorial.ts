import type { Play } from './play';

interface Step { title: string; body: (touch: boolean) => string; done: (t: Tutorial) => boolean }

const STEPS: Step[] = [
  { title: '先看看四周', body: (t) => (t ? '在屏幕右半边拖动，转动视角。' : '点一下画面，移动鼠标转动视角。'), done: (t) => t.look > 0.9 },
  { title: '走到老砖房跟前', body: (t) => (t ? '左下角按住拖动就是走路，推到底是跑。' : '用 W A S D 走路，按住 Shift 跑。'), done: (t) => { const p = t.play.s.player.pos; return Math.abs(p.x) < 6.4 && Math.abs(p.z) < 5.6; } },
  { title: '看清重量往哪儿走', body: (t) => (t ? '点右上角“受力”。' : '按 T 打开受力图。').concat('颜色越红的构件扛得越多，先拆它，上面才会塌。'), done: (t) => t.stress },
  { title: '抡大锤', body: (t) => (t ? '走近墙垛，按住右下角的大锤。' : '走近墙垛，对准后按住左键。').concat('先砸三下试试手感。'), done: (t) => t.hits >= 3 },
  { title: '放倒前墙', body: () => '把前墙的砖垛一个个砸断。圈梁没了支撑，屋顶会自己压下来。退远一点，当心砸到自己看不见路。', done: (t) => t.play.s.sim.metrics.demolished > 0.25 },
  { title: '拆够七成', body: () => '继续找还立着的墙垛。拆除进度在左上角。', done: (t) => t.play.s.goalReached },
  { title: '收工', body: (t) => (t ? '走回红色皮卡点“收工离场”，或直接点右上角“收工结算”。' : '走回红色皮卡按 E，或点右上角“收工结算”。').concat('想多赚，就再清理一会儿，屋里还有东西可以找。'), done: () => false },
];

/** 第一关的分步教学，按玩家真实操作推进 */
export class Tutorial {
  look = 0;
  stress = false;
  hits = 0;
  private i = -1;

  constructor(readonly play: Play, private skip: () => void) { this.next(); }
  looked(x: number): void { this.look += x; }
  stressed(): void { this.stress = true; }
  hammered(): void { this.hits++; }

  private next(): void {
    this.i++;
    const st = STEPS[this.i];
    if (!st) return;
    this.play.hud.setCoach(st.title, st.body(this.play.input.touch), `教学 ${this.i + 1}/${STEPS.length}`, () => { this.i = STEPS.length; this.play.hud.setCoach(null); this.skip(); });
  }

  update(): void {
    let guard = 0;
    while (STEPS[this.i]?.done(this) && guard++ < STEPS.length) this.next();
  }
}
