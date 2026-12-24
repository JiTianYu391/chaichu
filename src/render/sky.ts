import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Quality } from '../save/schema';
import { ATMO_GLSL, skyRadiance, sunTransmittance } from './atmosphere';

/**
 * 实时体积云天空。
 *
 * 做法综合了几套成熟方案，代码自己写：
 *  - 造型：Perlin-Worley 三维噪声 + 高频 Worley 侵蚀 + 高度剖面（Schneider，地平线：零之曙光 / Nubis）；
 *  - 光照：双瓣 Henyey-Greenstein 相函数、按八度衰减的多重散射近似、能量守恒的步进积分（Hillaire，寒霜引擎）；
 *  - 性能：镜头离云至少一公里，走动几十米几乎没有视差，所以把整片天空步进到一张鱼眼图上，
 *    每帧只算其中一条，算完一轮就按风向重投影、与上一轮混合。画面每帧只查一次图。
 */
export interface SkyPreset {
  /** 太阳（夜里是月亮）高度角、方位角（度，0 = +Z，90 = +X） */
  el: number; az: number;
  /** 大气层外照度与颜色 */
  power: number; tint: [number, number, number];
  haze: number;
  /** 云量 0..1、云量起伏、类型 0 层云 … 1 积云、云底与云顶（米）、消光系数（每米） */
  cover: number; vary: number; type: number; base: number; top: number; dens: number;
  /** 高空卷云 */
  cirrus: number;
  wind: number;
  exposure: number;
  /** 城市灯光映在天边的底色 */
  glow: [number, number, number];
  night: number;
}

export const SKIES = {
  morning: { el: 27, az: -48, power: 20, tint: [1, 0.98, 0.95], haze: 1.3, cover: 0.40, vary: 0.55, type: 0.75, base: 1300, top: 2700, dens: 0.045, cirrus: 0.45, wind: 9, exposure: 0.24, glow: [0, 0, 0], night: 0 },
  noon: { el: 56, az: 38, power: 20, tint: [1, 0.98, 0.95], haze: 0.8, cover: 0.48, vary: 0.6, type: 1, base: 1500, top: 3300, dens: 0.05, cirrus: 0.2, wind: 11, exposure: 0.225, glow: [0, 0, 0], night: 0 },
  dusk: { el: 11, az: -52, power: 20, tint: [1, 0.96, 0.92], haze: 1.6, cover: 0.46, vary: 0.6, type: 0.65, base: 1400, top: 2700, dens: 0.045, cirrus: 0.6, wind: 7, exposure: 0.42, glow: [0.02, 0.012, 0.006], night: 0.55 },
  overcast: { el: 38, az: 35, power: 20, tint: [1, 0.98, 0.95], haze: 2.2, cover: 0.92, vary: 0.45, type: 0.35, base: 900, top: 2100, dens: 0.05, cirrus: 0, wind: 13, exposure: 0.42, glow: [0, 0, 0], night: 0.2 },
  storm: { el: 32, az: -60, power: 20, tint: [1, 0.98, 0.95], haze: 3.2, cover: 0.96, vary: 0.5, type: 0.7, base: 650, top: 3000, dens: 0.09, cirrus: 0, wind: 22, exposure: 0.42, glow: [0, 0, 0], night: 0.4 },
  mist: { el: 18, az: -40, power: 20, tint: [1, 0.98, 0.95], haze: 9, cover: 0.55, vary: 0.4, type: 0.4, base: 1000, top: 1900, dens: 0.035, cirrus: 0.3, wind: 4, exposure: 0.36, glow: [0, 0, 0], night: 0.15 },
  night: { el: 34, az: -36, power: 0.42, tint: [0.72, 0.84, 1], haze: 1.6, cover: 0.44, vary: 0.55, type: 0.7, base: 1300, top: 2600, dens: 0.045, cirrus: 0.3, wind: 8, exposure: 3.6, glow: [0.010, 0.0062, 0.0030], night: 1 },
} satisfies Record<string, SkyPreset>;
export type SkyName = keyof typeof SKIES;

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** 可平铺的三维噪声；r = Perlin-Worley，g/b/a = 三个频率的 Worley */
const NOISE_FS = /* glsl */ `
precision highp float; precision highp int; varying vec2 vUv; uniform float uZ; uniform float uF; uniform float uDetail;
uvec3 pcg(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; v ^= v >> 16u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; return v; }
vec3 h33(vec3 p, float per){ uvec3 u = uvec3(ivec3(mod(p, per)) + ivec3(17, 59, 83)); return vec3(pcg(u) & 0xffffu) / 65535.0; }
float worley(vec3 p, float per){ vec3 i = floor(p), f = fract(p); float d = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { vec3 o = vec3(x, y, z); vec3 q = o + h33(i + o, per) - f; d = min(d, dot(q, q)); }
  return 1.0 - sqrt(d); }
float grad(vec3 i, vec3 f, vec3 o, float per){ vec3 g = h33(i + o, per) * 2.0 - 1.0; return dot(g, f - o); }
float perlin(vec3 p, float per){ vec3 i = floor(p), f = fract(p), u = f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(mix(grad(i,f,vec3(0,0,0),per), grad(i,f,vec3(1,0,0),per), u.x), mix(grad(i,f,vec3(0,1,0),per), grad(i,f,vec3(1,1,0),per), u.x), u.y),
             mix(mix(grad(i,f,vec3(0,0,1),per), grad(i,f,vec3(1,0,1),per), u.x), mix(grad(i,f,vec3(0,1,1),per), grad(i,f,vec3(1,1,1),per), u.x), u.y), u.z); }
void main(){
  vec3 p = vec3(vUv, uZ);
  float w1 = worley(p * uF, uF), w2 = worley(p * uF * 2.0, uF * 2.0), w3 = worley(p * uF * 4.0, uF * 4.0);
  if (uDetail > 0.5) { gl_FragColor = vec4(w1 * 0.625 + w2 * 0.25 + w3 * 0.125, w1, w2, w3); return; }
  float n = 0.0, a = 1.0, s = 0.0; for (int o = 0; o < 4; o++) { float fr = 4.0 * exp2(float(o)); n += a * perlin(p * fr, fr); s += a; a *= 0.55; }
  float pf = clamp(n / s * 1.35 * 0.5 + 0.5, 0.0, 1.0);
  float w = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
  gl_FragColor = vec4(clamp(((pf - (w - 1.0)) / (2.0 - w) - 0.50) / 0.29, 0.0, 1.0), w1, w2, w3);
}`;

