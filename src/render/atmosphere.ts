import type { V3 } from '../core/math';

/**
 * 大气单次散射（瑞利 + 米氏 + 臭氧），外加一项各向同性的多重散射近似。
 * 着色器里画天空、这里算太阳颜色与雾色，用的是同一组常数，所以光照与天空一致。
 * 参考 Hillaire 2016 / 2020。长度单位：米。
 */
export const AIR = {
  R: 6360e3, top: 6460e3,
  ray: [5.802e-6, 13.558e-6, 33.1e-6], hr: 8000,
  mie: 3.996e-6, mieExt: 8.396e-6, hm: 1200, g: 0.78,
  ozone: [0.65e-6, 1.881e-6, 0.085e-6],
} as const;

type C3 = [number, number, number];

function exitDist(h: number, cos: number, top: number): number {
  const r = AIR.R + h;
  const b = r * cos;
  return -b + Math.sqrt(Math.max(0, b * b - r * r + top * top));
}

/** 从高度 h 沿仰角余弦 cos 方向到大气顶的光学厚度 */
function depth(h: number, cos: number, haze: number, n = 12): C3 {
  const L = exitDist(h, cos, AIR.top), dt = L / n;
  const o: C3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * dt;
    const r = Math.sqrt((AIR.R + h) ** 2 + t * t + 2 * (AIR.R + h) * t * cos);
    const y = Math.max(0, r - AIR.R);
    const dr = Math.exp(-y / AIR.hr) * dt, dm = Math.exp(-y / AIR.hm) * dt * haze, dz = Math.max(0, 1 - Math.abs(y - 25000) / 15000) * dt;
    for (let k = 0; k < 3; k++) o[k] += AIR.ray[k] * dr + AIR.mieExt * dm + AIR.ozone[k] * dz;
  }
  return o;
}

/** 太阳光穿过大气到达高度 h 后剩下的比例 */
export function sunTransmittance(sinEl: number, haze: number, h = 0): C3 {
  const d = depth(h, sinEl, haze, 24);
  return [Math.exp(-d[0]), Math.exp(-d[1]), Math.exp(-d[2])];
}

/** 地面看向 dir 的天空亮度（太阳大气层外照度取 1） */
export function skyRadiance(dir: V3, sun: V3, haze: number, n = 24): C3 {
  const L = exitDist(2, Math.max(0.005, dir.y), AIR.top), out: C3 = [0, 0, 0], tau: C3 = [0, 0, 0];
  const mu = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
  const pr = (3 / (16 * Math.PI)) * (1 + mu * mu), g = AIR.g;
  const pm = (3 / (8 * Math.PI)) * (((1 - g * g) * (1 + mu * mu)) / ((2 + g * g) * (1 + g * g - 2 * g * mu) ** 1.5));
  let t0 = 0;
  for (let i = 0; i < n; i++) {
    const t1 = L * ((i + 1) / n) ** 2, t = (t0 + t1) / 2, dt = t1 - t0;
    t0 = t1;
    const r = Math.sqrt((AIR.R + 2) ** 2 + t * t + 2 * (AIR.R + 2) * t * Math.max(0.005, dir.y));
    const y = Math.max(0, r - AIR.R);
    const dr = Math.exp(-y / AIR.hr), dm = Math.exp(-y / AIR.hm) * haze, dz = Math.max(0, 1 - Math.abs(y - 25000) / 15000);
    const cs = ((AIR.R + 2) * sun.y + t * mu) / r;
    const ts = cs > -0.05 ? depth(y, Math.max(0.0, cs), haze, 8) : [40, 40, 40];
    for (let k = 0; k < 3; k++) {
      const ext = AIR.ray[k] * dr + AIR.mieExt * dm + AIR.ozone[k] * dz;
      const T = Math.exp(-(tau[k] + ext * dt * 0.5));
      const S = Math.exp(-ts[k]);
      const sc = AIR.ray[k] * dr * pr + AIR.mie * dm * pm;
      const ms = (AIR.ray[k] * dr + AIR.mie * dm) * MULTI * (0.35 + 0.65 * S) * Math.max(0, sun.y + 0.12);
      out[k] += T * (sc * S + ms) * dt;
      tau[k] += ext * dt;
    }
  }
  return out;
}

/** 多重散射的强度系数 */
export const MULTI = 0.07;

export const ATMO_GLSL = /* glsl */ `
const float AR = ${AIR.R.toFixed(1)}, AT = ${AIR.top.toFixed(1)};
const vec3 BR = vec3(${AIR.ray.map((x) => x.toExponential(4)).join(', ')}), BO = vec3(${AIR.ozone.map((x) => x.toExponential(4)).join(', ')});
const float BM = ${AIR.mie.toExponential(4)}, BME = ${AIR.mieExt.toExponential(4)};
float airExit(float h, float c){ float b = (AR + h) * c; return -b + sqrt(max(0.0, h * (h + 2.0 * AR) * (c * c - 1.0) + AR * AR * (c * c - 1.0) + AT * AT)); }
vec3 airDen(float y){ return vec3(exp(-y / ${AIR.hr.toFixed(1)}), exp(-y / ${AIR.hm.toFixed(1)}) * uHaze, max(0.0, 1.0 - abs(y - 25000.0) / 15000.0)); }
vec3 airExt(vec3 d){ return BR * d.x + BME * d.y + BO * d.z; }
float airH(float h, float t, float c){ return max(0.0, h + t * c + t * t * (1.0 - c * c) / (2.0 * (AR + h))); }
vec3 airDepth(float h, float c){ float L = airExit(h, c), dt = L / 8.0; vec3 o = vec3(0.0); for (int i = 0; i < 8; i++) o += airExt(airDen(airH(h, (float(i) + 0.5) * dt, c))) * dt; return o; }
vec3 airSky(vec3 dir, vec3 sun){
  float c = max(0.005, dir.y), L = airExit(2.0, c), mu = dot(dir, sun), g = ${AIR.g.toFixed(3)};
  float pr = 0.0596831 * (1.0 + mu * mu), pm = 0.1193662 * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 o = vec3(0.0), tau = vec3(0.0); float t0 = 0.0;
  for (int i = 0; i < 24; i++) {
    float f = (float(i) + 1.0) / 24.0, t1 = L * f * f, t = 0.5 * (t0 + t1), dt = t1 - t0; t0 = t1;
    float y = airH(2.0, t, c); vec3 d = airDen(y);
    float cs = (AR * sun.y + t * mu) / (AR + y);
    vec3 S = cs > -0.05 ? exp(-airDepth(y, max(0.0, cs))) : vec3(0.0);
    vec3 e = airExt(d), T = exp(-(tau + e * dt * 0.5));
    o += T * ((BR * d.x * pr + BM * d.y * pm) * S + (BR * d.x + BM * d.y) * ${MULTI.toFixed(4)} * (0.35 + 0.65 * S) * max(0.0, sun.y + 0.12)) * dt;
    tau += e * dt;
  }
  return o;
}
`;
