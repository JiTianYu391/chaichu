import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { V3 } from '../core/math';

/**
 * 倒塌烟尘：真正的三维流体，不是贴片。
 *
 * 做法参考 Crane、Llamas、Tariq《Real-Time Simulation and Rendering of 3D Fluids》（GPU Gems 3 第 30 章），代码自己写：
 *  - 速度与浓度存在一张摊平的三维网格里，每帧做半拉格朗日平流、散度、压力迭代、投影；
 *  - 含尘空气比净空气重，会贴着地面往外铺；楼板砸下来把空气挤出去，用散度源表达；
 *  - 邻楼是实心格子，尘浪会绕开、爬升；
 *  - 每格朝太阳与天顶各量一次光学厚度，得到自阴影；噪声沿速度方向流动，补出网格分辨不了的翻卷。
 *
 * 省显卡的办法（体积云常用的那一套：低分辨率步进、逐帧错位、历史复用）：
 *  - 视线只在约四分之一分辨率上步进，每帧错开不到一个像素，再按深度与上一帧的结果合到半分辨率；
 *  - 每 4×4×4 格记一个最大浓度，视线遇到空块一步跨过去；
 *  - 流体每两帧算一次，前后两半分摊到相邻两帧；
 *  - 着色器进关时在后台编好，不等到起爆那一刻。
 */
export interface DustBox { cx: number; cz: number; w: number; h: number }
export interface Solid { x: number; y: number; z: number; hx: number; hy: number; hz: number }

const GRID = { medium: [64, 28, 64, 7], high: [96, 40, 96, 8] } as const;
const MAX_SPLAT = 20;

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** 摊平网格的读写：每一层（Y）是一块 NX×NZ 的瓦片 */
const GRID_GLSL = /* glsl */ `
const vec3 N = vec3(NX, NY, NZ); const vec2 AT = vec2(NX * TX, NZ * TY);
uniform vec3 uLo, uCell;
ivec3 cellOf(ivec2 f){ ivec2 s = ivec2(int(NX), int(NZ)), t = f / s; return ivec3(f.x - t.x * s.x, t.y * int(TX) + t.x, f.y - t.y * s.y); }
ivec2 texOf(ivec3 c){ int tx = int(TX); return ivec2((c.y % tx) * int(NX) + c.x, (c.y / tx) * int(NZ) + c.z); }
vec4 at(sampler2D t, ivec3 c){ return texelFetch(t, texOf(clamp(c, ivec3(0), ivec3(N) - 1)), 0); }
/** g：格子坐标，格心在 .5 */
vec4 tri(sampler2D t, vec3 g){
  float y = clamp(g.y - 0.5, 0.0, NY - 1.0), a = floor(y), b = min(a + 1.0, NY - 1.0); vec2 q = clamp(g.xz, vec2(0.5), vec2(NX, NZ) - 0.5);
  vec2 ta = vec2(mod(a, TX), floor(a / TX)) * vec2(NX, NZ), tb = vec2(mod(b, TX), floor(b / TX)) * vec2(NX, NZ);
  return mix(textureLod(t, (ta + q) / AT, 0.0), textureLod(t, (tb + q) / AT, 0.0), y - a);
}
vec3 worldOf(ivec3 c){ return uLo + (vec3(c) + 0.5) * uCell; }
`;
const SPLAT_GLSL = /* glsl */ `
uniform int uN; uniform vec4 uSp[${MAX_SPLAT}]; uniform vec4 uSv[${MAX_SPLAT}]; uniform float uPush[${MAX_SPLAT}];
float blob(vec3 p, int i){ vec3 d = p - uSp[i].xyz; return exp(-dot(d, d) / (uSp[i].w * uSp[i].w)); }
`;
const HEAD = `precision highp float; precision highp int; precision highp sampler3D; varying vec2 vUv;\n`;