const MAP_GLSL = /* glsl */ `
const float ZMAX = 1.6232; // 图边对应天顶角 93°；半径取幂，把更多像素留给看得最多的地平线附近
vec3 mapDir(vec2 uv){ vec2 p = uv * 2.0 - 1.0; float r = length(p), a = (1.0 - pow(1.0 - min(r, 1.0), 1.42857)) * ZMAX; return r < 1e-5 ? vec3(0,1,0) : vec3(p.x / r * sin(a), cos(a), p.y / r * sin(a)); }
vec2 mapUv(vec3 d){ float a = acos(clamp(d.y, -1.0, 1.0)) / ZMAX; float l = length(d.xz); return l < 1e-5 ? vec2(0.5) : d.xz / l * (1.0 - pow(1.0 - min(a, 1.0), 0.7)) * 0.5 + 0.5; }
`;

const AIR_FS = /* glsl */ `
precision highp float; varying vec2 vUv; uniform vec3 uSun; uniform float uHaze; uniform vec3 uE; uniform vec3 uGlow;
${MAP_GLSL}${ATMO_GLSL}
void main(){ vec3 d = mapDir(vUv); d.y = max(d.y, 0.0); d = normalize(d + vec3(0.0, 1e-4, 0.0)); vec3 c = airSky(d, uSun) * uE; c = mix(c, vec3(dot(c, vec3(0.35, 0.4, 0.25))), 0.6 * exp(-d.y * 9.0)); gl_FragColor = vec4(c + uGlow * exp(-d.y * 5.0), 1.0); }`;

