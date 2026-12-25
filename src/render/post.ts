import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { DustSim } from './dust';
import { WATER_GLSL, waterUniforms } from './water';

/** 只在最后画的界面标记（标签、准星框、弧线）所在的层，不参与调色和遮蔽 */
export const OVERLAY = 1;

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const H = 'precision highp float; varying vec2 vUv;\n';

/** 半分辨率线性视深：四个像素里取最近的，细杆不会丢 */
const DEPTH = /* glsl */ `${H} uniform sampler2D uD; uniform vec2 uNF, uPx;
float lin(float d){ float z = d * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
void main(){ vec2 h = uPx * 0.5; float a = min(min(textureLod(uD, vUv + vec2(-h.x, -h.y), 0.0).r, textureLod(uD, vUv + vec2(h.x, -h.y), 0.0).r), min(textureLod(uD, vUv + vec2(-h.x, h.y), 0.0).r, textureLod(uD, vUv + h, 0.0).r));
  gl_FragColor = vec4(a >= 1.0 ? 5e4 : lin(a), 0.0, 0.0, 1.0); }`;

/**
 * 环境光遮蔽：按地平角积分（Jimenez 等，GTAO）。
 * 墙根、梁底、碎块之间的缝隙会自然压暗，物体才落得到地上。
 */
const AO = /* glsl */ `${H} uniform sampler2D uZ; uniform vec2 uPx, uTan; uniform float uR;
vec3 pos(vec2 uv, float z){ return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
vec3 P(vec2 uv){ return pos(uv, textureLod(uZ, uv, 0.0).r); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  float z = textureLod(uZ, vUv, 0.0).r; if (z > 260.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  vec3 c = pos(vUv, z), l = P(vUv - vec2(uPx.x, 0.0)), r = P(vUv + vec2(uPx.x, 0.0)), b = P(vUv - vec2(0.0, uPx.y)), t = P(vUv + vec2(0.0, uPx.y));
  vec3 dx = abs(r.z - c.z) < abs(c.z - l.z) ? r - c : c - l, dy = abs(t.z - c.z) < abs(c.z - b.z) ? t - c : c - b;
  vec3 n = normalize(cross(dx, dy)), v = normalize(-c);
  float R = uR * (1.0 + z * 0.018), px = clamp(R / (uTan.y * z) * 0.5 / uPx.y, 3.0, 90.0), j = ign(gl_FragCoord.xy), k = ign(gl_FragCoord.yx + 37.0), vis = 0.0;
  for (int s = 0; s < SLICES; s++) {
    float f = 3.14159265 * (float(s) + j) / float(SLICES); vec2 d = vec2(cos(f), sin(f));
    vec3 dir = vec3(d, 0.0), o = dir - dot(dir, v) * v, ax = normalize(cross(dir, v)), pn = n - ax * dot(n, ax); float ln = max(1e-4, length(pn));
    float sg = sign(dot(o, pn)), g = sg * acos(clamp(dot(pn, v) / ln, 0.0, 1.0)); vec2 h = vec2(-1.0);
    for (int e = 0; e < 2; e++) for (int i = 0; i < TAPS; i++) {
      float q = (float(i) + k * 0.9 + 0.1) / float(TAPS); q *= q; vec2 u = vUv + (e == 0 ? 1.0 : -1.0) * d * max(1.4, q * px) * uPx; if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) continue;
      vec3 w = P(u) - c; float L = length(w), a = dot(w / max(L, 1e-4), v); a = mix(-1.0, a, clamp(1.6 - 1.6 * L / R, 0.0, 1.0)); if (e == 0) h.x = max(h.x, a); else h.y = max(h.y, a);
    }
    float h0 = g + max(-acos(h.y) - g, -1.5707963), h1 = g + min(acos(h.x) - g, 1.5707963), cg = cos(g), si = sin(g);
    vis += ln * ((cg + 2.0 * h0 * si - cos(2.0 * h0 - g)) + (cg + 2.0 * h1 * si - cos(2.0 * h1 - g))) * 0.25;
  }
  float a = clamp(vis / float(SLICES), 0.0, 1.0); a = mix(a, 1.0, smoothstep(150.0, 260.0, z));
  gl_FragColor = vec4(a, z, 0.0, 1.0);
}`;
const BLUR = /* glsl */ `${H} uniform sampler2D uT; uniform vec2 uStep;
void main(){ vec2 c = textureLod(uT, vUv, 0.0).rg; float s = c.r, w = 1.0; for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec2 q = textureLod(uT, vUv + uStep * float(i), 0.0).rg; float k = exp(-float(i * i) * 0.14) * max(0.0, 1.0 - abs(q.g - c.g) / (0.05 + c.g * 0.025)); s += q.r * k; w += k; } gl_FragColor = vec4(s / w, c.g, 0.0, 1.0); }`;