/** 平流 + 外力 + 尘源。xyz 速度（米/秒），w 浓度 */
const ADVECT = /* glsl */ `${HEAD}${GRID_GLSL}${SPLAT_GLSL}
uniform sampler2D uS, uM; uniform sampler3D uNoise; uniform float uDt, uFade, uTime;
void main(){
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy)); if (c.y >= int(NY)) { gl_FragColor = vec4(0.0); return; }
  if (at(uM, c).g > 0.5) { gl_FragColor = vec4(0.0); return; }
  vec3 g = vec3(c) + 0.5, p = worldOf(c); vec4 s0 = at(uS, c);
  // 两步回溯，漩涡不容易被抹平
  vec3 mid = g - s0.xyz * uDt * 0.5 / uCell; vec3 v1 = tri(uS, mid).xyz;
  vec4 s = tri(uS, g - v1 * uDt / uCell);
  // 平流会把细节磨糊：按局部极值做一次修正（MacCormack 的简化）
  float back = tri(uS, g - v1 * uDt / uCell + tri(uS, g - v1 * uDt / uCell).xyz * uDt / uCell).w;
  float lo = 1e9, hi = -1e9; { ivec3 k = ivec3(floor(g - v1 * uDt / uCell - 0.5)); for (int i = 0; i < 4; i++) { float q = at(uS, k + ivec3(i & 1, i >> 1, (i & 1) ^ (i >> 1))).w; lo = min(lo, q); hi = max(hi, q); } }
  s.w = clamp(s.w + (s0.w - back) * 0.35, min(lo, s.w), max(hi, s.w));
  vec3 v = s.xyz * exp(-uDt * 0.18); float d = s.w * exp(-uDt * uFade);
  // 浮力：浓的往下沉、往外铺；刚扬起的热尘略微上浮由尘源的初速度给出
  v.y -= 4.2 * min(d, 1.4) * uDt;
  // 小尺度湍流：网格分辨不了的扰动，只作用在有尘又在动的地方
  vec3 n = textureLod(uNoise, p / vec3(46.0, 38.0, 46.0) + vec3(0.0, -uTime * 0.02, uTime * 0.013), 0.0).gba - 0.46, m = textureLod(uNoise, p.zxy / 17.0 + uTime * 0.03, 0.0).gba - 0.46;
  v += (n * 9.0 + m * 6.0) * smoothstep(0.02, 0.5, d) * (0.35 + min(1.0, length(v) * 0.18)) * uDt;
  // 楼板拍到地上，底下的空气向四周挤出，上方的空气被吸下来补位：投影之后自然成一圈向外滚的涡环
  for (int i = 0; i < uN; i++) { float w = blob(p, i); vec3 q = (p - uSp[i].xyz) / uSp[i].w; v += vec3(q.x, q.y * 0.3, q.z) * w * uPush[i] * uDt * 3.4; v = mix(v, uSv[i].xyz, clamp(w * 0.75, 0.0, 1.0) * step(0.01, dot(uSv[i].xyz, uSv[i].xyz))); d += w * uSv[i].w; }
  if (c.y == 0) { v.y = max(v.y, 0.0); v.xz *= exp(-uDt * 0.5); }
  float L = length(v); if (L > 34.0) v *= 34.0 / L;
  // 靠近网格边缘淡出，不留方盒子的边
  vec3 e = min(g, N - g) / N; d *= smoothstep(0.0, 0.05, min(e.x, e.z)) * smoothstep(0.0, 0.10, (N.y - g.y) / N.y);
  gl_FragColor = vec4(v, clamp(d, 0.0, 3.0));
}`;

/** 压力图：r 压力，g 实心，b 散度 */
const DIVERGE = /* glsl */ `${HEAD}${GRID_GLSL}${SPLAT_GLSL}
uniform sampler2D uS, uM;
void main(){
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy)); if (c.y >= int(NY)) { gl_FragColor = vec4(0.0); return; }
  vec4 m = at(uM, c);
  float x0 = at(uS, c - ivec3(1,0,0)).x, x1 = at(uS, c + ivec3(1,0,0)).x, y0 = c.y == 0 ? 0.0 : at(uS, c - ivec3(0,1,0)).y, y1 = at(uS, c + ivec3(0,1,0)).y, z0 = at(uS, c - ivec3(0,0,1)).z, z1 = at(uS, c + ivec3(0,0,1)).z;
  float dv = 0.5 * ((x1 - x0) / uCell.x + (y1 - y0) / uCell.y + (z1 - z0) / uCell.z);
  vec3 p = worldOf(c); for (int i = 0; i < uN; i++) dv -= uPush[i] * 0.05 * blob(p, i);
  gl_FragColor = vec4(m.r * 0.85, m.g, dv, 1.0);
}`;
const JACOBI = /* glsl */ `${HEAD}${GRID_GLSL}
uniform sampler2D uP;
void main(){
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy)); if (c.y >= int(NY)) { gl_FragColor = vec4(0.0); return; }
  vec4 o = at(uP, c); vec3 k = 1.0 / (uCell * uCell); float s = 0.0;
  // 地面与实心格取自身压力（不可穿透），网格外为零（敞开）
  #define NB(d, w) { ivec3 q = c + d; float v = 0.0; if (q.y < 0) v = o.r; else if (q.x >= 0 && q.z >= 0 && q.x < int(NX) && q.z < int(NZ) && q.y < int(NY)) { vec4 t = at(uP, q); v = t.g > 0.5 ? o.r : t.r; } s += v * w; }
  NB(ivec3(1,0,0), k.x) NB(ivec3(-1,0,0), k.x) NB(ivec3(0,1,0), k.y) NB(ivec3(0,-1,0), k.y) NB(ivec3(0,0,1), k.z) NB(ivec3(0,0,-1), k.z)
  gl_FragColor = vec4((s - o.b) / (2.0 * (k.x + k.y + k.z)), o.g, o.b, 1.0);
}`;
const PROJECT = /* glsl */ `${HEAD}${GRID_GLSL}
uniform sampler2D uS, uP;
void main(){
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy)); if (c.y >= int(NY)) { gl_FragColor = vec4(0.0); return; }
  vec4 s = at(uS, c), o = at(uP, c); if (o.g > 0.5) { gl_FragColor = vec4(0.0); return; }
  #define PR(d) (texelP(c + d, o.r))
  vec3 a, b; vec4 t;
  t = at(uP, c + ivec3(1,0,0)); b.x = c.x + 1 >= int(NX) ? 0.0 : t.g > 0.5 ? o.r : t.r; t = at(uP, c - ivec3(1,0,0)); a.x = c.x == 0 ? 0.0 : t.g > 0.5 ? o.r : t.r;
  t = at(uP, c + ivec3(0,1,0)); b.y = c.y + 1 >= int(NY) ? 0.0 : t.g > 0.5 ? o.r : t.r; t = at(uP, c - ivec3(0,1,0)); a.y = c.y == 0 ? o.r : t.g > 0.5 ? o.r : t.r;
  t = at(uP, c + ivec3(0,0,1)); b.z = c.z + 1 >= int(NZ) ? 0.0 : t.g > 0.5 ? o.r : t.r; t = at(uP, c - ivec3(0,0,1)); a.z = c.z == 0 ? 0.0 : t.g > 0.5 ? o.r : t.r;
  gl_FragColor = vec4(s.xyz - 0.5 * (b - a) / uCell, s.w);
}`;
/** 每格的受光：r 太阳透过率，g 天光透过率 */
const LIGHT = /* glsl */ `${HEAD}${GRID_GLSL}
uniform sampler2D uS; uniform vec3 uSun; uniform float uK;
void main(){
  ivec3 c = cellOf(ivec2(gl_FragCoord.xy)); if (c.y >= int(NY)) { gl_FragColor = vec4(1.0); return; }
  vec3 g = vec3(c) + 0.5; float od = 0.0, up = 0.0, t = 0.0, st = uCell.x * 0.7;
  for (int i = 0; i < 9; i++) { t += st; vec3 q = g + uSun * t / uCell; if (q.y > NY || q.x < 0.0 || q.z < 0.0 || q.x > NX || q.z > NZ) break; od += tri(uS, q).w * st; st *= 1.28; }
  t = 0.0; st = uCell.y;
  for (int i = 0; i < 5; i++) { t += st; vec3 q = g + vec3(0.0, t / uCell.y, 0.0); if (q.y > NY) break; up += tri(uS, q).w * st; st *= 1.45; }
  gl_FragColor = vec4(exp(-od * uK), exp(-up * uK * 0.5), od, 1.0);
}`;

