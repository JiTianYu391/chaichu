import * as THREE from 'three';

/**
 * 水面共用部分：海面、水塘、河道、积水用的是同一套波面，合成阶段的屏幕空间反射也按它求法线。
 *  - 波面：几十列随机方向的正弦波按风浪谱叠成一张可平铺的坡度图，三种尺度、不同流向叠加，看不出重复；
 *  - 远处：逐级缩小时把丢掉的坡度方差并进粗糙度（LEAN 映射的思路），远水不闪、阳光拉出一片碎金；
 *  - 落水：最多八圈涟漪，解析求坡度，不用另开高度场。
 */
const N = 256;

function waveTexture(): THREE.DataTexture {
  let seed = 20;
  const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const S = new Float32Array(N), C = new Float32Array(N);
  for (let i = 0; i < N; i++) { S[i] = Math.sin((i / N) * Math.PI * 2); C[i] = Math.cos((i / N) * Math.PI * 2); }
  const sx = new Float32Array(N * N), sz = new Float32Array(N * N);
  for (let w = 0; w < 72; w++) {
    // 波数越大波高越小；方向集中在主风向附近，留一些侧浪
    const k = 2 + 30 * rnd() ** 1.7, a = (rnd() + rnd() + rnd() - 1.5) * 1.5, kx = Math.round(k * Math.cos(a)), kz = Math.round(k * Math.sin(a)), L = Math.hypot(kx, kz);
    if (L < 1) continue;
    const amp = L ** -0.55, ph = Math.floor(rnd() * N), ax = (kx / L) * amp, az = (kz / L) * amp;
    for (let j = 0, q = 0; j < N; j++) for (let i = 0; i < N; i++, q++) {
      const t = (kx * i + kz * j + ph) & (N - 1), s = C[t] * (1 + 0.5 * S[t]); // 波峰尖、波谷平
      sx[q] += ax * s; sz[q] += az * s;
    }
  }
  let v = 0;
  for (let q = 0; q < N * N; q++) v += sx[q] ** 2 + sz[q] ** 2;
  const g = 1 / Math.sqrt(v / (N * N)), H = THREE.DataUtils.toHalfFloat;
  let d = new Float32Array(N * N * 3);
  for (let q = 0; q < N * N; q++) { const x = sx[q] * g, z = sz[q] * g; d[q * 3] = x; d[q * 3 + 1] = z; d[q * 3 + 2] = x * x + z * z; }
  // 自己算各级缩小图：半浮点纹理的自动生成要额外扩展
  const mips: { data: Uint16Array<ArrayBuffer>; width: number; height: number }[] = [];
  for (let n = N; ; n >>= 1) {
    const o = new Uint16Array(n * n * 4);
    for (let q = 0; q < n * n; q++) { o[q * 4] = H(d[q * 3]); o[q * 4 + 1] = H(d[q * 3 + 1]); o[q * 4 + 2] = H(d[q * 3 + 2]); o[q * 4 + 3] = H(1); }
    mips.push({ data: o, width: n, height: n });
    if (n === 1) break;
    const h = n >> 1, e = new Float32Array(h * h * 3);
    for (let j = 0; j < h; j++) for (let i = 0; i < h; i++) for (let c = 0; c < 3; c++) e[(j * h + i) * 3 + c] = (d[(j * 2 * n + i * 2) * 3 + c] + d[(j * 2 * n + i * 2 + 1) * 3 + c] + d[((j * 2 + 1) * n + i * 2) * 3 + c] + d[((j * 2 + 1) * n + i * 2 + 1) * 3 + c]) / 4;
    d = e;
  }
  const t = new THREE.DataTexture(mips[0].data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mipmaps = mips;
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

const RIPS = 8;
/** 全局一份，材质与合成阶段引用同一组 uniform */
export const WATER = {
  uWaves: { value: null as THREE.DataTexture | null },
  uWT: { value: 0 },
  /** x z 起始时刻 强度 */
  uRip: { value: Array.from({ length: RIPS }, () => new THREE.Vector4(0, 0, -100, 0)) },
};
let head = 0;
export const waterUniforms = (): typeof WATER => { WATER.uWaves.value ??= waveTexture(); return WATER; };
export function waterClock(dt: number): void { WATER.uWT.value += dt; }
export function waterReset(): void { for (const r of WATER.uRip.value) r.set(0, 0, -100, 0); }
/** 有东西落水：k 0..3 */
export function ripple(x: number, z: number, k: number): void {
  const t = WATER.uWT.value, R = WATER.uRip.value;
  // 离得近、刚起的一圈直接加强，不占新名额
  const near = R.find((r) => t - r.z < 0.35 && Math.hypot(r.x - x, r.y - z) < 3);
  if (near) { near.w = Math.min(3, Math.max(near.w, k) + 0.1); return; }
  R[head].set(x, z, t, Math.min(3, k)); head = (head + 1) % RIPS;
}

export const WATER_GLSL = /* glsl */ `
uniform sampler2D uWaves; uniform float uWT; uniform vec4 uRip[${RIPS}];
/** 返回 xy 坡度、z 看不清的那部分方差、w 落水处的白沫。foot：一个像素盖住多少米 */
vec4 waves(vec2 p, float chop, float foot){
  const mat2 A = mat2(0.8, 0.6, -0.6, 0.8), B = mat2(0.28, 0.96, -0.96, 0.28);
  float l = log2(max(foot, 1e-4) * ${N}.0);
  vec4 a = textureLod(uWaves, p / 47.0 + uWT * vec2(-0.017, 0.004), max(0.0, l - 5.55));
  vec4 b = textureLod(uWaves, (p * A) / 13.0 + uWT * vec2(-0.043, 0.010), max(0.0, l - 3.70));
  vec4 c = textureLod(uWaves, (p * B) / 3.7 + uWT * vec2(-0.090, 0.031), max(0.0, l - 1.89));
  // 风一阵一阵的，水面有皱的地方也有平的地方
  float gust = 0.55 + 0.9 * smoothstep(-0.6, 0.9, textureLod(uWaves, p / 310.0 + uWT * 0.002, 2.0).x);
  vec3 k = vec3(0.050, 0.055 * gust, 0.050 * gust) * chop;
  vec2 s = a.xy * k.x + A * b.xy * k.y + B * c.xy * k.z;
  float v = max(0.0, a.z - dot(a.xy, a.xy)) * k.x * k.x + max(0.0, b.z - dot(b.xy, b.xy)) * k.y * k.y + max(0.0, c.z - dot(c.xy, c.xy)) * k.z * k.z, foam = 0.0;
  for (int i = 0; i < ${RIPS}; i++) {
    float t = uWT - uRip[i].z; if (t < 0.0 || t > 9.0) continue;
    vec2 d = p - uRip[i].xy; float r = length(d), K = uRip[i].w, R = 0.6 + (2.2 + 0.5 * K) * t, w = 0.7 + 0.45 * t, e = (r - R) / w;
    if (r > 40.0) continue;
    s += d / max(r, 0.05) * 0.24 * K * exp(-e * e) * cos((r - R) * 4.2 / (0.8 + 0.25 * t)) * exp(-t * 0.42) * smoothstep(0.0, 0.5, r);
    float n = b.x * 0.5 + c.x * 0.5;
    foam = max(foam, smoothstep(0.15, 0.75, K * 0.6 * exp(-t * 0.5) * (1.2 - r / (1.2 + K * 1.7 + t * 0.7)) + n * 0.12));
  }
  return vec4(s, v, foam);
}`;

/** 海面材质：码头边的浑绿到外海的深色；中高画质在 alpha 里留下反射权重，合成时补上岸上建筑的倒影 */
export function seaMaterial(quay: number, low: boolean): THREE.Material {
  waterUniforms();
  const m = low ? new THREE.MeshLambertMaterial({ color: 0x1d302f }) : new THREE.MeshStandardMaterial({ color: 0x10211f, roughness: 0.05, metalness: 0 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WATER);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying mat3 vTb;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xyz; vTb = mat3(viewMatrix);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying mat3 vTb; ${WATER_GLSL}\nvec4 gW; vec3 gWN;`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 eye = cameraPosition - vW; float far = length(eye); eye /= far;
        gW = waves(vW.xz, 1.0, far * 0.0011 / sqrt(max(eye.y, 0.02)));
        gWN = normalize(vec3(-gW.x, 1.0, -gW.y));
        { float q = vW.x - ${quay.toFixed(2)}; vec2 f = textureLod(uWaves, vW.xz / 5.1 + uWT * vec2(0.012, -0.02), max(0.0, log2(far * 0.055))).xy;
          // 迎着看的浪面透光，更绿；近岸泥沙多
          diffuseColor.rgb *= 1.0 + 0.7 * clamp(dot(gW.xy, eye.xz) * 5.0, -0.5, 1.0); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.034, 0.048, 0.034), 0.75 * smoothstep(20.0, 0.0, q));
          float edge = smoothstep(0.9, 0.1, q + 0.35 * f.x), near = smoothstep(4.5, 0.0, q), scum = smoothstep(0.5, 1.5, f.x * 0.8 + 1.1 * near) * near;
          float foam = max(max(edge * smoothstep(-0.5, 0.9, f.y), scum * 0.35), gW.w * smoothstep(-1.4, 0.4, f.x + f.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.66, 0.64), foam * 0.8); gW.w = foam; }`);
    if (low) s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
        #ifdef USE_FOG
        { float F = 0.02 + 0.98 * pow(1.0 - clamp(dot(eye, gWN), 0.0, 1.0), 5.0); outgoingLight = mix(outgoingLight, fogColor * mix(0.75, 1.0, F), F * (1.0 - gW.w)); }
        #endif
        #include <opaque_fragment>`);
    else s.fragmentShader = waterLit(s.fragmentShader, 'gW', 'gWN', '1.0').replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0 - 0.98 * (1.0 - gW.w);');
  };
  m.customProgramCacheKey = () => `sea-${low}-${quay}`;
  return m;
}

/** 给标准材质接上水的法线、方差折算的粗糙度和水的正面反射率（0.02）。k：这个像素有多大程度是水 */
export const waterLit = (fs: string, w: string, n: string, k: string): string => fs
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    if (${k} > 0.001) { vec3 V = normalize(cameraPosition - WPOS), wn = ${n}, r = reflect(-V, wn); if (r.y < 0.02) { r.y = 0.04 - r.y; wn = normalize(normalize(r) + V); } normal = normalize(mix(normal, normalize(vTb * wn), ${k})); }`.replace('WPOS', w === 'gW' ? 'vW' : 'vec3(vG.x, 0.0, vG.y)'))
  .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
    if (${k} > 0.001) { float a2 = 0.0016 + 2.0 * ${w}.z + 0.35 * ${w}.w; material.roughness = mix(material.roughness, clamp(sqrt(sqrt(a2)), 0.05, 0.9), ${k}); material.specularColor = mix(material.specularColor, vec3(0.02), ${k}); material.specularColorBlended = material.specularColor; }`);