/** 辉光：逐级缩小再逐级放大（Jimenez，双重滤波），能量守恒，不设阈值 */
const DOWN = /* glsl */ `${H} uniform sampler2D uT; uniform vec2 uPx; uniform float uFirst;
vec3 S(vec2 o){ vec3 c = min(textureLod(uT, vUv + o * uPx, 0.0).rgb, vec3(400.0)); return uFirst > 0.5 ? c / (1.0 + 0.12 * max(c.r, max(c.g, c.b))) : c; }
void main(){ vec3 c = S(vec2(0.0)) * 0.125; c += (S(vec2(-1.0, -1.0)) + S(vec2(1.0, -1.0)) + S(vec2(-1.0, 1.0)) + S(vec2(1.0, 1.0))) * 0.125; c += (S(vec2(-2.0, 0.0)) + S(vec2(2.0, 0.0)) + S(vec2(0.0, -2.0)) + S(vec2(0.0, 2.0))) * 0.0625; c += (S(vec2(-2.0, -2.0)) + S(vec2(2.0, -2.0)) + S(vec2(-2.0, 2.0)) + S(vec2(2.0, 2.0))) * 0.03125; gl_FragColor = vec4(c, 1.0); }`;
const UP = /* glsl */ `${H} uniform sampler2D uT; uniform vec2 uPx;
void main(){ vec3 c = textureLod(uT, vUv, 0.0).rgb * 4.0; for (int i = 0; i < 4; i++) { vec2 o = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0); c += textureLod(uT, vUv + o * uPx, 0.0).rgb * 2.0; } for (int i = 0; i < 4; i++) c += textureLod(uT, vUv + vec2(i < 2 ? 1.0 : -1.0, i % 2 == 0 ? 1.0 : -1.0) * uPx, 0.0).rgb; gl_FragColor = vec4(c / 16.0, 0.55); }`;

/**
 * 水面倒影：材质已经按菲涅尔反射了天空，这里沿反射方向在屏幕深度里步进，撞到建筑就换成建筑的颜色。
 * 只有写了反射权重（alpha < 1）的像素才算；步长逐级放大，撞上后二分收紧。
 */