/** 占位图：每 4×4×4 格（外扩一格，连同插值会碰到的邻格）的最大浓度，空块整块跳过 */
const OCCUPY = /* glsl */ `${HEAD}${GRID_GLSL}
uniform sampler2D uS;
void main(){
  ivec2 f = ivec2(gl_FragCoord.xy); int bx = int(NX) / 4; ivec3 b = ivec3(f.x % bx, f.x / bx, f.y) * 4; float m = 0.0;
  for (int y = -1; y < 5; y++) for (int z = -1; z < 5; z++) for (int x = -1; x < 5; x++) m = max(m, at(uS, b + ivec3(x, y, z)).w);
  gl_FragColor = vec4(m, 0.0, 0.0, 1.0);
}`;

/** 画面：沿视线步进。rgb 为已乘不透明度的亮度，a 为透过率 */
const MARCH = /* glsl */ `${HEAD}${GRID_GLSL}
uniform sampler2D uS, uL, uZ, uO; uniform sampler3D uNoise; uniform mat4 uInv; uniform vec2 uLow, uHalf, uJit; uniform vec3 uCam, uFwd, uSun, uSunC, uAmb, uTint, uFogC; uniform float uK, uTime, uFrame, uFogK, uGrain;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hg(float c, float g){ float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (k * sqrt(k)); }
/** 约 -2..2，正值处鼓成一团；大团上长小团，像花菜 */
float puffs(vec3 p){ p /= uGrain; vec4 a = textureLod(uNoise, p / 27.0, 0.0), b = textureLod(uNoise, p.yzx / 9.0 + 0.37, 0.0); return ((a.g * 0.46 + a.b * 0.26 + a.a * 0.13 + b.b * 0.09 + b.a * 0.06) - 0.45) / 0.088; }
/** 噪声跟着气流走：两个错半拍的相位来回淡入淡出，不会越拉越长 */
float detail(vec3 p, vec3 v){
  float T = 3.2, a = fract(uTime / T), b = fract(uTime / T + 0.5), k = abs(2.0 * a - 1.0); vec3 m = v * T * 0.5;
  float n0 = puffs(p - m * (a - 0.5)), n1 = puffs(p + 17.0 - m * (b - 0.5));
  return mix(n1, n0, 1.0 - k) / sqrt(k * k + (1.0 - k) * (1.0 - k)); // 叠加后保持反差
}
/** 网格给出大形，噪声把边缘啃成清楚的团块；很稀的地方留一层薄霾 */
/** 只看大团的便宜版，用来估算朝太阳方向挡了多少 */
float rough(vec3 p){ vec4 a = textureLod(uNoise, p / uGrain / 27.0, 0.0); return (a.g * 0.6 + a.b * 0.4 - 0.45) / 0.115; }
float shape(float d, float n){ return smoothstep(0.0, 0.16, d - 0.24 + clamp(n, -2.2, 2.2) * (0.13 + 0.12 * min(d, 1.0))) * (0.35 + 0.9 * d) + d * 0.10; }
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oD;
void main(){
  vec2 uv = (gl_FragCoord.xy + uJit) / uLow; vec4 h = uInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vec3 rd = normalize(h.xyz / h.w - uCam);
  // 四个半分辨率深度里，棋盘格一半取近、一半取远：杆件和它背后的尘各有样本可用
  ivec2 zp = clamp(ivec2(uv * uHalf - 0.5), ivec2(0), ivec2(uHalf) - 2); float za = texelFetch(uZ, zp, 0).r, zb = texelFetch(uZ, zp + ivec2(1, 0), 0).r, zc = texelFetch(uZ, zp + ivec2(0, 1), 0).r, zd = texelFetch(uZ, zp + 1, 0).r;
  bool odd = ((int(gl_FragCoord.x) + int(gl_FragCoord.y) + int(uFrame)) & 1) == 1; float zs = (odd ? max(max(za, zb), max(zc, zd)) : min(min(za, zb), min(zc, zd))) / max(0.05, dot(rd, uFwd));
  vec3 hi = uLo + N * uCell, i0 = (uLo - uCam) / rd, i1 = (hi - uCam) / rd, mn = min(i0, i1), mx = max(i0, i1);
  float t0 = max(0.0, max(mn.x, max(mn.y, mn.z))), te = min(mx.x, min(mx.y, mx.z)), t1 = min(zs, te);
  oD = vec4(t1, min(zs, te), 0.0, 1.0);
  if (t1 <= t0) { oC = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float mu = dot(rd, uSun), ph = 0.72 + 0.28 * mix(hg(mu, 0.55), hg(mu, -0.2), 0.45), jit = fract(ign(gl_FragCoord.xy) + uFrame * 0.618034);
  vec3 L = vec3(0.0), gd = rd / uCell, go = (uCam - uLo) / uCell, up = step(vec3(0.0), gd) * 4.0; float T = 1.0, ds = 0.0, ws = 0.0, t = t0 + 1e-3, base = 0.0, near = 0.0, nup = 0.0, k = 0.0; bool gap = true;
  for (int i = 0; i < STEPS + 26; i++) {
    if (t > t1 || T < 0.03 || k >= float(STEPS)) break;
    vec3 g = go + gd * t, q = clamp(floor(g * 0.25), vec3(0.0), N * 0.25 - 1.0);
    if (texelFetch(uO, ivec2(int(q.y) * int(NX) / 4 + int(q.x), int(q.z)), 0).r < 0.012) { // 空块：一步走到块外
      vec3 e = (q * 4.0 + up - g) / gd; t += max(min(e.x, min(e.y, e.z)), 0.0) + 0.02; gap = true; continue; }
    if (base == 0.0) base = max(uCell.x * (FINE == 1 ? 0.55 : 0.85), (t1 - t) / float(STEPS) * 0.5);
    if (gap) { t += base * jit; gap = false; g = go + gd * t; }
    // 步长由近到远放大；前面已经够浓，后面走得更粗
    float st = base * (1.0 + 2.0 * k / float(STEPS)) * (1.6 - 0.6 * T); k += 1.0;
    vec4 s = tri(uS, g);
    if (s.w < 0.012) { t += st * 1.6; continue; }
    vec3 p = uCam + rd * t; float n = detail(p, s.xyz), d = shape(s.w, n);
    if (d > 0.004) {
      vec4 l = tri(uL, g);
      // 往太阳方向再探一小步：团块朝阳面亮、背阳面暗，轮廓才立得起来
      if (T > 0.22) {
        vec3 o = uSun * uGrain * 1.7; float dl = tri(uS, g + o / uCell).w;
        #if FINE == 1
        near = shape(dl, T > 0.6 ? detail(p + o, s.xyz) : rough(p + o)); nup = shape(tri(uS, g + vec3(0.0, uGrain * 1.5, 0.0) / uCell).w, n);
        #else
        near = shape(dl, rough(p + o)); nup = near;
        #endif
      }
      float sh = l.r * exp(-near * uK * uGrain * 3.4), sg = d * uK, tr = exp(-sg * st);
      vec3 S = uSunC * ph * (sh + 0.26 * pow(l.r, 0.4) * exp(-near * uK)) + uAmb * (0.22 + 0.78 * l.g) * (0.55 + 0.45 * exp(-nup * uK * 3.0)) * (0.86 + 0.09 * clamp(n, -2.0, 1.6));
      S *= uTint;
      L += T * S * (1.0 - tr); ds += t * T * (1.0 - tr); ws += T * (1.0 - tr); T *= tr;
    }
    t += st;
  }
  if (ws > 0.0) { float f = 1.0 - exp(-(ds / ws) * uFogK); L = mix(L, uFogC * (1.0 - T), f); oD.x = mix(t1, ds / ws, clamp(ws * 8.0, 0.0, 1.0)); }
  // 太阳被尘云挡住，地面和墙上落下它的影子
  vec3 q = (uCam + rd * zs - uLo) / uCell; if (all(greaterThan(q, vec3(0.0))) && all(lessThan(q, N))) T *= mix(0.42, 1.0, tri(uL, q).r);
  oC = vec4(L, T);
}`;

