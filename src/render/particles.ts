import * as THREE from 'three';
import type { V3 } from '../core/math';
import type { DustSim } from './dust';
import { propMat } from './mats';

/** 可平铺的团絮噪声，烟尘的轮廓与明暗都取自它 */
function puffNoise(): THREE.DataTexture {
  const N = 128, d = new Uint8Array(N * N), G: number[][] = [4, 8, 16].map((n) => Array.from({ length: n * n }, () => Math.random()));
  const at = (g: number[], n: number, x: number, y: number): number => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), q = (p: number, r: number): number => g[((r % n) * n) + (p % n)];
    return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0;
    [4, 8, 16].forEach((n, k) => { const v = at(G[k], n, (x / N) * n, (y / N) * n); s += (k ? v : 1 - (v * 2 - 1) ** 2) * 0.42 ** k; }); // 低频取成一团团鼓包，高频只添毛边
    d[y * N + x] = Math.min(255, (s / 1.6) * 300 - 30);
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** 烟尘与火光：一个 Points 画烟尘（普通混合），一个画火光（叠加混合） */
class Cloud {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private dat: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private s0: Float32Array;
  private s1: Float32Array;
  private a0: Float32Array;
  private head = 0;
  private alive = 0;
  drag = 1.6;
  lift = 0;

  constructor(readonly cap: number, additive: boolean, uniforms: Record<string, THREE.IUniform>) {
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.dat = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.max = new Float32Array(cap).fill(1);
    this.s0 = new Float32Array(cap);
    this.s1 = new Float32Array(cap);
    this.a0 = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aDat', new THREE.BufferAttribute(this.dat, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aCol; attribute vec3 aDat; varying vec3 vC; varying vec2 vD; varying vec3 vG; uniform float uScale, uQuay;
        void main(){ vC = aCol; vD = aDat.yz; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float near = -mv.z, s = aDat.x;
          ${additive ? '' : 'vD.x *= smoothstep(0.2, 0.6 + 0.3 * s, near);'}
          // 片元离地高度 = 中心高度 + 屏幕偏移换回世界竖直方向，用来让烟尘贴地处渐隐，不留一刀切的边
          vG = vec3((position.y - (position.x > uQuay ? -1.75 : 0.0)) / max(0.01, s), viewMatrix[1][0], viewMatrix[1][1]);
          gl_Position = projectionMatrix * mv; gl_PointSize = aDat.y <= 0.0 ? 0.0 : min(1000.0, s * uScale / max(0.3, near)); }`,
      fragmentShader: additive ? /* glsl */ `
        varying vec3 vC; varying vec2 vD; uniform float uGain;
        void main(){
          vec2 p = gl_PointCoord - 0.5; float s = vD.y * 6.283, d = length(p), a = atan(p.y, p.x);
          float r = 0.42 + 0.045 * sin(a * 3.0 + s) + 0.03 * sin(a * 5.0 - s * 2.0);
          float k = smoothstep(r, r * 0.15, d) * vD.x;
          if (k < 0.004) discard;
          gl_FragColor = vec4(vC * uGain, k);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` : /* glsl */ `
        varying vec3 vC; varying vec2 vD; varying vec3 vG; uniform vec3 uAmb; uniform vec3 uSunC; uniform vec3 uSunV; uniform sampler2D uN;
        void main(){
          vec2 p = (gl_PointCoord - 0.5) * 2.0; p.y = -p.y; float d = length(p);
          if (d > 1.0) discard;
          vec2 o = vec2(vD.y * 7.3, vD.y * 3.1), q = p * 0.27 + o;
          float n = texture2D(uN, q).r, m = texture2D(uN, q * 2.7 + 0.37).r, f = n * 0.62 + m * 0.38, body = 1.0 - d;
          float k = smoothstep(0.02, 0.6, body + (f - 0.5) * 1.35 - 0.04) * smoothstep(0.0, 0.3, body) * vD.x;
          k *= smoothstep(-0.02, 0.22, vG.x + 0.5 * (p.x * vG.y + p.y * vG.z));
          if (k < 0.004) discard;
          // 当成一团鼓起的球面打光，噪声梯度让表面翻卷
          vec2 g = vec2(texture2D(uN, q + vec2(0.012, 0.0)).r - n, texture2D(uN, q + vec2(0.0, 0.012)).r - n);
          vec3 N = normalize(vec3(p * 0.62 - g * 6.5, sqrt(max(0.05, 1.0 - d * d))));
          float lit = clamp(dot(N, uSunV) * 0.55 + 0.45, 0.0, 1.0);
          vec3 c = vC * (uAmb * (0.8 + 0.2 * N.y) + uSunC * lit * lit * (0.55 + 0.6 * f));
          gl_FragColor = vec4(c, k);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }

  emit(p: V3, v: V3, life: number, s0: number, s1: number, alpha: number, c: THREE.Color): void {
    const i = this.head;
    this.head = (this.head + 1) % this.cap;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.col.set([c.r, c.g, c.b], i * 3);
    this.life[i] = this.max[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = alpha;
    this.dat[i * 3 + 2] = Math.random();
    this.alive = Math.max(this.alive, 1);
  }

  update(dt: number): void {
    if (!this.alive) return;
    let n = 0;
    const k = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const o = i * 3;
      if (this.life[i] <= 0) { this.dat[o + 1] = 0; continue; }
      n++;
      this.vel[o] *= k; this.vel[o + 1] = this.vel[o + 1] * k + this.lift * dt; this.vel[o + 2] *= k;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] = Math.max(this.pos[o] > SEA.quay ? -1.65 : 0.05, this.pos[o + 1] + this.vel[o + 1] * dt);
      this.pos[o + 2] += this.vel[o + 2] * dt;
      const t = 1 - this.life[i] / this.max[i];
      this.dat[o] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      this.dat[o + 1] = this.a0[i] * Math.min(1, t * 8) * (1 - t) * (1 - t * 0.3);
    }
    this.alive = n;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aCol.needsUpdate = true;
    g.attributes.aDat.needsUpdate = true;
    this.points.visible = n > 0;
  }

  clear(): void { this.life.fill(0); for (let i = 0; i < this.cap; i++) this.dat[i * 3 + 1] = 0; this.alive = 1; this.update(0.0001); }
}

/** 码头边缘的 x：外面是海，碎屑落到水面就没了 */
const SEA = { quay: 1e9 };

/** 只做视觉的小碎屑：弹道 + 落地停留后消失，不进物理引擎 */
class Bits {
  readonly mesh: THREE.InstancedMesh;
  private p: Float32Array;
  private v: Float32Array;
  private r: Float32Array;
  private life: Float32Array;
  private size: Float32Array;
  private head = 0;
  private m = new THREE.Matrix4();
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private any = false;