const CLOUD_FS = /* glsl */ `
precision highp float; precision highp sampler3D;
varying vec2 vUv;
uniform sampler3D uShape; uniform sampler3D uDetail; uniform sampler2D uAir; uniform sampler2D uPrev;
uniform vec3 uSun, uSunC, uAmbT, uAmbB, uE; uniform vec2 uOff, uAdv; uniform float uKeep, uPass, uHaze;
uniform float uCover, uVary, uType, uBase, uTop, uDens, uCirrus;
${MAP_GLSL}
const float ER = 6360e3;
float rm(float x, float a, float b){ return clamp((x - a) / max(1e-4, b - a), 0.0, 1.0); }
float shell(float h, float c){ return -ER * c + sqrt(ER * ER * c * c + 2.0 * ER * h + h * h); }
float altitude(vec3 p){ return p.y + dot(p.xz, p.xz) / (2.0 * ER); }
/** 天气图：大尺度噪声决定哪里有云、多浓 */
float weather(vec2 xz){ float a = textureLod(uShape, vec3(xz / 21000.0, 0.31), 0.0).r, b = textureLod(uShape, vec3(xz / 9000.0 + 0.4, 0.77), 0.0).g;
  return clamp(uCover + (a - 0.57) * uVary * 1.5 + (b - 0.47) * uVary * 0.7, 0.0, 1.0); }
float density(vec3 p, float cov, float h, bool fine){
  // 高度剖面：层云薄而平，积云底平顶圆
  float st = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.35, 0.65, h));
  float cu = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.22 + 0.5 * cov, 0.55 + 0.45 * cov, h));
  float g = mix(st, cu, uType);
  if (g <= 0.0) return 0.0;
  vec3 q = vec3(p.x, p.y * 1.1, p.z) + vec3(uOff.x, 0.0, uOff.y) + vec3(0.35, 0.0, 0.2) * h * 420.0;
  vec4 n = textureLod(uShape, q / 5200.0, 0.0);
  float w = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float b = rm(n.r, (1.0 - w) * 0.55, 1.0) * g;
  float d = rm(b, 1.0 - cov, 1.0) * cov;
  if (d <= 0.0 || !fine) return d;
  float e = textureLod(uDetail, q / 760.0, 0.0).r * 0.52 + textureLod(uDetail, q.zxy / 210.0 + 0.3, 0.0).r * 0.48;
  float m = mix(e, 1.0 - e, clamp(h * 6.0, 0.0, 1.0)); // 底部丝缕，上部菜花状
  d = rm(d, m * 0.92 * (1.0 - d * 0.65), 1.0);
  return min(1.0, max(0.0, d - 0.015) * mix(1.2, 2.6, uType)); // 边缘收紧，云朵轮廓清楚
}
float hg(float c, float g){ float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.5664 * k * sqrt(k)); }
float phase(float c, float a){ return mix(hg(c, 0.78 * a), hg(c, -0.28 * a), 0.45); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec4 march(vec3 dir, vec3 air){
  float c = max(dir.y, 0.004);
  float t0 = shell(uBase, c), t1 = min(shell(uTop, c), t0 + 11000.0);
  float mu = dot(dir, uSun);
  float dt = (t1 - t0) / (float(STEPS) * mix(1.7, 1.0, smoothstep(0.0, 0.35, c))), t = t0 + dt * fract(ign(gl_FragCoord.xy) + uPass * 0.618034);
  vec3 L = vec3(0.0); float T = 1.0, ds = 0.0, ws = 0.0; int empty = 0; bool fine = false;
  for (int i = 0; i < STEPS * 3; i++) {
    if (t > t1 || T < 0.01) break;
    vec3 p = dir * t; float alt = altitude(p), h = rm(alt, uBase, uTop), cov = weather(p.xz + uOff * 0.8);
    vec3 s = vec3(p.x, alt, p.z);
    float d = density(s, cov, h, fine);
    if (!fine) { if (d > 0.0) { fine = true; empty = 0; t -= dt * 0.5; } else t += dt; continue; }
    if (d <= 0.0) { if (++empty > 5) fine = false; t += dt * 0.5; continue; }
    empty = 0;
    float sg = d * uDens, od = 0.0, ls = 45.0, lt = 0.0;
    for (int k = 0; k < LIGHT; k++) { // 朝太阳方向量光学厚度，步长逐渐加大
      lt += ls; vec3 lp = s + uSun * lt; float lh = (lp.y - uBase) / (uTop - uBase); if (lh > 1.0) break;
      od += density(lp, weather(lp.xz + uOff * 0.8), clamp(lh, 0.0, 1.0), k < 2) * uDens * ls; ls *= 1.75;
    }
    // 多重散射：每个八度消光减弱、方向性变弱（Wrenninge 近似）
    float a = 1.0, b = 1.0, g = 1.0, sc = 0.0; for (int k = 0; k < 4; k++) { sc += a * exp(-od * b) * phase(mu, g); a *= 0.55; b *= 0.38; g *= 0.5; }
    float powder = 1.0 - 0.6 * exp(-sg * 180.0) * (0.5 - 0.5 * mu);
    vec3 S = uSunC * sc * 3.0 * powder + mix(uAmbB, uAmbT, 0.25 + 0.75 * h) * 0.55;
    float st = dt * 0.5, tr = exp(-sg * st);
    L += T * S * (1.0 - tr); ds += t * T * (1.0 - tr); ws += T * (1.0 - tr); T *= tr;
    t += st;
  }
  if (ws > 0.0) { // 远处的云没入空气
    float far = ds / ws, k = exp(-far * (1.6e-5 + 2.2e-5 * uHaze)); L = mix(air * (1.0 - T), L, k);
  }
  return vec4(L, T);
}
void main(){
  vec2 q = vUv * 2.0 - 1.0; if (dot(q, q) > 1.03) { gl_FragColor = vec4(0.0); return; }
  vec3 dir = mapDir(vUv), air = texture2D(uAir, vUv).rgb;
  float up = smoothstep(-0.004, 0.02, dir.y);
  vec3 col = air; float T = 1.0;
  if (uCirrus > 0.0 && dir.y > 0.01) { // 高空卷云：一层很薄的拉丝
    float t = shell(8500.0, dir.y); vec2 p = dir.xz * t + uOff * 1.6; vec2 r = vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6);
    float n = textureLod(uShape, vec3(r / vec2(46000.0, 12000.0), 0.15), 0.0).r, m = textureLod(uDetail, vec3(r / vec2(15000.0, 2600.0), 0.6), 0.0).r, w = textureLod(uShape, vec3(p / 70000.0, 0.5), 0.0).r;
    float a = uCirrus * 0.55 * smoothstep(0.50, 0.92, n * 0.75 + m * 0.35) * smoothstep(0.40, 0.70, w) * exp(-t * 1.6e-5) * up;
    col = mix(col, uSunC * (0.30 + 1.5 * phase(dot(dir, uSun), 0.9)) * 0.55 + uAmbT * 0.5, a); T *= 1.0 - a;
  }
  if (dir.y > 0.0) { vec4 c = march(dir, air); col = col * c.a + c.rgb; T *= c.a; }
  vec4 cur = vec4(col, T);
  // 上一轮的图按风移动后取样，混合掉步进噪点
  if (uKeep > 0.0 && dir.y > 0.03) { float t = shell(uBase * 0.6 + uTop * 0.4, dir.y); vec3 d = normalize(dir * t + vec3(uAdv.x, 0.0, uAdv.y)); cur = mix(cur, texture2D(uPrev, mapUv(d)), uKeep); }
  gl_FragColor = cur;
}`;