/**
 * 合成到半分辨率：本帧的稀疏样本按距离与深度加权，再和重投影过来的上一帧混合。
 * 历史按邻域的均值与方差收紧（Salvi 的方差裁剪），尘跑得快也不拖影。
 */
const RESOLVE = /* glsl */ `${HEAD}${GRID_GLSL}
uniform sampler2D uC, uD, uH, uZ; uniform mat4 uInv, uPrev; uniform vec3 uCam, uFwd; uniform vec2 uLow, uJit; uniform float uFresh, uKeep;
void main(){
  vec4 h = uInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 rd = normalize(h.xyz / h.w - uCam);
  vec3 hi = uLo + N * uCell, i0 = (uLo - uCam) / rd, i1 = (hi - uCam) / rd, mn = min(i0, i1), mx = max(i0, i1); float te = min(mx.x, min(mx.y, mx.z));
  if (te <= max(0.0, max(mn.x, max(mn.y, mn.z)))) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float ze = min(texelFetch(uZ, ivec2(gl_FragCoord.xy), 0).r / max(0.05, dot(rd, uFwd)), te);
  vec2 x = vUv * uLow - 0.5 - uJit; ivec2 b = ivec2(floor(x + 0.5)), top = ivec2(uLow) - 1; vec4 s = vec4(0.0), m1 = s, m2 = s; float w = 0.0, wm = 0.0, far = 0.0, conf = 0.0;
  for (int i = 0; i < 9; i++) {
    ivec2 q = clamp(b + ivec2(i % 3 - 1, i / 3 - 1), ivec2(0), top); vec4 c = texelFetch(uC, q, 0); vec2 d = texelFetch(uD, q, 0).rg, e = vec2(q) - x;
    float g = exp(-dot(e, e) * 1.1), a = 1.0 / (1.0 + 60.0 * abs(d.y - ze) / max(ze, 0.5)), k = g * a + 1e-5, v = a + 1e-3;
    s += c * k; far += d.x * k; w += k; m1 += c * v; m2 += c * c * v; wm += v; conf = max(conf, g * a);
  }
  s /= w; far /= w; m1 /= wm; vec4 sd = sqrt(max(m2 / wm - m1 * m1, vec4(0.0))) * 1.4 + 0.004;
  vec4 o = uPrev * vec4(uCam + rd * far, 1.0); vec2 u = o.xy / o.w * 0.5 + 0.5;
  if (uFresh < 0.5 && o.w > 0.0 && u.x > 0.0 && u.y > 0.0 && u.x < 1.0 && u.y < 1.0) {
    vec4 q = textureLod(uH, u, 0.0); if (q.a >= 0.0 && q.r >= 0.0) { s = mix(clamp(q, m1 - sd, m1 + sd), s, 1.0 - pow(1.0 - mix(0.05, 0.2, conf), uKeep)); }
  }
  gl_FragColor = s;
}`;