const SSR = /* glsl */ `
uniform mat4 uCamW; ${WATER_GLSL}
vec2 scr(vec3 p){ return p.xy / (-p.z * uTan) * 0.5 + 0.5; }
vec3 mirror(vec3 c, float wet, float z, vec3 vdir, float len){
  vec3 P = vdir * z * len, W = (uCamW * vec4(P, 1.0)).xyz, D = mat3(uCamW) * vdir; float far = z * len;
  vec4 w = waves(W.xz, W.y < -0.5 ? 1.0 : 0.3, far * 0.0011 / sqrt(max(-D.y, 0.02)));
  vec3 n = normalize(vec3(-w.x, 1.0, -w.y)), R = reflect(D, n); if (R.y < 0.02) { R.y = 0.04 - R.y; R = normalize(R); }
  float F = 0.02 + 0.98 * pow(1.0 - clamp(dot(-D, normalize(R - D)), 0.0, 1.0), 5.0); if (F * wet < 0.02) return c;
  vec3 r = R * mat3(uCamW); // 世界 → 视空间（正交阵的转置）
  float t = 0.25 + far * 0.004, k = 1.0 + 0.45 * hash(gl_FragCoord.xy), a = 0.0, hit = 0.0; t *= k; vec2 uv = vUv;
  for (int i = 0; i < SSR_STEPS; i++) {
    vec3 q = P + r * t; if (q.z > -0.2) break; uv = scr(q); if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float d = -q.z - textureLod(uZ, uv, 0.0).r;
    if (d > 0.0) { if (d < (t - a) * 1.6 + 0.6) hit = 1.0; if (hit > 0.5) break; }
    a = t; t *= SSR_GROW;
  }
  if (hit < 0.5) return c;
  for (int i = 0; i < 5; i++) { float m = (a + t) * 0.5; vec3 q = P + r * m; if (-q.z - textureLod(uZ, scr(q), 0.0).r > 0.0) t = m; else a = m; }
  uv = scr(P + r * t); vec2 e = smoothstep(vec2(0.0), vec2(0.08), uv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - uv);
  return mix(c, min(textureLod(uC, uv, 0.0).rgb, vec3(60.0)), F * wet * e.x * e.y / (1.0 + 14.0 * w.z));
}`;

/** 合成：遮蔽 → 大气透视 → 烟尘 → 辉光 → 曝光与色调 */
const COMP = /* glsl */ `${H}
uniform sampler2D uC, uD, uAO, uZ, uDust, uBloom; uniform vec2 uNF, uHalf, uTan; uniform vec3 uFogC, uSunC, uSunV, uUpV; uniform float uFogK, uFall, uCamY, uExp, uHasDust, uTime, uGlow, uSat;
float lin(float d){ float z = d * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
/** 半分辨率结果按深度相近的邻点放大，边缘不渗色 */
vec4 fit(sampler2D t, float z){ vec2 p = vUv / uHalf - 0.5, f = fract(p), b = (floor(p) + 0.5) * uHalf; vec4 s = vec4(0.0); float w = 0.0;
  for (int i = 0; i < 4; i++) { vec2 o = vec2(float(i & 1), float(i >> 1)), u = b + o * uHalf; vec2 k = mix(1.0 - f, f, o); float zz = textureLod(uZ, u, 0.0).r, q = k.x * k.y / (0.002 + abs(zz - z) / max(z, 0.5)) + 1e-5; s += textureLod(t, u, 0.0) * q; w += q; } return s / w; }
// AgX（Troy Sobotka）：高光柔和褪色，不像 ACES 那样发硬偏色
vec3 agxCurve(vec3 x){ vec3 a = x * x, b = a * a; return 15.5 * b * a - 40.14 * b * x + 31.96 * b - 6.868 * a * x + 0.4298 * a + 0.1191 * x - 0.00232; }
vec3 agx(vec3 c){
  const mat3 I = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 O = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = max(I * max(c, vec3(0.0)), vec3(1e-10)); c = clamp((log2(c) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0); c = agxCurve(c);
  c = pow(c, vec3(1.32)); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = l + uSat * (c - l); // 稍加对比与饱和
  return pow(max(O * c, vec3(0.0)), vec3(2.2));
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
${SSR}
void main(){
  vec4 C = textureLod(uC, vUv, 0.0); vec3 c = C.rgb; float wet = clamp(1.0 - C.a, 0.0, 1.0); float d = textureLod(uD, vUv, 0.0).r, z = d >= 1.0 ? 5e4 : lin(d);
  vec3 ray = vec3((vUv * 2.0 - 1.0) * uTan, -1.0); float len = length(ray); vec3 dir = ray / len;
  if (d < 1.0) {
    if (wet > 0.03) c = mirror(c, wet, z, dir, len);
    float a = mix(fit(uAO, z).r, 1.0, wet); float y = dot(c, vec3(0.2126, 0.7152, 0.0722)) * uExp;
    a = mix(a, 1.0, 0.45 * smoothstep(0.35, 1.6, y)); // 大太阳直射的面，遮蔽只压环境光那部分
    vec3 al = clamp(c * uExp, 0.0, 0.8); c *= max(vec3(a), ((a * (2.0404 * al - 0.3324) + (-4.7951 * al + 0.6417)) * a + (2.7552 * al + 0.6903)) * a);
    // 大气透视：贴地浓、往上淡；朝太阳方向带暖光
    float dist = z * len, dy = dist * dot(dir, uUpV) * uFall, hf = exp(-uCamY * uFall) * (abs(dy) < 1e-3 ? 1.0 : (1.0 - exp(-dy)) / dy), T = exp(-dist * uFogK * clamp(hf, 0.0, 3.0));
    float mu = max(0.0, dot(dir, uSunV)); c = mix(uFogC + uSunC * (pow(mu, 6.0) * 0.022 + pow(mu, 40.0) * 0.05), c, T);
  }
  if (uHasDust > 0.5) { vec4 s = fit(uDust, z); c = c * s.a + s.rgb; }
  c = mix(c, textureLod(uBloom, vUv, 0.0).rgb, uGlow);
  c = agx(c * uExp);
  vec2 q = vUv - 0.5; c *= 1.0 - 0.32 * dot(q, q);
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (hash(gl_FragCoord.xy + uTime) - 0.5) * 0.016 * (1.0 - 0.6 * c.g);
  gl_FragColor = vec4(c, 1.0);
}`;