const DOME_FS = /* glsl */ `
precision highp float; varying vec3 vD; uniform sampler2D uA, uB; uniform float uMix, uH, uNight, uDisk, uFogK; uniform vec2 uAdvA, uAdvB; uniform vec3 uSun, uSunC, uFog, uGround;
${MAP_GLSL}
float shell(float h, float c){ return -6360e3 * c + sqrt(6360e3 * 6360e3 * c * c + 2.0 * 6360e3 * h + h * h); }
float hh(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
vec4 look(sampler2D m, vec3 d, vec2 adv){ vec3 q = d; if (d.y > 0.03) q = normalize(d * shell(uH, d.y) + vec3(adv.x, 0.0, adv.y)); return texture2D(m, mapUv(q)); }
void main(){
  vec3 d = normalize(vD); vec3 s = vec3(d.x, max(d.y, 0.0015), d.z); s = normalize(s);
  vec4 c = mix(look(uA, s, uAdvA), look(uB, s, uAdvB), uMix);
  vec3 col = c.rgb;
  float mu = dot(d, uSun);
  if (uDisk > 0.0 && d.y > 0.0) { float r = acos(clamp(mu, -1.0, 1.0)); float k = uNight > 0.9 ? smoothstep(0.0125, 0.0115, r) * 26.0 : smoothstep(0.0072, 0.0058, r) * 60.0; k += exp(-r * 46.0) * (uNight > 0.9 ? 0.25 : 0.35); col += uSunC * k * c.a * c.a * uDisk; }
  if (uNight > 0.9 && d.y > 0.02) { vec3 g = floor(d * 190.0); float n = hh(g); vec3 f = fract(d * 190.0) - 0.5; float b = step(0.9972, n) * smoothstep(0.32, 0.05, length(f)) * (0.3 + 0.7 * hh(g + 7.0)); col += vec3(0.9, 0.95, 1.0) * b * 0.16 * c.a * smoothstep(0.02, 0.3, d.y) * uDisk; }
  col = mix(col, uFog, smoothstep(0.075, 0.0, d.y) * uFogK);
  col = mix(col, uGround, smoothstep(-0.10, -0.32, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (hh(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 255.0;
}`;