/** 低差异序列，用来错开每帧的采样位置 */
const halton = (i: number, b: number): number => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

type Splat = { p: V3; r: number; v: V3; d: number; push: number; w: number; left: number; life: number };
const TINT: Record<string, [number, number, number]> = { brick: [0.60, 0.40, 0.31], concrete: [0.60, 0.585, 0.56], steel: [0.44, 0.42, 0.40], wood: [0.56, 0.46, 0.34], tile: [0.55, 0.38, 0.32], panel: [0.64, 0.60, 0.53], ground: [0.55, 0.46, 0.35], glass: [0.6, 0.6, 0.6] };

export class DustSim {
  private s: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private pr: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private light: THREE.WebGLRenderTarget;
  private quad = new FullScreenQuad();
  private m: Record<'advect' | 'diverge' | 'jacobi' | 'project' | 'light' | 'occupy' | 'march' | 'resolve', THREE.ShaderMaterial>;
  private queue: Splat[] = [];
  private time = 0;
  private frame = 0;
  /** 还飘着多少尘；为零时整套计算与绘制都跳过 */
  private left = 0;
  private quiet = 0;
  private tint = new THREE.Vector3(0.6, 0.57, 0.53);
  /** 流体分两帧算：0 = 等下一步，1 = 前一半已算好 */
  private stage = 0;
  private owed = 0;
  private stepAt = 0;
  private side = 1;
  private occ: THREE.WebGLRenderTarget;
  // 屏幕侧：低分辨率步进结果与半分辨率历史
  private low: THREE.WebGLRenderTarget | null = null;
  private hist: THREE.WebGLRenderTarget[] = [];
  private fresh = true;
  private views = 0;
  private prev = new THREE.Matrix4();
  /** 步进分辨率的倍率（0.5–1），掉帧时先降它；只改视口，不重新分配显存 */
  res = 1;
  readonly cell: THREE.Vector3;
  readonly iterations: number;
  private budget: number;