type RT = THREE.WebGLRenderTarget;
export interface PostLook { fog: THREE.Color; fogK: number; sun: THREE.Color; sunDir: THREE.Vector3; exposure: number; night: number }

/** 中、高画质的画面管线：线性 HDR 渲染，再合成到屏幕 */
export class Post {
  private main: RT | null = null;
  private z!: RT; private ao!: RT; private ao2!: RT; private mips: RT[] = [];
  private quad = new FullScreenQuad();
  private m: Record<'depth' | 'ao' | 'blur' | 'down' | 'up' | 'comp', THREE.ShaderMaterial>;
  private w = 0; private h = 0;
  private t = 0;
  /** 内部渲染倍率，机器吃力时调低，界面仍是全分辨率 */
  scale = 1;
  private avg = 1 / 60;
  private since = 0;
  private tries = 0;
  private quick = 1 / 60;
  private dustAt = 0;
  /**
   * 每帧报一次真实耗时。有尘时先降尘的步进分辨率（反应快，不重新分配显存，几乎看不出来）；
   * 还不够、并且持续掉到 34 帧以下，才降整个三维画面的分辨率，长时间流畅再试着升回去（最多试三次，免得来回跳）。
   */
  pace(dt: number, dust: DustSim | null = null): void {
    if (dt <= 0 || dt >= 0.1 && this.since < 1) { this.since += 0.05; return; }
    const d = Math.min(dt, 0.12);
    this.quick += (d - this.quick) * 0.14; this.dustAt += dt;
    const spare = !!dust?.active && dust.res > 0.5;
    if (dust?.active) {
      if (this.quick > 1 / 45 && this.dustAt > 0.3 && dust.res > 0.5) { dust.res = Math.max(0.5, dust.res - (this.quick > 1 / 30 ? 0.25 : 0.12)); this.dustAt = 0; }
      else if (this.quick < 1 / 56 && this.dustAt > 3 && dust.res < 1) { dust.res = Math.min(1, dust.res + 0.1); this.dustAt = 0; }
    }
    this.avg += (d - this.avg) * 0.04;
    this.since += dt;
    if (this.avg > 1 / 34 && this.since > 1.2 && this.scale > 0.55 && !spare) { this.scale = Math.max(0.55, this.scale - 0.15); this.since = 0; this.avg = 1 / 45; }
    else if (this.avg < 1 / 55 && this.since > 9 && this.scale < 1 && this.tries < 3) { this.scale = Math.min(1, this.scale + 0.15); this.since = 0; this.tries++; }
  }