  constructor(readonly cap: number) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.7, 0.85), propMat(0xffffff, { rough: 0.95 }), cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.mesh.frustumCulled = false;
    this.p = new Float32Array(cap * 3); this.v = new Float32Array(cap * 3); this.r = new Float32Array(cap * 3);
    this.life = new Float32Array(cap); this.size = new Float32Array(cap);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < cap; i++) this.mesh.setMatrixAt(i, this.m);
  }

  emit(p: V3, v: V3, size: number, life: number, c: THREE.Color): void {
    const i = this.head;
    this.head = (this.head + 1) % this.cap;
    this.p.set([p.x, p.y, p.z], i * 3); this.v.set([v.x, v.y, v.z], i * 3);
    this.r.set([Math.random() * 6, Math.random() * 6, (Math.random() - 0.5) * 16], i * 3);
    this.life[i] = life; this.size[i] = size;
    this.mesh.setColorAt(i, c);
    this.mesh.instanceColor!.needsUpdate = true;
    this.any = true;
  }

  update(dt: number): void {
    if (!this.any) return;
    this.any = false;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.any = true;
      const o = i * 3;
      this.life[i] -= dt;
      this.v[o + 1] -= 9.8 * dt;
      for (let k = 0; k < 3; k++) this.p[o + k] += this.v[o + k] * dt;
      const h = this.size[i] * 0.35;
      if (this.p[o] > SEA.quay) { if (this.p[o + 1] < -1.7) this.life[i] = 0; } else if (this.p[o + 1] < h) {
        this.p[o + 1] = h;
        this.v[o + 1] = Math.abs(this.v[o + 1]) > 1 ? -this.v[o + 1] * 0.3 : 0;
        this.v[o] *= 0.6; this.v[o + 2] *= 0.6; this.r[o + 2] *= 0.5;
      }
      this.r[o] += this.r[o + 2] * dt;
      const s = this.life[i] <= 0 ? 0 : this.size[i] * Math.min(1, this.life[i] * 2);
      this.q.setFromEuler(this.e.set(this.r[o], this.r[o + 1], 0));
      this.m.compose(new THREE.Vector3(this.p[o], this.p[o + 1], this.p[o + 2]), this.q, new THREE.Vector3(s, s, s));
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void { for (let i = 0; i < this.cap; i++) if (this.life[i] > 0) this.life[i] = 0.0001; this.any = true; this.update(0.001); }
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const DUST: Record<string, number> = { brick: 0xc99a80, concrete: 0xcfcdc8, steel: 0xa9adb0, wood: 0xcdb48e, glass: 0xd4e4e8, tile: 0xb08c80, panel: 0xddd5c4, ground: 0xc9b99c };

export class Effects {
  readonly group = new THREE.Group();
  private uni = { uScale: { value: 800 }, uQuay: { value: 1e9 }, uAmb: { value: new THREE.Color(1, 1, 1) }, uSunC: { value: new THREE.Color(1, 1, 1) }, uSunV: { value: new THREE.Vector3(0, 1, 0) }, uN: { value: puffNoise() }, uGain: { value: 1 } };
  /** 中、高画质的三维流体烟尘；有它时大团的尘都交给它，贴片只画手边的小尘 */
  fluid: DustSim | null = null;
  readonly dust: Cloud;
  /** 大体量倒塌的滚滚尘云：单独一池，不会被零碎小尘挤掉 */
  readonly billows: Cloud;
  /** 溅起的水：有重力，散得快 */
  private spray: Cloud | null = null;
  private quota = 0;
  readonly fire: Cloud;
  readonly bits: Bits;
  private lights: { l: THREE.PointLight; t: number }[] = [];
  private c = new THREE.Color();
  density: number;

  /** scale：建筑体量，1 = 小楼，4 = 几千吨的大家伙 */
  constructor(q: 'low' | 'medium' | 'high', ambient: THREE.Color, sun: THREE.Color, private sunDir: THREE.Vector3, private exposure: number, readonly scale = 1) {
    this.uni.uAmb.value.copy(ambient);
    this.uni.uGain.value = 0.9 / Math.max(0.05, exposure);
    this.uni.uSunC.value.copy(sun).multiplyScalar(0.34);
    this.density = q === 'high' ? 1 : q === 'medium' ? 0.65 : 0.35;
    this.dust = new Cloud(q === 'high' ? 1600 : q === 'medium' ? 900 : 420, false, this.uni);
    this.dust.lift = 0.25;
    this.billows = new Cloud(q === 'high' ? 420 : q === 'medium' ? 260 : 110, false, this.uni);
    this.billows.drag = 0.5; this.billows.lift = 0.12;
    this.fire = new Cloud(q === 'low' ? 160 : 360, true, this.uni);
    this.fire.drag = 2.6;
    this.bits = new Bits(q === 'high' ? 900 : q === 'medium' ? 500 : 220);
    this.group.add(this.billows.points, this.dust.points, this.fire.points, this.bits.mesh);
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffa040, 0, 30, 1.6);
      this.group.add(l);
      this.lights.push({ l, t: 0 });
    }
  }

  /** 有水的关卡：给出码头边缘（没有海为 null） */
  setWater(quay: number | null): void {
    SEA.quay = this.uni.uQuay.value = quay ?? 1e9;
    this.spray = new Cloud(this.density > 0.5 ? 420 : 160, false, this.uni);
    this.spray.lift = -8.5; this.spray.drag = 0.7;
    this.group.add(this.spray.points);
  }

  setViewport(h: number, fov: number): void { this.uni.uScale.value = h / (2 * Math.tan((fov * Math.PI) / 360)); }

  private n(x: number): number { const v = x * this.density; return Math.floor(v) + (Math.random() < v % 1 ? 1 : 0); }

  puff(p: V3, mat: string, size: number, count: number, spread = 1): void {
    if (this.fluid && size > 0.9) {
      const v = spread * 1.4;
      this.fluid.splat({ x: p.x, y: Math.max(size * 0.4, p.y), z: p.z }, 0.7 + size * 0.75, { x: rnd(-v, v), y: rnd(0, v * 0.7), z: rnd(-v, v) }, 0.16 + 0.05 * count, 0, mat);
      count *= 0.3; size *= 0.7;
    }
    this.c.setHex(DUST[mat] ?? DUST.concrete);
    for (let i = this.n(count); i > 0; i--) {
      const g = rnd(0.88, 1.06);
      const c = this.c.clone().multiplyScalar(g);
      this.dust.emit(
        { x: p.x + rnd(-0.5, 0.5) * size, y: p.y + rnd(-0.4, 0.4) * size, z: p.z + rnd(-0.5, 0.5) * size },
        { x: rnd(-1, 1) * spread * 1.6, y: rnd(-0.1, 0.9) * spread, z: rnd(-1, 1) * spread * 1.6 },
        rnd(1.2, 3) * (0.8 + size * 0.2), rnd(0.4, 0.8) * size, rnd(1.8, 3) * size, rnd(0.3, 0.55), c,
      );
    }
  }

  /** 一团大尘云：从 p 出发沿 out 向外翻滚。每秒数量有上限，倒得再乱也不会糊满屏幕 */
  billow(p: V3, mat: string, out: V3, k = 1, thick = 1): void {
    if (this.fluid) {
      const G = this.scale * k, v = Math.sqrt(G), r = rnd(1.5, 2.3) * G, l = Math.hypot(out.x, out.z) || 1, sp = rnd(2, 7) * v;
      this.fluid.splat({ x: p.x + rnd(-0.4, 0.4) * r, y: Math.max(r * 0.3, p.y), z: p.z + rnd(-0.4, 0.4) * r }, r,
        { x: (out.x / l) * sp + rnd(-2, 2) * v, y: rnd(0.2, 2.2) * v, z: (out.z / l) * sp + rnd(-2, 2) * v }, 0.7 * thick, 5 * v * thick, mat, 0.4);
      return;
    }
    if (this.quota < 1) return;
    this.quota--;
    const G = this.scale * k, v = Math.sqrt(G), s0 = rnd(1.4, 2.4) * G, l = Math.hypot(out.x, out.z) || 1, sp = rnd(1.5, 6.5) * v;
    this.c.setHex(DUST[mat] ?? DUST.concrete).multiplyScalar(rnd(0.82, 1.02));
    this.billows.emit(
      { x: p.x + rnd(-0.6, 0.6) * s0, y: Math.max(s0 * 0.35, p.y), z: p.z + rnd(-0.6, 0.6) * s0 },
      { x: (out.x / l) * sp + rnd(-1.6, 1.6) * v, y: rnd(0.3, 2) * v, z: (out.z / l) * sp + rnd(-1.6, 1.6) * v },
      rnd(4.5, 9) * G ** 0.35, s0, rnd(4, 7) * G, rnd(0.55, 0.85) * thick, this.c,
    );
  }

  /** 贴地向外翻滚的尘浪 */
  roll(p: V3, mat: string, k: number): void {
    if (this.fluid) {
      const a = rnd(0, 6.283), v = rnd(1.5, 4) * (0.6 + k * 0.5), r = 1.3 + k * 0.9;
      this.fluid.splat({ x: p.x, y: r * 0.35, z: p.z }, r, { x: Math.cos(a) * v, y: 0.6, z: Math.sin(a) * v }, 0.4, 5 + 3 * k, mat, 0.3);
      return;
    }
    this.c.setHex(DUST[mat] ?? DUST.concrete);
    for (let i = this.n(1.5 + k * 3); i > 0; i--) {
      const a = rnd(0, 6.283), v = rnd(1.5, 4) * (0.6 + k * 0.5);
      this.dust.emit({ x: p.x + Math.cos(a) * 0.6, y: rnd(0.3, 1), z: p.z + Math.sin(a) * 0.6 }, { x: Math.cos(a) * v, y: rnd(0.2, 1.3), z: Math.sin(a) * v }, rnd(2.4, 5), rnd(1, 1.8), rnd(3.4, 6.2) * (0.7 + k * 0.25), rnd(0.32, 0.55), this.c.clone().multiplyScalar(rnd(0.9, 1.06)));
    }
  }

  debris(p: V3, color: number, count: number, speed: number, size: number, dir?: V3): void {
    this.c.setHex(color);
    for (let i = this.n(count); i > 0; i--) {
      const d = dir ?? { x: 0, y: 0, z: 0 };
      this.bits.emit(
        { x: p.x + rnd(-0.2, 0.2), y: p.y + rnd(-0.2, 0.2), z: p.z + rnd(-0.2, 0.2) },
        { x: (rnd(-1, 1) + d.x * 1.2) * speed, y: (rnd(0, 1.2) + d.y) * speed, z: (rnd(-1, 1) + d.z * 1.2) * speed },
        rnd(0.5, 1.3) * size, rnd(1.5, 4), this.c.clone().multiplyScalar(rnd(0.75, 1.1)),
      );
    }
  }

  /** 水花：中间冲起一根水柱，外圈一片往外翻的水幕，落回水面后留一层薄雾 */
  splash(p: V3, k: number): void {
    if (!this.spray) return;
    const v = 3 + k * 2.9, white = new THREE.Color(0xe3ecec), mist = new THREE.Color(0xcdd8d8);
    for (let i = this.n(14 + k * 26); i > 0; i--) {
      const a = rnd(0, 6.283), jet = Math.random() < 0.4, out = (jet ? rnd(0, 0.18) : rnd(0.35, 0.7)) * v, R = jet ? 0.3 : 0.4 + k * 0.55;
      this.spray.emit({ x: p.x + Math.cos(a) * R, y: p.y + 0.1, z: p.z + Math.sin(a) * R }, { x: Math.cos(a) * out, y: (jet ? rnd(0.7, 1.35) : rnd(0.45, 0.8)) * v, z: Math.sin(a) * out }, rnd(0.7, 1.2) + k * 0.35, 0.16 + 0.1 * k, rnd(0.5, 1) * (0.7 + k * 0.6), rnd(0.4, 0.75), white);
    }
    for (let i = this.n(2 + k * 4); i > 0; i--) { const a = rnd(0, 6.283); this.dust.emit({ x: p.x + Math.cos(a) * k, y: p.y + 0.6, z: p.z + Math.sin(a) * k }, { x: Math.cos(a) * v * 0.35, y: rnd(0.3, 0.8), z: Math.sin(a) * v * 0.35 }, rnd(1.6, 3), 0.8 + k * 0.4, 2.2 + k * 1.5, rnd(0.08, 0.16), mist); }
    this.debris({ x: p.x, y: p.y + 0.3, z: p.z }, 0xdfe9ea, 8 + k * 10, v * 0.8, 0.05 + 0.02 * k);
  }

  sparks(p: V3, n: V3, count: number): void {
    this.c.setHex(0xffc060);
    for (let i = this.n(count) + 2; i > 0; i--) this.fire.emit(p, { x: n.x * 4 + rnd(-3, 3), y: n.y * 4 + rnd(-1, 5), z: n.z * 4 + rnd(-3, 3) }, rnd(0.15, 0.45), 0.09, 0.02, 1, this.c);
  }

  explosion(p: V3, power: number): void {
    const s = 0.8 + power * 0.45;
    for (let i = this.n(26); i > 0; i--) {
      this.c.setHSL(rnd(0.04, 0.12), 1, rnd(0.45, 0.7));
      this.fire.emit(p, { x: rnd(-7, 7) * s, y: rnd(-2, 8) * s, z: rnd(-7, 7) * s }, rnd(0.18, 0.6), rnd(0.6, 1.2) * s, rnd(1.6, 3) * s, 0.9, this.c);
    }
    this.c.setHex(0xfff2c8);
    this.fire.emit(p, { x: 0, y: 0, z: 0 }, 0.16, 5 * s, 9 * s, 1, this.c);
    const smoke = new THREE.Color(0x6b655e);
    for (let i = this.n(16); i > 0; i--) this.dust.emit(p, { x: rnd(-5, 5) * s, y: rnd(0, 6) * s, z: rnd(-5, 5) * s }, rnd(1.2, 2.8), 0.7 * s, rnd(2.4, 4) * s, rnd(0.4, 0.7), smoke.clone().multiplyScalar(rnd(0.7, 1.3)));
    if (this.fluid) this.fluid.splat(p, 1.6 + s * 0.9, { x: 0, y: 2.5 * s, z: 0 }, 0.5, 26 * s, 'steel', 0.14);
    const l = this.lights.reduce((a, b) => (a.t < b.t ? a : b));
    l.l.position.set(p.x, p.y + 0.5, p.z);
    l.t = 1;
  }

  update(dt: number, cam: THREE.Camera): void {
    this.uni.uSunV.value.copy(this.sunDir).transformDirection(cam.matrixWorldInverse);
    this.fluid?.update(dt);
    this.quota = Math.min(14, this.quota + dt * 64 * this.density);
    this.billows.update(dt);
    this.dust.update(dt);
    this.fire.update(dt);
    this.spray?.update(dt);
    this.bits.update(dt);
    for (const l of this.lights) {
      l.t = Math.max(0, l.t - dt * 4.5);
      l.l.intensity = (l.t * l.t * 420) / this.exposure;
    }
  }

  clear(): void { this.spray?.clear(); this.fluid?.clear(); this.billows.clear(); this.dust.clear(); this.fire.clear(); this.bits.clear(); }

  dispose(): void {
    this.uni.uN.value.dispose();
    for (const c of [this.billows, this.dust, this.fire, ...(this.spray ? [this.spray] : [])]) { c.points.geometry.dispose(); (c.points.material as THREE.Material).dispose(); }
    this.bits.mesh.geometry.dispose();
    (this.bits.mesh.material as THREE.Material).dispose();
    this.bits.mesh.dispose();
  }
}