  constructor(private r: THREE.WebGLRenderer, q: 'medium' | 'high', box: DustBox, solids: readonly Solid[], noise: THREE.Data3DTexture | THREE.Texture, sun: THREE.Vector3, sunC: THREE.Color, amb: THREE.Color) {
    const [NX, NY, NZ, TX] = GRID[q], TY = Math.ceil(NY / TX);
    this.iterations = q === 'high' ? 14 : 10;
    this.cell = new THREE.Vector3(box.w / NX, box.h / NY, box.w / NZ);
    const lo = new THREE.Vector3(box.cx - box.w / 2, 0, box.cz - box.w / 2);
    const rt = (f: THREE.MagnificationTextureFilter = THREE.LinearFilter): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(NX * TX, NZ * TY, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: f as THREE.MinificationTextureFilter, magFilter: f });
    this.s = [rt(), rt()];
    this.pr = [rt(THREE.NearestFilter), rt(THREE.NearestFilter)];
    this.light = rt();
    this.occ = new THREE.WebGLRenderTarget((NX / 4) * (NY / 4), NZ / 4, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.budget = q === 'high' ? 230_000 : 130_000;
    const f = (n: number): string => n.toFixed(1);
    const defines = { NX: f(NX), NY: f(NY), NZ: f(NZ), TX: f(TX), TY: f(TY) };
    const grid = { uLo: { value: lo }, uCell: { value: this.cell } };
    const sp = { uN: { value: 0 }, uSp: { value: Array.from({ length: MAX_SPLAT }, () => new THREE.Vector4()) }, uSv: { value: Array.from({ length: MAX_SPLAT }, () => new THREE.Vector4()) }, uPush: { value: new Float32Array(MAX_SPLAT) } };
    const mk = (fs: string, u: Record<string, THREE.IUniform>, d: Record<string, unknown> = {}, v3 = false): THREE.ShaderMaterial => new THREE.ShaderMaterial({ glslVersion: v3 ? THREE.GLSL3 : null, vertexShader: VS, fragmentShader: fs, uniforms: { ...grid, ...u }, defines: { ...defines, ...d }, depthTest: false, depthWrite: false });
    const uK = { value: 0.42 / this.cell.x ** 0.5 }, uNoise = { value: noise };
    this.m = {
      advect: mk(ADVECT, { ...sp, uS: { value: null }, uM: { value: null }, uNoise, uDt: { value: 0 }, uFade: { value: 0.05 }, uTime: { value: 0 } }),
      diverge: mk(DIVERGE, { ...sp, uS: { value: null }, uM: { value: null } }),
      jacobi: mk(JACOBI, { uP: { value: null } }),
      project: mk(PROJECT, { uS: { value: null }, uP: { value: null } }),
      light: mk(LIGHT, { uS: { value: null }, uSun: { value: sun }, uK }),
      occupy: mk(OCCUPY, { uS: { value: null } }),
      resolve: mk(RESOLVE, { uC: { value: null }, uD: { value: null }, uH: { value: null }, uZ: { value: null }, uInv: { value: new THREE.Matrix4() }, uPrev: { value: this.prev }, uCam: { value: new THREE.Vector3() }, uFwd: { value: new THREE.Vector3() }, uLow: { value: new THREE.Vector2() }, uJit: { value: new THREE.Vector2() }, uFresh: { value: 1 }, uKeep: { value: 1 } }),
      march: mk(MARCH, { uO: { value: this.occ.texture }, uLow: { value: new THREE.Vector2() }, uHalf: { value: new THREE.Vector2() }, uJit: { value: new THREE.Vector2() }, uS: { value: null }, uL: { value: this.light.texture }, uZ: { value: null }, uNoise, uInv: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() }, uFwd: { value: new THREE.Vector3() }, uSun: { value: sun },
        uSunC: { value: new THREE.Vector3(sunC.r, sunC.g, sunC.b).multiplyScalar(1.4 / Math.PI) }, uAmb: { value: new THREE.Vector3(amb.r, amb.g, amb.b) }, uTint: { value: this.tint }, uFogC: { value: new THREE.Vector3() }, uFogK: { value: 0 }, uK, uTime: { value: 0 }, uFrame: { value: 0 }, uGrain: { value: Math.max(0.75, this.cell.x) ** 0.8 } }, { STEPS: q === 'high' ? 56 : 30, FINE: q === 'high' ? 1 : 0 }, true),
    };
    this.solid(solids, lo, NX, NY, NZ, TX, TY);
    this.reset();
  }

  /** 把邻楼等不动的实体填进网格 */
  private solid(list: readonly Solid[], lo: THREE.Vector3, NX: number, NY: number, NZ: number, TX: number, TY: number): void {
    const d = new Float32Array(NX * TX * NZ * TY * 4), c = this.cell;
    for (const b of list) {
      const x0 = Math.max(0, Math.round((b.x - b.hx - lo.x) / c.x)), x1 = Math.min(NX, Math.round((b.x + b.hx - lo.x) / c.x)), z0 = Math.max(0, Math.round((b.z - b.hz - lo.z) / c.z)), z1 = Math.min(NZ, Math.round((b.z + b.hz - lo.z) / c.z));
      const y0 = Math.max(0, Math.floor((b.y - b.hy) / c.y)), y1 = Math.min(NY, Math.round((b.y + b.hy) / c.y));
      for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) d[(((Math.floor(y / TX) * NZ + z) * NX * TX) + (y % TX) * NX + x) * 4 + 1] = 1;
    }
    const t = new THREE.DataTexture(d, NX * TX, NZ * TY, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    this.mask = t;
  }
  private mask!: THREE.DataTexture;

  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void { this.quad.material = m; this.r.setRenderTarget(to); this.quad.render(this.r); }

  private reset(): void {
    const r = this.r, keep = r.getRenderTarget(), auto = r.autoClear, a = r.getClearAlpha(), c = r.getClearColor(new THREE.Color());
    r.setClearColor(0, 0);
    for (const t of this.s) { r.setRenderTarget(t); r.clear(true, false, false); }
    // 压力图初值带上实心标记
    r.autoClear = false;
    const copy = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: 'varying vec2 vUv; uniform sampler2D t; void main(){ gl_FragColor = texture2D(t, vUv); }', uniforms: { t: { value: this.mask } }, depthTest: false, depthWrite: false });
    for (const t of this.pr) this.pass(copy, t);
    copy.dispose();
    r.setClearColor(c, a);
    r.setRenderTarget(keep); r.autoClear = auto;
    this.left = 0; this.queue.length = 0; this.stage = 0; this.owed = 0; this.fresh = true;
  }
  clear(): void { if (this.left > 0 || this.queue.length) this.reset(); }

  get active(): boolean { return this.left > 0.02 || this.queue.length > 0; }

  /**
   * 扬起一团尘：r 半径（米），v 速度，d 总共添加的浓度，push 挤出空气的强度（每秒体积膨胀率），life 持续多久（秒）。
   * 挨得近的并成一个，一帧几百处碎裂也只算二十来团。
   */
  splat(p: V3, r: number, v: V3, d: number, push = 0, mat = 'concrete', life = 0.1): void {
    const R = Math.max(r, this.cell.x * 1.05, this.cell.y * 0.8), D = d * Math.min(1, (r / R) ** 2), w = (D + push * 0.06) * R ** 3;
    const t = TINT[mat] ?? TINT.concrete, k = Math.min(0.4, (D * R ** 3) / (300 + this.left));
    this.tint.lerp(new THREE.Vector3(...t), k * 0.5);
    for (const o of this.queue) {
      if (Math.hypot(o.p.x - p.x, o.p.y - p.y, o.p.z - p.z) > Math.max(o.r, R) * 0.7 || o.r < R * 0.6) continue;
      const a = w / (w + o.w);
      o.v = { x: o.v.x + (v.x - o.v.x) * a, y: o.v.y + (v.y - o.v.y) * a, z: o.v.z + (v.z - o.v.z) * a };
      o.d = Math.min(o.d + D * Math.min(1, (R / o.r) ** 3), 1.6); o.push = Math.max(o.push, push); o.w += w; o.left = Math.max(o.left, life); o.life = Math.max(o.life, life);
      return;
    }
    if (this.queue.length < 160) this.queue.push({ p: { ...p }, r: R, v, d: D, push, w, left: life, life });
  }

  /** 显卡恢复后重来 */
  restore(noise: THREE.Data3DTexture | THREE.Texture): void { this.m.advect.uniforms.uNoise.value = noise; this.mask.needsUpdate = true; this.reset(); }

  update(dt: number): void {
    if (dt <= 0 || !this.active) return;
    this.owed += dt;
    if (this.stage === 1) { this.finish(); return; }
    // 每秒最多三十来步；慢动作里照样每两帧走一小步，尘不会一顿一顿
    const now = performance.now();
    if (this.owed < 1 / 32 && now - this.stepAt < 1000 / 34) return;
    this.stepAt = now;
    this.begin(Math.min(this.owed, 1 / 20));
    this.owed = 0;
    if (dt > 1 / 38) this.finish(); // 帧率本来就低，不再拖到下一帧
  }

  /** 前一半：外力、平流、散度，压力迭代做一半 */
  private begin(dt: number): void {
    this.time += dt; this.frame++;
    const n = Math.min(MAX_SPLAT, this.queue.length), A = this.m.advect.uniforms;
    if (this.queue.length > MAX_SPLAT) this.queue.sort((a, b) => b.w - a.w);
    let add = 0;
    for (let i = 0; i < n; i++) {
      const s = this.queue[i];
      (A.uSp.value as THREE.Vector4[])[i].set(s.p.x, s.p.y, s.p.z, s.r);
      const part = Math.min(1, dt / s.left);
      (A.uSv.value as THREE.Vector4[])[i].set(s.v.x, s.v.y, s.v.z, s.d * part);
      (A.uPush.value as Float32Array)[i] = s.push * (s.left / s.life);
      add += s.d * part * s.r ** 3 * 5.5;
      s.d -= s.d * part; s.left -= dt;
    }
    this.queue = this.queue.filter((s, i) => (i < n ? s.left > 1e-4 : (s.left -= dt) > -0.15)); // 排不上号的等几帧，过时作废
    A.uN.value = n;
    this.quiet = add > 0 ? 0 : this.quiet + dt;
    // 起初散得慢，停下来以后逐渐落定，好让人看清现场
    const fade = 0.035 + 0.16 * THREE.MathUtils.smoothstep(this.quiet, 9, 26);
    if (this.left <= 0.02 && add > 0) this.fresh = true;
    this.left = (this.left + add) * Math.exp(-dt * fade);
    if (this.left < 25 && this.quiet > 6) this.left *= Math.exp(-dt * 2);
    this.guard(() => {
      A.uDt.value = dt; A.uFade.value = fade; A.uTime.value = this.time; A.uS.value = this.s[0].texture; A.uM.value = this.pr[0].texture;
      this.pass(this.m.advect, this.s[1]);
      const D = this.m.diverge.uniforms;
      D.uS.value = this.s[1].texture; D.uM.value = this.pr[0].texture;
      this.pass(this.m.diverge, this.pr[1]);
      this.side = 1;
      this.relax(this.iterations >> 1);
    });
    this.stage = 1;
  }

  /** 后一半：剩下的压力迭代、投影、受光与占位图。画面在此之前一直用上一步的完整结果 */
  private finish(): void {
    this.guard(() => {
      this.relax(this.iterations - (this.iterations >> 1));
      const P = this.m.project.uniforms;
      P.uS.value = this.s[1].texture; P.uP.value = this.pr[this.side].texture;
      this.pass(this.m.project, this.s[0]);
      if (this.side === 1) this.pr.reverse();
      this.m.light.uniforms.uS.value = this.m.occupy.uniforms.uS.value = this.s[0].texture;
      this.pass(this.m.light, this.light);
      this.pass(this.m.occupy, this.occ);
    });
    this.stage = 0;
  }
  private relax(n: number): void { for (let i = 0; i < n; i++) { this.m.jacobi.uniforms.uP.value = this.pr[this.side].texture; this.pass(this.m.jacobi, this.pr[1 - this.side]); this.side = 1 - this.side; } }
  private guard(f: () => void): void { const r = this.r, keep = r.getRenderTarget(), auto = r.autoClear; r.autoClear = false; f(); r.setRenderTarget(keep); r.autoClear = auto; }

  /** 低分辨率步进，再与历史合成；返回与 depth 同尺寸的画面（rgb 亮度，a 透过率）。depth 为线性视深 */
  render(depth: THREE.WebGLRenderTarget, cam: THREE.PerspectiveCamera, fogC: THREE.Color, fogK: number, dt: number): THREE.Texture {
    const W = depth.width, H = depth.height, k = Math.min(0.5, Math.sqrt(this.budget / (W * H)));
    if (!this.low || this.hist[0].width !== W || this.hist[0].height !== H) this.alloc(W, H, k);
    const low = this.low!, w = Math.max(8, Math.round(low.width * this.res)), h = Math.max(8, Math.round(low.height * this.res)), i = this.views++ % 16 + 1;
    low.viewport.set(0, 0, w, h);
    const M = this.m.march.uniforms, S = this.m.resolve.uniforms;
    M.uS.value = this.s[0].texture; M.uZ.value = S.uZ.value = depth.texture; M.uTime.value = this.time + this.owed; M.uFrame.value = this.views % 16;
    (M.uInv.value as THREE.Matrix4).multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse); (S.uInv.value as THREE.Matrix4).copy(M.uInv.value as THREE.Matrix4);
    for (const u of [M, S]) { (u.uCam.value as THREE.Vector3).setFromMatrixPosition(cam.matrixWorld); cam.getWorldDirection(u.uFwd.value as THREE.Vector3); (u.uLow.value as THREE.Vector2).set(w, h); (u.uJit.value as THREE.Vector2).set(halton(i, 2) - 0.5, halton(i, 3) - 0.5); }
    (M.uHalf.value as THREE.Vector2).set(W, H);
    (M.uFogC.value as THREE.Vector3).set(fogC.r, fogC.g, fogC.b); M.uFogK.value = fogK;
    this.pass(this.m.march, low);
    S.uC.value = low.textures[0]; S.uD.value = low.textures[1]; S.uH.value = this.hist[0].texture; S.uFresh.value = this.fresh ? 1 : 0; S.uKeep.value = THREE.MathUtils.clamp(dt * 60, 0.5, 4);
    this.pass(this.m.resolve, this.hist[1]);
    this.hist.reverse(); this.fresh = false;
    this.prev.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    return this.hist[0].texture;
  }
  private alloc(W: number, H: number, k: number): void {
    this.low?.dispose(); for (const t of this.hist) t.dispose();
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false } as const;
    this.low = new THREE.WebGLRenderTarget(Math.max(8, Math.round(W * k)), Math.max(8, Math.round(H * k)), { ...o, count: 2, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.hist = [0, 1].map(() => new THREE.WebGLRenderTarget(W, H, { ...o, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
    this.fresh = true;
  }

  /** 后台编译着色器，编好后空跑一遍，让驱动把真正用到的变体也备好；第一炮就不会卡住 */
  async warm(depth: () => THREE.WebGLRenderTarget | null, cam: THREE.PerspectiveCamera): Promise<void> {
    const r = this.r, sc = new THREE.Scene(), geo = new THREE.PlaneGeometry(), keep = r.getRenderTarget();
    for (const m of Object.values(this.m)) sc.add(new THREE.Mesh(geo, m));
    r.setRenderTarget(this.light);
    const done = r.compileAsync(sc, cam);
    r.setRenderTarget(keep);
    await done;
    geo.dispose();
    const z = depth();
    if (this.gone || this.active || !z) return;
    this.m.advect.uniforms.uN.value = 0;
    this.stage = 1; this.guard(() => { this.pass(this.m.advect, this.s[1]); this.pass(this.m.diverge, this.pr[1]); });
    this.side = 1; this.finish();
    this.guard(() => { this.render(z, cam, new THREE.Color(), 0, 1 / 60); });
    this.reset();
  }
  private gone = false;

  dispose(): void {
    this.gone = true;
    for (const t of [...this.s, ...this.pr, this.light, this.occ, ...this.hist]) t.dispose();
    this.low?.dispose();
    this.mask.dispose();
    for (const m of Object.values(this.m)) m.dispose();
    this.quad.dispose();
  }
}