interface Noise { shape: THREE.WebGL3DRenderTarget; detail: THREE.WebGL3DRenderTarget }
export let noise: Noise | null = null;

function makeNoise(r: THREE.WebGLRenderer, size: number, f: number, detail: boolean): THREE.WebGL3DRenderTarget {
  const rt = new THREE.WebGL3DRenderTarget(size, size, size, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false });
  const t = rt.texture;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: NOISE_FS, uniforms: { uZ: { value: 0 }, uF: { value: f }, uDetail: { value: detail ? 1 : 0 } }, depthTest: false, depthWrite: false });
  const q = new FullScreenQuad(m);
  for (let i = 0; i < size; i++) { m.uniforms.uZ.value = (i + 0.5) / size; r.setRenderTarget(rt, i); q.render(r); }
  m.dispose();
  q.dispose();
  return rt;
}

/** 显卡断开恢复后，已算好的噪声不再有效 */
export function dropSkyCache(): void { noise?.shape.dispose(); noise?.detail.dispose(); noise = null; }

const SIZE = { low: 512, medium: 1536, high: 2304 } as const;
const ROWS = { low: 6, medium: 14, high: 26 } as const;
const v3a = (a: readonly number[]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);

export class CloudSky {
  readonly mesh: THREE.Mesh;
  readonly p: SkyPreset;
  /** 指向太阳 */
  readonly sun: THREE.Vector3;
  /** 到达地面的直射光照度（云遮挡后） */
  readonly sunColor: THREE.Color;
  /** 雾色、天空平均亮度（线性，未乘曝光） */
  readonly fog: THREE.Color;
  readonly ambient: THREE.Color;
  /** 供物理材质用的环境贴图 */
  env: THREE.Texture | null = null;

  private maps: THREE.WebGLRenderTarget[];
  private air: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private mat: THREE.ShaderMaterial;
  private dome: THREE.ShaderMaterial;
  private stamp = [0, 0, 0];
  /** 正在显示的两张与正在写的一张 */
  private a = 0;
  private b = 0;
  private w = 1;
  private row = 0;
  private pass = 0;
  private time = 0;
  private mixT = 1;
  private envRt: THREE.WebGLRenderTarget | null = null;
  private readonly size: number;
  private rows: number;
  private dir = new THREE.Vector2(0.82, 0.57);

  constructor(private r: THREE.WebGLRenderer, name: SkyName, private q: Quality) {
    const p = (this.p = SKIES[name]);
    const e = (p.el * Math.PI) / 180, z = (p.az * Math.PI) / 180;
    this.sun = new THREE.Vector3(Math.sin(z) * Math.cos(e), Math.sin(e), Math.cos(z) * Math.cos(e));
    const E = p.tint.map((k) => k * p.power);
    const tr = sunTransmittance(this.sun.y, p.haze), tc = sunTransmittance(this.sun.y, p.haze, p.base);
    // 云层挡掉的直射光，按云量估一个平均值
    const block = THREE.MathUtils.smoothstep(p.cover, 0.55, 0.85) * 0.8;
    this.sunColor = new THREE.Color(E[0] * tr[0] * (1 - block), E[1] * tr[1] * (1 - block), E[2] * tr[2] * (1 - block));
    // 地面看到的天空：几个方向取平均
    const avg = (y: number): THREE.Vector3 => {
      const o = new THREE.Vector3();
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, h = Math.sqrt(1 - y * y); const c = skyRadiance({ x: Math.cos(a) * h, y, z: Math.sin(a) * h }, this.sun, p.haze, 14); o.add(v3a(c)); }
      return o.multiplyScalar(1 / 8).multiply(v3a(E)).add(v3a(p.glow).multiplyScalar(Math.exp(-y * 5)));
    };
    const hz = avg(0.03), w = hz.x * 0.35 + hz.y * 0.4 + hz.z * 0.25;
    hz.lerp(new THREE.Vector3(w, w, w), 0.5);
    const mid = avg(0.5), zen = avg(0.98);
    const lum = (v: THREE.Vector3): number => v.x * 0.2126 + v.y * 0.7152 + v.z * 0.0722;
    // 云量大时，天光趋于云底的灰白
    const sunL = v3a(tc).multiply(v3a(E));
    const cloudLit = sunL.clone().multiplyScalar(0.05 * (1 - 0.35 * p.type)).add(mid.clone().multiplyScalar(0.5));
    const k = THREE.MathUtils.clamp(p.cover * 1.15 - 0.15, 0, 1);
    const amb = mid.clone().multiplyScalar(0.6).add(zen.clone().multiplyScalar(0.4)).lerp(cloudLit, k);
    this.ambient = new THREE.Color(amb.x, amb.y, amb.z);
    const g = hz.clone().lerp(new THREE.Vector3(1, 1, 1).multiplyScalar(lum(cloudLit)), k * 0.75);
    this.fog = new THREE.Color(g.x, g.y, g.z);
    const ground = this.sunColor.clone().multiplyScalar(this.sun.y / Math.PI).add(this.ambient).multiply(new THREE.Color(0.24, 0.21, 0.17));