  /** 进关后在后台把烟尘与藏着的物件用到的着色器编好 */
  warm(scene: THREE.Scene, cam: THREE.PerspectiveCamera, dust: DustSim | null): void {
    const r = this.r, s = r.getDrawingBufferSize(new THREE.Vector2()), keep = r.getRenderTarget();
    this.resize(Math.max(8, Math.round(s.x * this.scale)), Math.max(8, Math.round(s.y * this.scale)));
    r.setRenderTarget(this.main);
    void r.compileAsync(scene, cam).catch(() => undefined);
    r.setRenderTarget(keep);
    void dust?.warm(() => (this.main ? this.z : null), cam).catch(() => undefined);
  }

  constructor(private r: THREE.WebGLRenderer, private q: 'medium' | 'high', readonly look: PostLook) {
    const mk = (fs: string, u: Record<string, unknown>, defines: Record<string, unknown> = {}, extra: Partial<THREE.ShaderMaterialParameters> = {}): THREE.ShaderMaterial => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }])), defines, depthTest: false, depthWrite: false, ...extra });
    const V = (): THREE.Vector2 => new THREE.Vector2(), V3 = (): THREE.Vector3 => new THREE.Vector3();
    this.m = {
      depth: mk(DEPTH, { uD: null, uNF: V(), uPx: V() }),
      ao: mk(AO, { uZ: null, uPx: V(), uTan: V(), uR: 1.5 }, { SLICES: q === 'high' ? 3 : 2, TAPS: q === 'high' ? 6 : 4 }),
      blur: mk(BLUR, { uT: null, uStep: V() }),
      down: mk(DOWN, { uT: null, uPx: V(), uFirst: 0 }),
      up: mk(UP, { uT: null, uPx: V() }, {}, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor }),
      comp: mk(COMP, { uCamW: new THREE.Matrix4(), uC: null, uD: null, uAO: null, uZ: null, uDust: null, uBloom: null, uNF: V(), uHalf: V(), uTan: V(), uFogC: V3(), uSunC: V3(), uSunV: V3(), uUpV: V3(), uFogK: 0, uFall: 0.011, uCamY: 0, uExp: 1, uHasDust: 0, uTime: 0, uGlow: 0.05, uSat: 1.2 }, { SSR_STEPS: q === 'high' ? 34 : 20, SSR_GROW: q === 'high' ? '1.19' : '1.36' }),
    };
    Object.assign(this.m.comp.uniforms, waterUniforms());
  }

  private resize(w: number, h: number): void {
    if (this.main && this.w === w && this.h === h) return;
    this.free();
    this.w = w; this.h = h;
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.main = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, samples: 4 });
    this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    const near = { ...o, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const;
    this.z = new THREE.WebGLRenderTarget(hw, hh, { ...near, type: this.r.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType });
    this.ao = new THREE.WebGLRenderTarget(hw, hh, near);
    this.ao2 = new THREE.WebGLRenderTarget(hw, hh, near);
    for (let i = 0, x = hw, y = hh; i < (this.q === 'high' ? 6 : 5) && Math.min(x, y) > 4; i++, x >>= 1, y >>= 1) this.mips.push(new THREE.WebGLRenderTarget(x, y, o));
  }
  private pass(m: THREE.ShaderMaterial, to: RT | null): void { this.quad.material = m; this.r.setRenderTarget(to); this.quad.render(this.r); }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, dust: DustSim | null, dt: number): void {
    const r = this.r, s = r.getDrawingBufferSize(new THREE.Vector2()), auto = r.autoClear;
    this.resize(Math.max(8, Math.round(s.x * this.scale)), Math.max(8, Math.round(s.y * this.scale)));
    this.t = (this.t + dt) % 10;
    const main = this.main!, { w, h, m } = this, L = this.look, hw = this.z.width, hh = this.z.height;
    cam.layers.set(0);
    r.autoClear = true;
    r.setRenderTarget(main);
    r.render(scene, cam);
    r.autoClear = false;
    const ty = Math.tan((cam.fov * Math.PI) / 360) / cam.zoom, tx = ty * cam.aspect;
    m.depth.uniforms.uD.value = main.depthTexture; m.depth.uniforms.uNF.value.set(cam.near, cam.far); m.depth.uniforms.uPx.value.set(1 / w, 1 / h);
    this.pass(m.depth, this.z);
    m.ao.uniforms.uZ.value = this.z.texture; m.ao.uniforms.uPx.value.set(1 / hw, 1 / hh); m.ao.uniforms.uTan.value.set(tx, ty);
    this.pass(m.ao, this.ao);
    m.blur.uniforms.uT.value = this.ao.texture; m.blur.uniforms.uStep.value.set(1 / hw, 0); this.pass(m.blur, this.ao2);
    m.blur.uniforms.uT.value = this.ao2.texture; m.blur.uniforms.uStep.value.set(0, 1 / hh); this.pass(m.blur, this.ao);
    const has = !!dust?.active;
    const cloud = has ? dust!.render(this.z, cam, L.fog, L.fogK, dt) : null;
    let src: THREE.Texture = main.texture, sw = w, sh = h;
    this.mips.forEach((t, i) => { m.down.uniforms.uT.value = src; m.down.uniforms.uPx.value.set(1 / sw, 1 / sh); m.down.uniforms.uFirst.value = i ? 0 : 1; this.pass(m.down, t); src = t.texture; sw = t.width; sh = t.height; });
    for (let i = this.mips.length - 1; i > 0; i--) { const t = this.mips[i]; m.up.uniforms.uT.value = t.texture; m.up.uniforms.uPx.value.set(1 / t.width, 1 / t.height); this.pass(m.up, this.mips[i - 1]); }
    const c = m.comp.uniforms;
    c.uC.value = main.texture; c.uD.value = main.depthTexture; c.uAO.value = this.ao.texture; c.uZ.value = this.z.texture; c.uDust.value = cloud; c.uBloom.value = this.mips[0].texture;
    c.uNF.value.set(cam.near, cam.far); c.uHalf.value.set(1 / hw, 1 / hh); c.uTan.value.set(tx, ty);
    c.uFogC.value.set(L.fog.r, L.fog.g, L.fog.b); c.uSunC.value.set(L.sun.r, L.sun.g, L.sun.b); c.uSunV.value.copy(L.sunDir).transformDirection(cam.matrixWorldInverse); c.uUpV.value.set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
    c.uCamW.value.copy(cam.matrixWorld);
    c.uFogK.value = L.fogK; c.uCamY.value = Math.max(0, cam.matrixWorld.elements[13]); c.uExp.value = L.exposure; c.uHasDust.value = has ? 1 : 0; c.uTime.value = this.t; c.uGlow.value = 0.045 + 0.05 * L.night;
    this.pass(m.comp, null);
    // 标签、选中框直接画在成品上
    cam.layers.set(OVERLAY);
    const mw = scene.matrixWorldAutoUpdate; scene.matrixWorldAutoUpdate = false;
    r.render(scene, cam);
    scene.matrixWorldAutoUpdate = mw;
    cam.layers.enableAll();
    r.autoClear = auto;
  }

  private free(): void {
    if (!this.main) return;
    this.main.depthTexture?.dispose();
    for (const t of [this.main, this.z, this.ao, this.ao2, ...this.mips]) t.dispose();
    this.mips = []; this.main = null;
  }
  dispose(): void { this.free(); for (const m of Object.values(this.m)) m.dispose(); this.quad.dispose(); }
}