    this.size = SIZE[q];
    this.rows = ROWS[q];
    const opt = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.maps = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(this.size, this.size, opt));
    this.air = new THREE.WebGLRenderTarget(192, 192, opt);
    const U = (x: Record<string, unknown>): Record<string, { value: unknown }> => Object.fromEntries(Object.entries(x).map(([n, value]) => [n, { value }]));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: CLOUD_FS, depthTest: false, depthWrite: false,
      defines: { STEPS: q === 'low' ? 26 : q === 'medium' ? 40 : 56, LIGHT: q === 'low' ? 4 : 6 },
      uniforms: U({ uShape: null, uDetail: null, uAir: this.air.texture, uPrev: null, uSun: this.sun, uSunC: sunL, uAmbT: zen.clone().lerp(mid, 0.5).multiplyScalar(1.6), uAmbB: mid.clone().multiplyScalar(0.55).add(v3a([ground.r, ground.g, ground.b]).multiplyScalar(0.8)).add(v3a(p.glow).multiplyScalar(2)),
        uE: v3a(E), uOff: new THREE.Vector2(), uAdv: new THREE.Vector2(), uKeep: 0, uPass: 0, uHaze: p.haze, uCover: p.cover, uVary: p.vary, uType: p.type, uBase: p.base, uTop: p.top, uDens: p.dens, uCirrus: p.cirrus }),
    });
    this.quad = new FullScreenQuad(this.mat);
    this.dome = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: true,
      vertexShader: 'varying vec3 vD; void main(){ vD = (modelMatrix * vec4(position, 0.0)).xyz; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * vD, 1.0); gl_Position = p.xyww; }',
      fragmentShader: DOME_FS,
      uniforms: U({ uA: null, uB: null, uMix: 1, uH: p.base * 0.6 + p.top * 0.4, uNight: p.night, uDisk: 1, uFogK: 0.92, uAdvA: new THREE.Vector2(), uAdvB: new THREE.Vector2(), uSun: this.sun, uSunC: v3a(tr).multiply(v3a(E)), uFog: v3a([g.x, g.y, g.z]), uGround: v3a([ground.r, ground.g, ground.b]) }),
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), this.dome);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.rebuild();
  }

  /** 从头算一遍：先出一张低清的顶上，再逐条替换成高清 */
  rebuild(): void {
    const r = this.r, keep = r.getRenderTarget(), auto = r.autoClear;
    r.autoClear = false;
    if (!noise) noise = { shape: makeNoise(r, this.q === 'low' ? 64 : 128, 4, false), detail: makeNoise(r, 32, 2, true) };
    const air = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: AIR_FS, depthTest: false, depthWrite: false, uniforms: { uSun: { value: this.sun }, uHaze: { value: this.p.haze }, uE: { value: this.mat.uniforms.uE.value }, uGlow: { value: v3a(this.p.glow) } } });
    const fq = new FullScreenQuad(air);
    r.setRenderTarget(this.air);
    fq.render(r);
    fq.dispose();
    air.dispose();
    this.mat.uniforms.uShape.value = noise.shape.texture;
    this.mat.uniforms.uDetail.value = noise.detail.texture;
    const small = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mat.uniforms.uKeep.value = 0;
    r.setRenderTarget(small);
    this.quad.render(r);
    // 放大铺满三张图，画面立刻可用
    const copy = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: 'varying vec2 vUv; uniform sampler2D t; void main(){ gl_FragColor = texture2D(t, vUv); }', uniforms: { t: { value: small.texture } }, depthTest: false, depthWrite: false });
    const cq = new FullScreenQuad(copy);
    for (const m of this.maps) { m.scissorTest = false; r.setRenderTarget(m); cq.render(r); }
    cq.dispose();
    copy.dispose();
    small.dispose();
    this.row = 0; this.pass = 1; this.a = this.b = 0; this.w = 1; this.mixT = 1;
    this.stamp = [this.time, this.time, this.time];
    this.sync();
    r.setRenderTarget(keep);
    r.autoClear = auto;
    if (this.q !== 'low') this.bakeEnv();
  }

  private bakeEnv(): void {
    const s = new THREE.Scene();
    const m = new THREE.Mesh(this.mesh.geometry, this.dome);
    m.frustumCulled = false;
    s.add(m);
    const u = this.dome.uniforms;
    u.uDisk.value = 0;
    const tm = this.r.toneMapping;
    this.r.toneMapping = THREE.NoToneMapping;
    const pm = new THREE.PMREMGenerator(this.r);
    const rt = pm.fromScene(s, 0, 0.1, 10);
    pm.dispose();
    this.r.toneMapping = tm;
    u.uDisk.value = 1;
    const old = this.envRt;
    this.envRt = rt;
    this.env = rt.texture;
    old?.dispose();
  }

  private sync(): void {
    const u = this.dome.uniforms;
    const adv = (i: number): THREE.Vector2 => this.dir.clone().multiplyScalar(this.p.wind * (this.time - this.stamp[i]));
    u.uA.value = this.maps[this.a].texture; u.uB.value = this.maps[this.b].texture;
    u.uMix.value = this.mixT;
    u.uAdvA.value = adv(this.a); u.uAdvB.value = adv(this.b);
  }

  /** 每帧推进：算一条，算满一轮就换图并淡入。dt 为画面时间；返回 true 表示环境贴图换新 */
  update(dt: number): boolean {
    this.time += dt;
    // 机器吃紧就少算几行，云只是更新得慢一点
    this.rows = Math.max(2, Math.min(ROWS[this.q], this.rows + (dt > 0.045 ? -1 : dt < 0.024 ? 1 : 0)));
    this.mixT = Math.min(1, this.mixT + dt / 0.8);
    let baked = false;
    const u = this.mat.uniforms, r = this.r;
    if (this.row === 0) {
      if (this.mixT < 1) { this.sync(); return false; }
      this.stamp[this.w] = this.time;
      u.uOff.value = this.dir.clone().multiplyScalar(this.p.wind * this.time);
      u.uPrev.value = this.maps[this.b].texture;
      u.uAdv.value = this.dir.clone().multiplyScalar(this.p.wind * (this.time - this.stamp[this.b]));
      u.uKeep.value = this.pass <= 1 ? 0 : Math.min(0.82, 1 - 1 / this.pass);
      u.uPass.value = this.pass;
    }
    const t = this.maps[this.w], keep = r.getRenderTarget(), auto = r.autoClear;
    t.scissorTest = true;
    t.scissor.set(0, this.row, this.size, this.rows);
    r.autoClear = false;
    r.setRenderTarget(t);
    this.quad.render(r);
    r.setRenderTarget(keep);
    r.autoClear = auto;
    this.row += this.rows;
    if (this.row >= this.size) {
      this.row = 0;
      this.pass++;
      const free = [0, 1, 2].find((i) => i !== this.w && i !== this.b)!;
      this.a = this.b; this.b = this.w; this.w = free;
      this.mixT = 0;
      if (this.q !== 'low' && (this.pass === 3 || this.pass % 24 === 0)) { this.bakeEnv(); baked = true; }
    }
    this.sync();
    return baked;
  }

  dispose(): void {
    for (const m of [...this.maps, this.air]) m.dispose();
    this.envRt?.dispose();
    this.mat.dispose();
    this.dome.dispose();
    this.quad.dispose();
    this.mesh.geometry.dispose();
  }
}
