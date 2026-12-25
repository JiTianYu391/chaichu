import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/math';
import { type LevelDef, type Mound, type Theme, moundProfile } from '../levels';
import { type LayerName, TEX, TEX_GLSL, layer } from './assets';
import { type Spot, plantGrass, plantTrees, treeLine } from './foliage';
import { type PropOpt, matQuality, propMat } from './mats';
import { type PieceUniforms, pieceMaterial } from './pieces';
import { SEA_LEVEL, layoutOf, quayOf, siteProps } from '../levels/site';
import { WATER_GLSL, seaMaterial, waterLit, waterUniforms } from './water';
import { buildSite, parkedCars } from './site';
import { SKIES } from './sky';

interface Look {
  /** 外围地面与场地地面的贴图层、着色 */
  out: LayerName; outTint: number; pad: LayerName; padTint: number;
  tree: number; tall: boolean; trees: number; grass: number; grassTint: number;
  hills: number; skyline: number; hoarding: number;
}
const LOOK: Record<Theme, Look> = {
  village: { out: 'grass', outTint: 0xa3a878, pad: 'dirt', padTint: 0xc9b191, tree: 0xc4cc96, tall: false, trees: 60, grass: 420, grassTint: 0xd6d8a8, hills: 62, skyline: 0, hoarding: 0 },
  lot: { out: 'asphalt', outTint: 0x9d9a92, pad: 'asphalt', padTint: 0x9a9a9a, tree: 0xb4bd8c, tall: false, trees: 34, grass: 260, grassTint: 0xcfc894, hills: 0, skyline: 46, hoarding: 0x2f6ea6 },
  city: { out: 'asphalt', outTint: 0x95938e, pad: 'dirt', padTint: 0xbda98e, tree: 0xb4c290, tall: false, trees: 34, grass: 60, grassTint: 0xc8caa0, hills: 0, skyline: 86, hoarding: 0x2f6ea6 },
  works: { out: 'gravel', outTint: 0xb4a78c, pad: 'dirt', padTint: 0xb8a58c, tree: 0xaeb58a, tall: true, trees: 40, grass: 320, grassTint: 0xcdc290, hills: 46, skyline: 20, hoarding: 0x8b9298 },
  port: { out: 'concrete', outTint: 0x9c9a94, pad: 'asphalt', padTint: 0xa0a0a0, tree: 0xaab58a, tall: false, trees: 10, grass: 60, grassTint: 0xc6c092, hills: 0, skyline: 26, hoarding: 0xb9713a },
  plant: { out: 'grass', outTint: 0x9b9870, pad: 'gravel', padTint: 0xb0a896, tree: 0xa8b080, tall: true, trees: 54, grass: 420, grassTint: 0xcfc68e, hills: 80, skyline: 0, hoarding: 0x8b9298 },
  ruin: { out: 'dirt', outTint: 0xa39580, pad: 'gravel', padTint: 0x9d968a, tree: 0x8c7d5a, tall: false, trees: 26, grass: 260, grassTint: 0xb8a774, hills: 40, skyline: 16, hoarding: 0 },
  valley: { out: 'grass', outTint: 0x95a06c, pad: 'gravel', padTint: 0xb0a692, tree: 0xaebf86, tall: true, trees: 80, grass: 420, grassTint: 0xc4cc96, hills: 150, skyline: 0, hoarding: 0 },
};

/** 地面：场地与外围两种实拍材质按噪声边界混合，两次不同尺度取样去掉重复感 */
/** 城区路网：工地四周一圈街，再往外按固定街区铺开。画面（着色器）与楼、树的摆放共用同一套尺寸 */
interface Grid { w: number; e: number; back: number; front: number }
const BLOCK_X = 64, BLOCK_Z = 56;
/** 到最近一条街中线的距离 [纵街, 横街]；工地范围内没有街，返回很大的数 */
function streetDist(g: Grid, x: number, z: number): [number, number] {
  const near = (d: number, step: number): number => (d < -step / 2 ? 1e3 : Math.abs(d - step * Math.max(0, Math.round(d / step))));
  return [near(x > 0 ? x - g.e : g.w - x, BLOCK_X), z > (g.front + g.back) / 2 ? near(z - g.front, BLOCK_Z) : near(g.back - z, BLOCK_Z)];
}

const NOISE = /* glsl */ `float gh(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p,p+34.345); return fract(p.x*p.y); }
        float gn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x),f.y); }`;
/** 离水线多远（米，水里为正） */
const SHORE = /* glsl */ `uniform vec4 uPond;
        float shore(vec2 p){ float c = min(6.0, min(uPond.z, uPond.w) * 0.6); vec2 q = abs(p - uPond.xy) - uPond.zw + c;
          return c - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0) - 3.4 * gn(p * 0.16 + 7.0) - 0.8 * gn(p * 0.7); }`;

function groundMaterial(k: Look, hx: number, hz: number, cx: number, front: number, grid: Grid | null, wet: number, water?: LevelDef['water']): THREE.Material {
  const low = matQuality() === 'low';
  const m = low ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 1 });
  const A = layer(k.pad), B = layer(k.out);
  m.defines = { ...m.defines, QUAL: low ? 0 : 1, ...(grid ? { GRID: 1 } : {}), ...(water ? (water.sea ? { SEA: 1 } : { POND: 1 }) : {}) };
  m.onBeforeCompile = (s) => {
    if (!low) Object.assign(s.uniforms, waterUniforms());
    if (water) Object.assign(s.uniforms, { uSea: { value: new THREE.Vector3(water.cx - water.hx, water.cx + water.hx, water.hz) }, uPond: { value: new THREE.Vector4(water.cx, water.cz, water.hx, water.hz) } });
    Object.assign(s.uniforms, TEX, { uPad: { value: new THREE.Color(k.padTint) }, uOut: { value: new THREE.Color(k.outTint) }, uEx: { value: new THREE.Vector3(hx, hz, cx) }, uWet: { value: wet }, uGrid: { value: grid ? new THREE.Vector4(grid.w, grid.e, grid.back, grid.front) : new THREE.Vector4() } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG; varying mat3 vTb;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = vec2(position.x, -position.y); vTb = mat3(viewMatrix);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vG; varying mat3 vTb; uniform vec3 uPad, uOut, uEx; uniform vec4 uGrid; uniform float uWet; ${TEX_GLSL}
        float street(float d, float step){ return d < -step * 0.5 ? 1e3 : abs(d - step * max(0.0, floor(d / step + 0.5))); }
        vec3 gN = vec3(0.0, 0.0, 1.0); float gR = 0.95;
        ${NOISE}
        #if defined(POND) && QUAL > 0
        ${SHORE}
        #endif
        #ifdef SEA
        uniform vec3 uSea;
        #endif
        #if QUAL > 0
        ${WATER_GLSL}
        #endif
        vec4 gW = vec4(0.0); vec3 gWN = vec3(0.0, 1.0, 0.0); float gK = 0.0;
        void lay(int l, vec3 tint, out vec3 c, out vec3 n){
          #if QUAL == 0
          c = texture(uAlb, vec3(vG / uSize[l], float(l))).rgb; n = vec3(0.0, 0.0, 0.95);
          #else
          c = texA(l, vG); n = texN(l, vG); float k = smoothstep(0.35, 0.65, gn(vG * 0.21 + 3.0)) * 0.75;
          if (k > 0.01) { vec2 r = vec2(vG.x * 0.83 + vG.y * 0.56, vG.y * 0.83 - vG.x * 0.56) * 0.41; vec2 dx = gDx, dy = gDy; gDx *= 0.41; gDy *= 0.41; c = mix(c, texA(l, r), k); n = mix(n, texN(l, r), k); gDx = dx; gDy = dy; }
          #endif
          c *= mix(vec3(1.0), tint / max(uMean[l], vec3(0.03)), 0.45); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifdef SEA
        if (vG.x > uSea.x && vG.x < uSea.y && abs(vG.y) < uSea.z) discard;
        #endif
        { gDx = dFdx(vG); gDy = dFdy(vG);
          float d = max(abs(vG.x - uEx.z) - uEx.x, abs(vG.y) - uEx.y) + (gn(vG*0.35)-0.5)*6.0 + (gn(vG*1.7)-0.5)*1.6;
          float k = smoothstep(-0.7, 0.7, d); vec3 c, n, c2, n2;
          #if QUAL == 0
          k = step(0.5, k + (gh(vG) - 0.5) * 0.6);
          #endif
          #if QUAL == 0
          vec3 cb; lay(${A}, uPad, c, n); lay(${B}, uOut, cb, n); c = mix(c, cb, k);
          #else
          if (k < 0.995) lay(${A}, uPad, c, n); else lay(${B}, uOut, c, n);
          #endif
          if (QUAL > 0 && k > 0.005 && k < 0.995) { lay(${B}, uOut, c2, n2); c = mix(c, c2, k); n = mix(n, n2, k); }
          #if QUAL > 0
          float worn = smoothstep(0.55, 0.75, gn(vG * 0.13 + 9.0)) * k * ${k.skyline > 30 ? '0.22' : '0.6'}; if (worn > 0.01) { lay(L_DIRT, vec3(0.32, 0.25, 0.17), c2, n2); c = mix(c, c2, worn); n = mix(n, n2, worn); }
          #endif
          c *= 0.72 + 0.5 * gn(vG * 0.045 + 1.0) + 0.12 * (gn(vG * 0.6) - 0.5);
          #ifdef GRID
          if (k > 0.99) {
            float sx = street(vG.x > 0.0 ? vG.x - uGrid.y : uGrid.x - vG.x, ${BLOCK_X}.0), sz = vG.y > (uGrid.z + uGrid.w) * 0.5 ? street(vG.y - uGrid.w, ${BLOCK_Z}.0) : street(uGrid.z - vG.y, ${BLOCK_Z}.0);
            float sd = min(sx, sz), fw = (sx < sz ? abs(gDx.x) + abs(gDy.x) : abs(gDx.y) + abs(gDy.y)) + 0.03; // 分支里不能用 fwidth，用外面算好的导数
            vec2 cell = floor((vG - uGrid.yw) / vec2(${BLOCK_X}.0, ${BLOCK_Z}.0) + 0.5); float kind = gh(cell + 0.5);
            // 街区里面：有的是绿地，有的是铺装院子
            if (sd > 5.4 && kind < 0.62) { bool park = kind < 0.4; if (park) lay(L_GRASS, vec3(0.30, 0.33, 0.18), c2, n2); else lay(L_PAVING, vec3(0.44, 0.42, 0.39), c2, n2); float in1 = smoothstep(5.6, 6.4, sd + (gn(vG * 0.5) - 0.5) * (park ? 1.6 : 0.2)) * (park ? smoothstep(0.3, 0.45, gn(vG * 0.09 + cell)) : 1.0); c = mix(c, c2 * (0.8 + 0.4 * gn(vG * 0.12)), in1); n = mix(n, n2, in1); }
            if (sd < 5.8) {
              lay(L_PAVING, vec3(0.50, 0.48, 0.44), c2, n2); c2 *= 0.85 + 0.3 * gn(vG * 0.4);
              float walk = smoothstep(5.5 + fw, 5.5 - fw, sd); c = mix(c, c2, walk); n = mix(n, n2, walk);
              vec3 a = vec3(0.105, 0.108, 0.114) * (0.75 + 0.5 * gn(vG * 0.3)); float lane = smoothstep(3.6 + fw, 3.6 - fw, sd);
              float along = sx < sz ? vG.y : vG.x, other = max(sx, sz), dash = smoothstep(0.1 + fw, 0.1 - fw * 0.2, sd) * step(fract(along / 6.0), 0.5) * step(4.4, other) / (1.0 + fw * 5.0);
              // 路口斑马线
              float zebra = step(4.4, other) * step(other, 6.8) * step(fract(sd / 1.1), 0.5) * step(sd, 3.3) / (1.0 + fw * 3.0);
              a = mix(a, vec3(0.42, 0.41, 0.38), max(dash, zebra) * (0.45 + 0.4 * gn(vG * 3.0)));
              c = mix(c, vec3(0.34, 0.33, 0.31), smoothstep(3.95 + fw, 3.95 - fw, sd)); c = mix(c, a, lane); n = mix(n, vec3(0.0, 0.0, 0.85), lane);
            }
          }
          #endif
          // 车辙
          float t = abs(abs(vG.x - uEx.z - 5.0 - 2.5 * sin(vG.y * 0.11)) - 0.9); float tr = smoothstep(0.32, 0.1, t) * smoothstep(-9.0, 6.0, vG.y) * smoothstep(${front.toFixed(1)}, ${(front - 3).toFixed(1)}, vG.y) * (1.0 - k) * (0.5 + 0.5 * gn(vG * vec2(1.0, 3.0))); c *= 1.0 - 0.35 * tr;
          #if QUAL > 0
          // 工地地面不是一个颜色：碾实发白的、翻起来的湿土、低处的积水
          float site = 1.0 - k, a0 = gn(vG * 0.075 + 21.0) * 0.65 + gn(vG * 0.31 + 4.0) * 0.35, dry = smoothstep(0.50, 0.68, gn(vG * 0.052 + 40.0) * 0.7 + gn(vG * 0.23) * 0.3);
          c = mix(c, vec3(dot(c, vec3(0.34))) * vec3(1.42, 1.34, 1.22), dry * site * 0.6);
          float damp = smoothstep(0.56, 0.72, a0 + uWet * 0.05) * site * (0.35 + 0.65 * uWet); c *= 1.0 - 0.34 * damp; n.z = mix(n.z, 0.66, damp);
          // 积水：低处慢慢变湿、变深，边上一圈湿土，没有硬边
          float lvl = a0 + uWet * 0.055 + 0.05 * (gn(vG * 1.9) - 0.5) + 0.02 * gn(vG * 6.0), dep = max(0.0, lvl - 0.765) * 2.2 * site * step(0.2, uWet), damp2 = smoothstep(0.70, 0.765, lvl) * site * step(0.2, uWet), murk = 9.0;
          float chop = 0.16; vec3 bodyC = vec3(0.050, 0.043, 0.032);
          #ifdef POND
          { float sh = shore(vG); if (sh > -2.2) { damp2 = max(damp2, smoothstep(-2.0, -0.05, sh)); float dp = max(0.0, sh) * 0.24; if (dp > dep) { dep = min(dp, 2.2); murk = 1.5; bodyC = vec3(0.022, 0.034, 0.023); chop = 0.62 * smoothstep(0.0, 3.5, sh) + 0.1; }
            if (sh > -1.4) { lay(L_DIRT, vec3(0.20, 0.165, 0.115), c2, n2); float mk = smoothstep(-1.4, 0.1, sh); c = mix(c, c2, mk); n = mix(n, n2, mk); } } }
          #endif
          c *= 1.0 - 0.45 * damp2; n.z = mix(n.z, 0.42, damp2);
          if (dep > 0.0) {
            vec3 W = vec3(vG.x, 0.0, vG.y), eye = cameraPosition - W; float far = length(eye); eye /= far;
            gK = smoothstep(0.0, 0.035, dep); gW = waves(vG, chop, far * 0.0011 / sqrt(max(eye.y, 0.02))); gWN = normalize(vec3(-gW.x, 1.0, -gW.y));
            // 水越深、看得越斜，水底越看不清
            vec3 T = exp(-dep * murk * vec3(1.35, 1.0, 1.15) * (1.0 + 0.8 / max(0.35, eye.y))); c = mix(bodyC * (1.0 + 0.6 * clamp(dot(gW.xy, eye.xz) * 6.0, -0.5, 1.0)), c * 0.8, mix(vec3(1.0), T, gK));
            c = mix(c, vec3(0.55, 0.54, 0.47), gW.w * 0.6 * gK); }
          #endif
          diffuseColor.rgb = c; gN = n; gR = n.z; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gR, 0.05, 1.0);')
      .replace('#include <normal_fragment_maps>', low ? '' : 'normal = normalize(vTb * vec3(gN.x, 1.0, gN.y));\n#include <normal_fragment_maps>');
    // 水面的反射权重写进 alpha：合成时补上建筑的倒影
    if (!low) s.fragmentShader = waterLit(s.fragmentShader, 'gWx', 'gWN', 'gK').replaceAll('gWx', 'gW').replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0 - 0.98 * gK * (1.0 - gW.w);');
  };
  m.customProgramCacheKey = () => `ground-${low}-${A}-${B}-${front}-${!!grid}-${water ? (water.sea ? 's' : 'p') : ''}`;
  return m;
}

/** 沥青路：标线磨损画在着色器里 */
function roadMaterial(): THREE.Material {
  const low = matQuality() === 'low', L = layer('asphalt');
  const m = low ? new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -1 }) : new THREE.MeshStandardMaterial({ roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, TEX);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG; varying mat3 vTb;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = vec2(position.x, -position.y); vTb = mat3(viewMatrix);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vG; varying mat3 vTb; ${TEX_GLSL} vec3 gN; float gR;
        float gh(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p,p+34.345); return fract(p.x*p.y); }
        float gn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x),f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { gDx = dFdx(vG); gDy = dFdy(vG); vec3 c = texA(${L}, vG) * vec3(0.33, 0.34, 0.36); vec3 n = texN(${L}, vG);
          c *= 0.75 + 0.5 * gn(vG * vec2(0.05, 0.5)) ; c *= 1.0 - 0.22 * smoothstep(0.5, 0.0, abs(abs(abs(vG.y) - 1.9) - 0.8)) ;
          float cr = abs(gn(vG * 0.7) - 0.5); c *= 1.0 - 0.5 * smoothstep(0.02, 0.0, cr) * step(0.55, gn(vG * 0.11));
          float wear = smoothstep(0.25, 0.6, gn(vG * 3.1) * 0.6 + gn(vG * 11.0) * 0.4);
          float white = smoothstep(0.09, 0.07, abs(abs(vG.y) - 3.65)); float dash = smoothstep(0.09, 0.07, abs(vG.y)) * step(fract(vG.x / 6.0), 0.5);
          c = mix(c, vec3(0.62, 0.62, 0.58), white * wear * 0.85); c = mix(c, vec3(0.62, 0.42, 0.07), dash * wear * 0.9);
          diffuseColor.rgb = c; gN = n; gR = mix(0.9, 0.6, max(white, dash) * wear); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gR;')
      .replace('#include <normal_fragment_maps>', low ? '' : 'normal = normalize(vTb * vec3(gN.x, 1.4, gN.y));');
  };
  m.customProgramCacheKey = () => `road-${low}`;
  return m;
}

export function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, emissive = 0, o: PropOpt = {}): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), propMat(color, { emissive, glow: emissive ? 5 : 1, ...o }));
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** 斜纹警戒带贴图（画布生成） */
export function stripeTexture(a: string, b: string, w = 64): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = w;
  const g = c.getContext('2d')!;
  g.fillStyle = a; g.fillRect(0, 0, w, w);
  g.fillStyle = b;
  for (let i = -1; i < 2; i++) { g.beginPath(); g.moveTo(i * w, w); g.lineTo(i * w + w / 2, w); g.lineTo(i * w + w * 1.5, 0); g.lineTo(i * w + w, 0); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const Y = new THREE.Vector3(0, 1, 0);
/** 许多相同小件合成一次绘制 */
function scatter(geo: THREE.BufferGeometry, mat: THREE.Material, at: { x: number; y?: number; z: number; ry?: number; rx?: number; rz?: number; s?: number | [number, number, number] }[]): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, at.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), e = new THREE.Euler();
  at.forEach((o, i) => {
    const s = o.s ?? 1;
    im.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y ?? 0, o.z), q.setFromEuler(e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ')), typeof s === 'number' ? v.setScalar(s) : v.set(...s)));
  });
  im.count = at.length;
  im.castShadow = im.receiveShadow = true;
  return im;
}
const merged = (g: THREE.BufferGeometry[]): THREE.BufferGeometry => { const r = mergeGeometries(g.map((x) => (x.index ? x.toNonIndexed() : x)))!; return r; };
const slab = (w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** 海：水面比码头低 1.7 米；岸壁、护舷、系船柱、钢爬梯，水线附近一道深绿的藻痕 */
function seaside(w: NonNullable<LevelDef['water']>): THREE.Object3D {
  const low = matQuality() === 'low', g = new THREE.Group(), x = w.cx - w.hx, L = w.hz * 2, Y0 = SEA_LEVEL;
  const p = new THREE.Mesh(new THREE.PlaneGeometry(w.hx * 2 + 1, L).rotateX(-Math.PI / 2), seaMaterial(x, low));
  p.position.set(w.cx, Y0, w.cz); p.receiveShadow = true; p.name = 'sea';
  const C = propMat(0xaaa599, { tex: 'concrete', rough: 0.95 }), wall = new THREE.Mesh(merged([slab(1.1, 0.34, L, x - 0.4, 0.17, 0), slab(1, 5, L, x - 0.5, -2.5, 0), slab(1, 5, L, w.cx + w.hx + 0.5, -2.5, 0), slab(w.hx * 2, 5, 1, w.cx, -2.5, -w.hz - 0.5), slab(w.hx * 2, 5, 1, w.cx, -2.5, w.hz + 0.5)]), C);
  wall.castShadow = wall.receiveShadow = true;
  // 潮差带：常年泡着的一截发黑，往上是一层藻
  const wet = new THREE.Mesh(slab(0.03, 1.5, L, x + 0.015, Y0 - 0.38, 0), propMat(0x20261d, { tex: 'concrete', rough: 0.35, scale: 0.7 })), algae = new THREE.Mesh(slab(0.02, 0.34, L, x + 0.01, Y0 + 0.5, 0), propMat(0x4b5238, { tex: 'concrete', rough: 0.8, scale: 0.9 }));
  wet.receiveShadow = algae.receiveShadow = true;
  const at = Array.from({ length: 15 }, (_, i) => ({ x: x - 0.45, y: 0.34, z: -77 + i * 11 })), rungs: THREE.BufferGeometry[] = [slab(0.05, 2.7, 0.05, 0, -0.95, -0.24), slab(0.05, 2.7, 0.05, 0, -0.95, 0.24)];
  for (let k = 0; k < 9; k++) rungs.push(slab(0.04, 0.04, 0.48, 0, 0.2 - k * 0.3, 0));
  const tyre = new THREE.TorusGeometry(0.52, 0.2, 10, 22).rotateY(Math.PI / 2);
  g.add(p, wall, wet, algae,
    scatter(merged([new THREE.CylinderGeometry(0.2, 0.26, 0.5, 14).translate(0, 0.25, 0), new THREE.CylinderGeometry(0.36, 0.3, 0.2, 14).translate(0, 0.55, 0)]), propMat(0x23272a, { rough: 0.6, metal: 0.4, rust: 0.4 }), at),
    scatter(merged([new THREE.CylinderGeometry(0.32, 0.32, 2.6, 14).rotateX(Math.PI / 2), slab(0.06, 1, 0.06, -0.1, 0.7, -0.9), slab(0.06, 1, 0.06, -0.1, 0.7, 0.9)]), propMat(0x17181a, { rough: 0.95 }), at.map((o) => ({ x: x + 0.34, y: -0.95, z: o.z + 5 }))),
    scatter(tyre, propMat(0x1c1d1e, { rough: 0.95 }), at.map((o, i) => ({ x: x + 0.22, y: -0.8 - (i % 3) * 0.12, z: o.z + 2.2 }))),
    scatter(merged(rungs), propMat(0x7d6a3a, { rough: 0.7, metal: 0.5, rust: 0.5 }), at.filter((_, i) => i % 4 === 1).map((o) => ({ x: x + 0.12, z: o.z - 2.4 }))));
  return g;
}

/** 着色器里那套值噪声的 JS 版，岸边的石头、芦苇按它找水线 */
const fr = (x: number): number => x - Math.floor(x);
const gh = (x: number, y: number): number => { let a = fr(x * 123.34), b = fr(y * 345.45); const d = a * (a + 34.345) + b * (b + 34.345); a += d; b += d; return fr(a * b); };
const gn = (x: number, y: number): number => { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); const m = (a: number, b: number, t: number): number => a + (b - a) * t; return m(m(gh(i, j), gh(i + 1, j), f), m(gh(i, j + 1), gh(i + 1, j + 1), f), g); };
/** 离水线多远（米，水里为正），与地面着色器里的 shore() 一致 */
const shoreAt = (w: NonNullable<LevelDef['water']>, x: number, z: number): number => {
  const c = Math.min(6, w.hx * 0.6, w.hz * 0.6), qx = Math.abs(x - w.cx) - w.hx + c, qz = Math.abs(z - w.cz) - w.hz + c;
  return c - Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) - Math.min(Math.max(qx, qz), 0) - 3.4 * gn(x * 0.16 + 7, z * 0.16 + 7) - 0.8 * gn(x * 0.7, z * 0.7);
};
/** 水塘、河沟：水画在地面着色器里（岸线、湿泥、深浅连成一体），这里只放岸边的石头和芦苇 */
function pondside(w: NonNullable<LevelDef['water']>, r: Rng): THREE.Object3D {
  const low = matQuality() === 'low', g = new THREE.Group(), rocks: { x: number; y: number; z: number; ry: number; rx: number; rz: number; s: [number, number, number] }[] = [], reeds: Spot[] = [];
  for (let i = 0; i < (low ? 900 : 3000); i++) {
    const x = w.cx + r.range(-w.hx, w.hx), z = w.cz + r.range(-w.hz, w.hz), d = shoreAt(w, x, z);
    if (d > -0.7 && d < 0.9 && rocks.length < (low ? 60 : 260)) { const s = 0.07 + 0.42 * r.next() ** 3; rocks.push({ x, y: s * 0.12, z, ry: r.range(0, 6.283), rx: r.range(-0.4, 0.4), rz: r.range(-0.4, 0.4), s: [s * r.range(1, 1.6), s * r.range(0.5, 0.8), s] }); }
    if (d > -0.4 && d < 1.4 && gn(x * 0.21 + 30, z * 0.21) > 0.56 && reeds.length < (low ? 60 : 420)) reeds.push({ x, z, s: r.range(0.8, 1.7) });
  }
  g.add(scatter(new THREE.DodecahedronGeometry(1, 1), propMat(0x7d7a70, { tex: 'rubble', rough: 0.85, keep: 0.5 }), rocks), plantGrass(reeds, 0x9aa05a, r));
  if (low) { // 低画质的地面着色器不画水，铺一张简单水面
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w.hx * 2, w.hz * 2).rotateX(-Math.PI / 2), pondLow(w)); p.position.set(w.cx, 0.035, w.cz); g.add(p);
  }
  return g;
}
function pondLow(w: NonNullable<LevelDef['water']>): THREE.Material {
  const m = new THREE.MeshLambertMaterial({ color: 0x2c3a35, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uPond = { value: new THREE.Vector4(w.cx, w.cz, w.hx, w.hz) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = (modelMatrix * vec4(position, 1.0)).xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vG; ${NOISE} ${SHORE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat sh = shore(vG); if (sh < 0.0) discard; diffuseColor.a = smoothstep(0.0, 1.6, sh) * 0.94;');
  };
  return m;
}

/** 瓦砾堆上的断板、混凝土块和外露钢筋 */
function rubbleOn(o: Mound, r: Rng, low: boolean): THREE.Object3D {
  const g = new THREE.Group(), n = Math.round(o.rx * o.rz * (low ? 0.35 : 0.8));
  const lay = (count: number, s0: number, s1: number, flat: number): { x: number; y: number; z: number; ry: number; rx: number; rz: number; s: [number, number, number] }[] => Array.from({ length: count }, () => {
    const a = r.range(0, 6.283), d = Math.sqrt(r.next()) * 1.12, s = s0 + (s1 - s0) * r.next() ** 2.4;
    return { x: o.x + Math.cos(a) * d * o.rx, z: o.z + Math.sin(a) * d * o.rz, y: moundProfile(Math.min(1, d)) * o.h + s * 0.08, ry: r.range(0, 6.283), rx: r.range(-0.6, 0.6), rz: r.range(-0.6, 0.6), s: [s, s * r.range(flat, flat + 0.25), s * r.range(0.5, 1)] };
  });
  g.add(scatter(new THREE.BoxGeometry(1, 1, 1), propMat(0xa19c91, { tex: 'concrete', rough: 0.95, scale: 0.6 }), lay(n, 0.35, 3.4, 0.16)));
  g.add(scatter(new THREE.DodecahedronGeometry(0.6, 0), propMat(0x6d685f, { tex: 'rubble', rough: 1, keep: 0.5 }), lay(n, 0.25, 1.3, 0.55)));
  g.add(scatter(new THREE.CylinderGeometry(0.025, 0.025, 1, 5), propMat(0x7a4a34, { rough: 0.7, metal: 0.4 }), lay(n, 0.9, 2.6, 0.9).map((q) => ({ ...q, y: q.y + 0.3, s: [1, q.s[0], 1] as [number, number, number], rx: q.rx * 1.8, rz: q.rz * 1.8 }))));
  return g;
}

/** 远处的地标剪影：让场景有来处 */
const FAR: Partial<Record<string, (r: Rng, R: number) => THREE.Object3D>> = {
  turbine: (r) => {
    const g = new THREE.Group(), T = Array.from({ length: 9 }, (_, i) => { const a = -2.6 + i * 0.42 + r.range(-0.1, 0.1), d = r.range(170, 330); return { x: Math.cos(a) * d, z: Math.sin(a) * d - 30, a: r.range(0, 2) }; });
    const mat = propMat(0xe4e7e6, { rough: 0.5 }), blade = new THREE.CylinderGeometry(0.12, 0.75, 21, 6).translate(0, 10.8, 0).scale(0.4, 1, 1);
    g.add(scatter(merged([new THREE.CylinderGeometry(1, 1.9, 52, 12).translate(0, 26, 0), slab(5.6, 2.2, 2.2, 0.4, 53, 0)]), mat, T));
    const im = new THREE.InstancedMesh(blade, mat, T.length * 3), m = new THREE.Matrix4(), q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0), one = new THREE.Vector3(1, 1, 1);
    T.forEach((t, i) => { for (let k = 0; k < 3; k++) im.setMatrixAt(i * 3 + k, m.compose(new THREE.Vector3(t.x + 3.6, 53, t.z), q.setFromAxisAngle(X, t.a + (k * Math.PI * 2) / 3), one)); });
    g.add(im); return g;
  },
  plant: (r) => {
    const g = new THREE.Group(), pts = Array.from({ length: 13 }, (_, i) => { const y = i * 5; return new THREE.Vector2(15 * Math.sqrt(1 + ((y - 44) / 34) ** 2 * 1.3), y); });
    g.add(scatter(new THREE.LatheGeometry(pts, 40), propMat(0xb6b2a8, { tex: 'concrete', rough: 0.95, scale: 0.2, side: THREE.DoubleSide }), [{ x: -150, z: -170 }, { x: -108, z: -205 }]),
      scatter(new THREE.CylinderGeometry(2, 3.4, 78, 20).translate(0, 39, 0), propMat(0xa9a297, { tex: 'concrete', rough: 0.95, scale: 0.3 }), [{ x: -60, z: -190 }, { x: 170 + r.range(0, 20), z: -150, s: 0.8 }]),
      scatter(slab(46, 22, 20, 0, 11, 0), propMat(0x8a9296, { tex: 'sheet', rough: 0.6 }), [{ x: -95, z: -160 }, { x: 120, z: -170, s: 0.8 }]));
    return g;
  },
  port: () => {
    const g = new THREE.Group(), red = propMat(0xa9452b, { rough: 0.55, metal: 0.3, rust: 0.2 }), at = [{ x: 1, z: -118, s: 1.75 }, { x: 1, z: -186, s: 1.75 }, { x: 1, z: 128, s: 1.75 }];
    g.add(scatter(merged([...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => slab(1.2, 26, 1.2, sx * 8, 13, sz * 7))), slab(56, 2, 1.6, 8, 27, -2), slab(56, 2, 1.6, 8, 27, 2), slab(1.2, 14, 1.2, 8, 34, 0), slab(17, 1.4, 1.4, 0, 14, 7), slab(17, 1.4, 1.4, 0, 14, -7)]), red, at));
    // 堆场与泊着的船
    const c: { x: number; y: number; z: number }[] = []; for (let i = 0; i < 9; i++) for (let k = 0; k < 6; k++) for (let y = 0; y <= (i * 7 + k * 5) % 4; y++) c.push({ x: -58 - i * 7, y: 1.3 + y * 2.6, z: -60 + k * 6 });
    for (const [n, tint] of [[0, 0x2f6d9c], [1, 0x9c4630], [2, 0x4c7a56]] as const) g.add(scatter(slab(6.1, 2.55, 2.44), propMat(tint, { tex: 'sheet', rough: 0.55, metal: 0.2, rust: 0.2 }), c.filter((_, i) => i % 3 === n)));
    // 对面锚着的货轮：船壳、红色水线带、箱堆、白色上层建筑
    const hull = (h: number, y: number, k: number): THREE.BufferGeometry => { const q = new THREE.Shape(); q.moveTo(-12 * k, 74); q.lineTo(12 * k, 74); q.lineTo(12 * k, -40); q.quadraticCurveTo(11 * k, -66, 0, -80 * (0.94 + 0.06 * k)); q.quadraticCurveTo(-11 * k, -66, -12 * k, -40); q.closePath(); const e = new THREE.ExtrudeGeometry(q, { depth: h, bevelEnabled: false, curveSegments: 10 }).rotateX(Math.PI / 2).translate(0, y + h, 0); e.deleteAttribute('uv'); return e.index ? e.toNonIndexed() : e; };
    const plain = (q: THREE.BufferGeometry): THREE.BufferGeometry => { const e = q.index ? q.toNonIndexed() : q; e.deleteAttribute('uv'); return e; }, put = [{ x: 122, y: SEA_LEVEL, z: -60, ry: 0.12 }], W = propMat(0xe2e2da, { rough: 0.6, rust: 0.08 }), dark = propMat(0x14191d, { rough: 0.25 });
    const bay: Record<number, THREE.BufferGeometry[]> = { 0: [], 1: [], 2: [], 3: [] };
    for (let a = 0; a < 13; a++) for (let b = 0; b < 8; b++) { const top = 2 + ((a * 5 + b * 3 + (a * b) % 4) % 4); for (let y = 0; y < top; y++) if (a < 11 || (b > 1 && b < 6)) bay[(a * 3 + b * 7 + y * 5) % 4].push(slab(2.4, 2.5, 6, -8.8 + b * 2.52, 12.2 + y * 2.6, 34 - a * 7.2)); }
    g.add(scatter(hull(2.6, -0.6, 0.985), propMat(0x7b2f26, { rough: 0.7, rust: 0.3 }), put), scatter(hull(8.4, 2, 1), propMat(0x24394a, { rough: 0.55, rust: 0.22 }), put),
      scatter(merged([...[0, 1, 2, 3, 4, 5].map((k) => plain(slab(20 - k * 0.8, 2.7, 13 - k * 0.7, 0, 11.8 + k * 2.8, 56))), plain(slab(25, 1.2, 5, 0, 28.6, 52)), plain(slab(5, 7, 5, 0, 29, 63)), plain(new THREE.CylinderGeometry(0.25, 0.35, 14, 8).translate(0, 35, 54)), plain(new THREE.CylinderGeometry(0.3, 0.4, 13, 8).translate(0, 16, -68))]), W, put),
      scatter(merged([0, 1, 2, 3, 4, 5].flatMap((k) => [-1, 1].map((q) => slab(20.1 - k * 0.8, 0.9, 0.1, 0, 12.4 + k * 2.8, 56 + q * (6.52 - k * 0.35)))).concat([0, 1, 2, 3, 4, 5].flatMap((k) => [-1, 1].map((q) => slab(0.1, 0.9, 11.5 - k * 0.7, q * (10.03 - k * 0.4), 12.4 + k * 2.8, 56))))), dark, put));
    for (const [n, tint] of [[0, 0x8f3b2b], [1, 0x2f5f86], [2, 0x5e6f62], [3, 0xb08a3e]] as const) g.add(scatter(merged(bay[n]), propMat(tint, { tex: 'sheet', rough: 0.6, rust: 0.2 }), put));
    return g;
  },
  viaduct: () => { // 已经切断的两头：留用的引桥一直接到远处
    const g = new THREE.Group(), C = propMat(0xb4b0a6, { tex: 'concrete', rough: 0.95 }), piers: { x: number; z: number }[] = [], spans: { x: number; z: number }[] = [];
    for (const s of [-1, 1]) for (let k = 0; k < 14; k++) { spans.push({ x: s * (30.75 + k * 9.5), z: 0 }); piers.push({ x: s * (28.15 + k * 9.5), z: 0 }); }
    g.add(scatter(merged([slab(1.3, 6.4, 2.3, 0, 3.2, 0), slab(1.6, 1.1, 8.2, 0, 6.95, 0)]), C, piers), scatter(merged([slab(9.46, 1, 2.6, 0, 8, -2.3), slab(9.46, 1, 2.6, 0, 8, 2.3), slab(9.46, 0.96, 0.18, 0, 9.0, -4.4), slab(9.46, 0.96, 0.18, 0, 9.0, 4.4)]), C, spans), scatter(slab(9.48, 0.24, 9, 0, 8.62, 0), propMat(0x5a5b5d, { tex: 'asphalt', rough: 0.95 }), spans));
    g.scale.setScalar(1.7);
    return g;
  },
  reactor: (r, R) => { // 停工的冷却塔、高压线塔、游乐场的摩天轮
    const g = new THREE.Group(), C = propMat(0xaaa59a, { tex: 'concrete', rough: 0.95, scale: 0.2, side: THREE.DoubleSide }), S = propMat(0x8b8f90, { rough: 0.6, metal: 0.4 });
    const pts = Array.from({ length: 11 }, (_, i) => { const y = i * 6.5; return new THREE.Vector2(20 * Math.sqrt(1 + ((y - 62) / 44) ** 2 * 1.3), y); });
    g.add(scatter(new THREE.LatheGeometry(pts, 44), C, [{ x: -168, z: -150 }]), scatter(new THREE.LatheGeometry(pts.slice(0, 5), 44), C, [{ x: -232, z: -96 }]));
    const mast = merged([...[-1, 1].flatMap((a) => [-1, 1].map((b) => new THREE.CylinderGeometry(0.12, 0.2, 30, 5).rotateZ(a * 0.075).rotateX(-b * 0.075).translate(a * 1.15, 15, b * 1.15))), slab(13, 0.35, 0.5, 0, 22, 0), slab(17, 0.35, 0.5, 0, 26, 0), slab(10, 0.35, 0.5, 0, 29.6, 0), slab(3.6, 0.2, 3.6, 0, 7, 0), slab(2.4, 0.2, 2.4, 0, 15, 0)]);
    const at = Array.from({ length: 8 }, (_, i) => ({ x: 95 + i * 30, z: -52 - i * 22, ry: 0.63 }));
    g.add(scatter(mast, S, at));
    const line: number[] = [];
    for (let i = 0; i + 1 < at.length; i++) for (const [o, y] of [[-8, 26], [8, 26], [-6, 22], [6, 22]]) for (let k = 0; k < 8; k++) for (const t of [k / 8, (k + 1) / 8]) line.push(at[i].x + 30 * t + o * 0.8, y - 4 * 2.2 * t * (1 - t), at[i].z - 22 * t - o * 0.59);
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(line, 3)), new THREE.LineBasicMaterial({ color: 0x2f3133 })));
    const wheel = merged([new THREE.TorusGeometry(13, 0.18, 5, 40), new THREE.TorusGeometry(13, 0.18, 5, 40).translate(0, 0, 2.2), new THREE.CylinderGeometry(0.7, 0.7, 3.4, 10).rotateX(Math.PI / 2).translate(0, 0, 1.1), ...Array.from({ length: 10 }, (_, i) => new THREE.CylinderGeometry(0.08, 0.08, 26, 4).rotateZ((i * Math.PI) / 10).translate(0, 0, i % 2 ? 2.2 : 0)), ...[-1, 1].flatMap((a) => [-0.6, 2.8].map((z) => new THREE.CylinderGeometry(0.22, 0.3, 17, 6).rotateZ(a * 0.34).translate(-a * 2.9, -7.6, z)))]);
    g.add(scatter(wheel, S, [{ x: -118, y: 15.5, z: 6, ry: 0.9 }]));
    g.add(scatter(new THREE.CylinderGeometry(1.1, 0.8, 1.7, 8), propMat(0xc9952c, { rough: 0.6, rust: 0.5 }), Array.from({ length: 14 }, (_, i) => { const a = (i / 14) * Math.PI * 2, u = Math.cos(a) * 13, c = Math.cos(0.9), k = Math.sin(0.9); return { x: -118 + u * c + 1.1 * k, y: 15.5 + Math.sin(a) * 13 - 1, z: 6 - u * k + 1.1 * c }; })));
    g.add(FAR.ruin!(r, R));
    return g;
  },
  ruin: (r, R) => scatter(merged([slab(9, 5.5, 0.5, 0, 2.7, 0), slab(0.5, 8, 7, -4.3, 4, 3.4), slab(7, 0.4, 6, -0.5, 5.6, 3)]), propMat(0x6f6a60, { tex: 'concrete', rough: 1, scale: 0.6 }), Array.from({ length: 11 }, () => { const a = r.range(3.3, 6.1), d = r.range(R + 42, R + 130); return { x: Math.cos(a) * d, z: Math.sin(a) * d, ry: r.range(0, 6), s: r.range(0.8, 1.7) }; })),
};

export function buildScenery(level: LevelDef, u: PieceUniforms): { group: THREE.Group; reveal(cam: THREE.Vector3, at: THREE.Vector3): void } {
  const group = new THREE.Group();
  const q = matQuality(), low = q === 'low';
  const K = LOOK[level.theme];
  const rng = new Rng(level.id.length * 977 + level.id.charCodeAt(0) * 13 + level.id.charCodeAt(level.id.length - 1));
  u.uNight.value = SKIES[level.time].night;
  const zone = level.zone, wet = level.water, shore = quayOf(level) ?? 1e6;
  const { R, HX, back: zB, road: RZ } = layoutOf(level);

  const cityish = level.theme === 'city' || level.theme === 'lot';
  const grid: Grid | null = cityish ? { w: -HX - 10, e: Math.max(HX + 10, zone ? zone.cx + zone.hx + 9 : 0), back: zB - 11, front: RZ } : null;
  const onStreet = (x: number, z: number, pad: number): boolean => !!grid && Math.min(...streetDist(grid, x, z)) < 5.6 + pad;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(950, 64), groundMaterial(K, zone ? Math.max(R + 7, 21) : R + 1, R, zone ? zone.cx * 0.3 : 0, RZ - 3, grid, { overcast: 0.7, storm: 1, mist: 0.6, night: 0.4, dusk: 0.3, morning: 0, noon: 0 }[level.time] ?? 0, wet));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // 远山
  if (K.hills) {
    const N = 96, M = 7, pos: number[] = [], idx: number[] = [];
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, r = 210 + j * 95;
      const h = (Math.sin(a * 3 + 1.3) * 0.35 + Math.sin(a * 7 + 0.4) * 0.22 + Math.sin(a * 17 + j) * 0.12 + Math.sin(a * 31 + j * 2.1) * 0.05 + 0.55) * K.hills * Math.sin((j / (M - 1)) * Math.PI * 0.72) ** 1.4;
      pos.push(Math.cos(a) * r, j === 0 ? -1.5 : Math.max(-1.5, h), Math.sin(a) * r);
    }
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < N; i++) { const a = j * N + i, b = j * N + ((i + 1) % N); idx.push(a, a + N, b, b, a + N, b + N); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, propMat(K.tall ? 0x5d6a40 : 0x767a4c, { tex: 'grass', scale: 0.06, rough: 1, side: THREE.DoubleSide })));
  }

  // 道路与路缘
  const road = new THREE.Mesh(new THREE.PlaneGeometry(900, 8).translate(Math.min(0, shore - 451), 0, 0), roadMaterial());
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.025, RZ);
  road.receiveShadow = true;
  group.add(road);
  if (K.skyline) {
    const walk = propMat(0xa09a90, { tex: 'paving', rough: 0.95, keep: 0.4 });
    for (const z of [RZ - 4.9, RZ + 4.9]) { const w = new THREE.Mesh(slab(500, 0.14, 1.8, Math.min(0, shore - 251), 0.07, z), walk); w.receiveShadow = true; group.add(w); }
  }

  const blocked = (x: number, z: number, r: number): boolean => {
    if (Math.abs(z - RZ) < 6 + r) return true;
    if (zone && Math.abs(x - zone.cx) < zone.hx + 4 + r && Math.abs(z - zone.cz) < zone.hz + 3 + r) return true;
    if (Math.hypot(x - level.truck.pos.x, z - level.truck.pos.z) < 7 + r) return true;
    if (Math.hypot(x - level.spawn.pos.x, z - level.spawn.pos.z) < 5 + r) return true;
    if (wet && Math.abs(x - wet.cx) < wet.hx + 2 + r && Math.abs(z - wet.cz) < wet.hz + 2 + r) return true;
    return Math.abs(x) < R + 8 && z > -R - 4 && z < RZ - 5;
  };
  const spot = (r0: number, r1: number, pad: number): { x: number; z: number } | null => {
    for (let k = 0; k < 40; k++) { const a = rng.range(0, 6.283), r = r0 + (r1 - r0) * Math.sqrt(rng.next()); const x = Math.cos(a) * r, z = Math.sin(a) * r; if (!blocked(x, z, pad)) return { x, z }; }
    return null;
  };

  if (wet) group.add(wet.sea ? seaside(wet) : pondside(wet, new Rng(level.id.length * 131 + 9)));
  // 坝肩、桥头路堤：起伏的草坡
  for (const o of level.mounds ?? []) {
    const g = new THREE.SphereGeometry(1, 56, 22, 0, Math.PI * 2, 0, Math.PI / 2), a = g.getAttribute('position');
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i), y = a.getY(i), z = a.getZ(i), wx = o.x + x * o.rx, wz = o.z + z * o.rz, r2 = Math.hypot(x, z);
      const n = Math.sin(wx * 0.42 + 1) * Math.sin(wz * 0.37) * 0.09 + Math.sin(wx * 1.3) * Math.sin(wz * 1.1 + 2) * 0.03;
      a.setXYZ(i, wx, y <= 0.001 ? -0.3 : (moundProfile(r2, o.grain) + n * (1 - r2) * (o.rubble ? 1.6 : o.grain ? 0.5 : 1)) * o.h, wz);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, o.rubble ? propMat(0x8b857a, { tex: 'rubble', scale: 0.5, rough: 1, keep: 0.6 }) : o.grain ? propMat(0xb8935a, { tex: 'dirt', scale: 1.4, rough: 1, keep: 0.12 }) : propMat(0x7f8a55, { tex: 'grass', scale: 0.35, rough: 1, keep: 0.5 }));
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    if (o.rubble) group.add(rubbleOn(o, new Rng(Math.round(o.x * 7 + o.rz * 31)), low));
  }
  const far = FAR[level.id] ?? FAR[level.theme];
  if (far) group.add(far(new Rng(level.id.length * 53 + 7), R));
  const trees: Spot[] = [], tufts: Spot[] = [];
  for (let i = 0; i < K.trees * (low ? 0.45 : 1) * Math.min(2.4, Math.max(1, R / 20)); i++) { const p = spot(R + 6, Math.max(95, R + 52), 1.6); if (p && !onStreet(p.x, p.z, -0.8)) trees.push({ ...p, s: rng.range(0.95, 1.9) }); }
  for (let i = 0; i < K.grass * (q === 'high' ? 2.2 : low ? 0.25 : 1); i++) { const p = spot(R - 1, Math.max(48, R + 24), 0.2); if (p && !onStreet(p.x, p.z, 0.3)) tufts.push({ ...p, s: rng.range(0.35, 0.95) }); }
  group.add(plantTrees(trees, K.tree, K.tall, rng), plantGrass(tufts, K.grassTint, rng), treeLine(K.tree, K.tall, new Rng(level.id.length * 71 + 3), R, cityish, shore));

  // 碎石、砖头散在场地边
  const stones = Array.from({ length: low ? 40 : 160 }, () => { const a = rng.range(0, 6.283), r = rng.range(R - 5, R + 22), s = rng.range(0.05, 0.3); return { x: Math.cos(a) * r, z: Math.sin(a) * r, y: s * 0.2, ry: rng.range(0, 6), s: [s, s * 0.6, s * 0.8] as [number, number, number] }; }).filter((o) => o.x < shore - 1).filter((o) => Math.abs(o.z - RZ) > 5);
  group.add(scatter(new THREE.DodecahedronGeometry(1, 0), propMat(0x9b9184, { tex: 'rubble', rough: 1, keep: 0.5 }), stones));

  // 远景楼群：复用构件着色器画窗户，一次绘制
  const nB = K.skyline || (level.theme === 'village' ? 16 : 6);
  const bg = new THREE.BoxGeometry(1, 1, 1);
  bg.deleteAttribute('uv');
  const data = new Float32Array(nB * 2 * 4), rest = new Float32Array(nB * 2 * 4);
  bg.setAttribute('iData', new THREE.InstancedBufferAttribute(data, 4));
  bg.setAttribute('iRest', new THREE.InstancedBufferAttribute(rest, 4));
  const uBg: PieceUniforms = { uStress: { value: 0 }, uNight: u.uNight };
  const blocks = new THREE.InstancedMesh(bg, pieceMaterial(uBg, q), nB * 2);
  const pal = cityish ? [0xb4b4b0, 0xc9bca4, 0x9fa6aa, 0xbca68c, 0x9c948c, 0xd2ccc0] : level.theme === 'village' ? [0xb98d6a, 0xb5774f, 0xcfc3a8, 0xa9a698] : [0x9aa1a0, 0xa98a70, 0x8c989c];
  const lots: { x: number; z: number; r: number; h: number; m: THREE.Matrix4; m2: THREE.Matrix4; hid: boolean }[] = [];
  const m = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < nB; i++) {
    const w = rng.range(9, 17), d = rng.range(9, 15);
    const far = i > nB * 0.45;
    const lo = far ? Math.max(110, R + 70) : R + 28, hi = far ? 330 : Math.max(115, R + 82);
    let p = spot(lo, hi, 8);
    for (let k = 0; k < 60 && p && (onStreet(p.x, p.z, Math.max(w, d) / 2 + 1.5) || (p.z > RZ && p.z < RZ + 19 && Math.abs(p.x) < R + 14) || lots.some((o) => Math.hypot(o.x - p!.x, o.z - p!.z) < o.r + 7)); k++) p = spot(lo, hi, 8);
    p ??= { x: 200 + i * 20, z: -200 };
    const h = cityish ? 3.1 * Math.round(rng.range(4, 9) + (far ? rng.range(2, 26) : 0)) : level.theme === 'village' ? 3.1 * Math.round(rng.range(1, 2.4)) : 3.1 * Math.round(rng.range(2, 6));
    const rq = new THREE.Quaternion().setFromAxisAngle(Y, Math.round(rng.range(0, 3)) * (Math.PI / 2));
    m.compose(new THREE.Vector3(p.x, h / 2, p.z), rq, new THREE.Vector3(w, h, d));
    blocks.setMatrixAt(i * 2, m);
    // 屋顶机房
    const m2 = new THREE.Matrix4().compose(new THREE.Vector3(p.x + rng.range(-2, 2), h + 1.3, p.z + rng.range(-2, 2)), rq, new THREE.Vector3(w * 0.34, 2.6, d * 0.4));
    blocks.setMatrixAt(i * 2 + 1, m2);
    lots.push({ ...p, r: Math.hypot(w, d) / 2 + 1, h, m: m.clone(), m2, hid: false });
    const mat = rng.next() < 0.4 ? 0 : rng.next() < 0.5 ? 1 : 6, sd = rng.next();
    data.set([30 + mat, 0, -1, sd], i * 8);
    data.set([mat, 0, -1, sd], i * 8 + 4);
    rest.set([p.x, h / 2, p.z, 0], i * 8); rest.set([p.x, h, p.z, 0], i * 8 + 4);
    c.setHex(pal[Math.floor(rng.range(0, pal.length))]);
    blocks.setColorAt(i * 2, c); blocks.setColorAt(i * 2 + 1, c);
  }
  blocks.frustumCulled = false;
  blocks.castShadow = false;
  group.add(blocks);
  // 近处的楼补上真实凸出的楼层线脚、女儿墙
  const near = lots.slice(0, Math.floor(nB * 0.45) + 1), bands: { b: number; m: THREE.Matrix4 }[] = [];
  near.forEach((b, i) => {
    const p = new THREE.Vector3(), r = new THREE.Quaternion(), v = new THREE.Vector3();
    b.m.decompose(p, r, v);
    for (let y = 3.1; y < b.h + 0.1; y += 3.1) { const last = y > b.h - 0.2; bands.push({ b: i, m: new THREE.Matrix4().compose(new THREE.Vector3(p.x, last ? b.h + 0.3 : y - 0.02, p.z), r, new THREE.Vector3(v.x + (last ? 0.36 : 0.22), last ? 0.7 : 0.16, v.z + (last ? 0.36 : 0.22))) }); }
  });
  // 楼下的铺装与绿篱，把楼和路面隔开
  if (cityish) {
    const base = near.map((b) => { const p = new THREE.Vector3(), r = new THREE.Quaternion(), v = new THREE.Vector3(); b.m.decompose(p, r, v); return { p, r, v }; });
    const pad = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.16, 1), propMat(0xa7a196, { tex: 'paving', rough: 0.95, keep: 0.5 }), base.length), hedge = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), propMat(0x4e5f33, { tex: 'grass', rough: 1, keep: 0.6, scale: 1.6 }), base.length * 4);
    base.forEach(({ p, r, v }, i) => {
      pad.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0.07, p.z), r, new THREE.Vector3(v.x + 5, 1, v.z + 5)));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b2], j) => hedge.setMatrixAt(i * 4 + j, m.compose(new THREE.Vector3(a * (v.x * 0.28 + 1.2), 0.45, b2 * (v.z / 2 + 1.7)).applyQuaternion(r).add(new THREE.Vector3(p.x, 0, p.z)), r, new THREE.Vector3(v.x * 0.36, 0.75, 0.8))));
    });
    pad.receiveShadow = hedge.receiveShadow = true;
    group.add(pad, hedge);
  }
  const band = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), propMat(0xa39e93, { tex: 'concrete', rough: 0.95 }), Math.max(1, bands.length));
  bands.forEach((o, i) => band.setMatrixAt(i, o.m));
  band.count = bands.length;
  band.frustumCulled = false;
  band.receiveShadow = true;
  group.add(band);

  // 工地围挡：蓝色彩钢板 + 立柱；没有围挡的地方用混凝土墩和路锥
  if (K.hoarding) {
    const panel: { x: number; z: number; ry: number }[] = [];
    for (let x = -HX + 1; x < HX; x += 2) panel.push({ x, z: zB, ry: 0 });
    for (let z = zB + 1; z < RZ - 8; z += 2) { panel.push({ x: -HX, z, ry: Math.PI / 2 }); if (!zone) panel.push({ x: HX, z, ry: Math.PI / 2 }); }
    const keep = panel.filter((o) => !(wet && Math.abs(o.x - wet.cx) < wet.hx + 3 && Math.abs(o.z - wet.cz) < wet.hz + 1)).filter((o) => !zone || Math.abs(o.x - zone.cx) > zone.hx + 2 || Math.abs(o.z - zone.cz) > zone.hz + 2);
    group.add(scatter(slab(1.98, 2.1, 0.05, 0, 1.25, 0), propMat(K.hoarding, { tex: 'sheet', rough: 0.55, metal: 0.2, rust: 0.25 }), keep),
      scatter(merged([slab(0.07, 2.4, 0.07, -1, 1.2, -0.06), slab(2, 0.06, 0.05, 0, 2.28, -0.03), slab(2, 0.24, 0.1, 0, 0.12, 0)]), propMat(0xd8d8d2, { rough: 0.5, metal: 0.3 }), keep));
  }
  const jersey = new THREE.Shape();
  [[-0.3, 0], [-0.3, 0.08], [-0.13, 0.33], [-0.09, 0.82], [0.09, 0.82], [0.13, 0.33], [0.3, 0.08], [0.3, 0]].forEach(([x, y], i) => (i ? jersey.lineTo(x, y) : jersey.moveTo(x, y)));
  const jg = new THREE.ExtrudeGeometry(jersey, { depth: 1.9, bevelEnabled: false }).translate(0, 0, -0.95).rotateY(Math.PI / 2);
  const wall: { x: number; z: number; ry: number }[] = [];
  for (let x = -HX + 2; x < Math.min(HX, shore - 1) - 1; x += 2.1) if (Math.abs(x - level.truck.pos.x) > 5 && Math.abs(x) > 3 && rng.next() < 0.8) wall.push({ x, z: RZ - 6.4, ry: rng.range(-0.05, 0.05) });
  group.add(scatter(jg, propMat(0xb7b3aa, { tex: 'concrete', rough: 0.95 }), wall));
  const cone = merged([slab(0.42, 0.04, 0.42, 0, 0.02, 0), new THREE.ConeGeometry(0.15, 0.62, 12).translate(0, 0.34, 0)]);
  const cones = Array.from({ length: 12 }, (_, i) => ({ x: level.truck.pos.x + (i % 2 ? -4.6 : 4.6) + rng.range(-0.3, 0.3), z: level.truck.pos.z - 4.5 + Math.floor(i / 2) * 1.7, ry: rng.range(0, 1) })).filter((o) => !zone || o.x < zone.cx - zone.hx);
  group.add(scatter(cone, propMat(0xd9481c, { rough: 0.6 }), cones), scatter(new THREE.CylinderGeometry(0.085, 0.105, 0.12, 12).translate(0, 0.38, 0), propMat(0xf2f2ee, { rough: 0.4 }), cones));

  // 路边电线杆与路灯
  const poles: { x: number; z: number }[] = [];
  for (let x = -168; x <= Math.min(168, shore - 14); x += 28) poles.push({ x: x + 9, z: RZ + 5.6 });
  group.add(scatter(merged([new THREE.CylinderGeometry(0.11, 0.16, 8.6, 8).translate(0, 4.3, 0), slab(1.9, 0.1, 0.1, 0, 7.9, 0), slab(1.4, 0.1, 0.1, 0, 7.2, 0)]), propMat(0x8d8a84, { tex: 'concrete', rough: 0.95 }), poles));
  const wire: number[] = [];
  for (let i = 0; i + 1 < poles.length; i++) for (const [dx, y] of [[-0.85, 7.98], [0.85, 7.98], [-0.6, 7.28], [0.6, 7.28]]) for (let k = 0; k < 8; k++) { const f = (t: number): [number, number, number] => [poles[i].x + dx * 0.2 + 28 * t, y - 0.9 * 4 * t * (1 - t), RZ + 5.6 + dx]; wire.push(...f(k / 8), ...f((k + 1) / 8)); }
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)), new THREE.LineBasicMaterial({ color: 0x0b0b0c })));
  if (K.skyline) {
    const lamps = [-46, -16, 14, 44].filter((x) => x < shore - 1.5).map((x) => ({ x, z: RZ - 5.4 }));
    group.add(scatter(merged([new THREE.CylinderGeometry(0.06, 0.1, 7, 8).translate(0, 3.5, 0), slab(0.09, 0.09, 2, 0, 7, 0.95)]), propMat(0x6d7478, { rough: 0.45, metal: 0.6 }), lamps),
      scatter(slab(0.26, 0.09, 0.6, 0, 6.95, 1.9), propMat(0xfff0d0, { emissive: 0xffc98a, glow: 30 * SKIES[level.time].night * SKIES[level.time].night }), lamps));
  }

  // 场地杂物：布局来自 levels/site.ts，与走动时的碰撞一致
  const props = siteProps(level);
  group.add(buildSite(props));
  if (K.skyline) {
    const cc = [0x9aa1a6, 0x22303f, 0x7d1f1b, 0xd9d9d4, 0x3b4a3e, 0x8a7a5c];
    group.add(parkedCars(Array.from({ length: low ? 3 : 7 }, (_, i) => ({ x: -46 + i * 13 + rng.range(-2, 2), z: RZ + 2.9, ry: Math.PI / 2 + rng.range(-0.03, 0.03), van: rng.next() < 0.35, c: cc[Math.floor(rng.range(0, cc.length))] })).filter((o) => Math.abs(o.x - level.truck.pos.x) > 5 && o.x < shore - 3)));
  }
  const pile = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const pp = pile.getAttribute('position');
  for (let i = 0; i < pp.count; i++) { const k = 1 + 0.14 * Math.sin(pp.getX(i) * 7 + pp.getZ(i) * 5); pp.setXYZ(i, pp.getX(i) * k, pp.getY(i) ** 1.35 * 0.62 * k, pp.getZ(i) * k); }
  pile.computeVertexNormals();
  group.add(scatter(pile, propMat(0xb39a72, { tex: 'dirt', rough: 1, scale: 1.4 }), props.filter((o) => o.kind === 'sand').flatMap((o) => [{ x: o.x, z: o.z, s: 1.8, ry: o.ry }, { x: o.x + 0.6, z: o.z - 2.1, s: 1.2, ry: 2 }])));

  // 倒塌方向划线区
  if (zone) {
    const tex = stripeTexture('rgba(236,168,14,0.0)', 'rgba(236,168,14,1.0)', 128);
    tex.repeat.set((zone.hx * 2) / 3, (zone.hz * 2) / 3);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(zone.hx * 2, zone.hz * 2), low ? new THREE.MeshLambertMaterial({ map: tex, transparent: true, opacity: 0.42, depthWrite: false }) : new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.42, depthWrite: false, roughness: 0.85 }));
    pl.rotation.x = -Math.PI / 2;
    pl.position.set(zone.cx, 0.04, zone.cz);
    pl.receiveShadow = true;
    group.add(pl);
    const edge = propMat(0xe0a818, { rough: 0.8 });
    for (const [w, d, x, zz] of [[zone.hx * 2, 0.22, 0, zone.hz], [zone.hx * 2, 0.22, 0, -zone.hz], [0.22, zone.hz * 2, zone.hx, 0], [0.22, zone.hz * 2, -zone.hx, 0]]) {
      const e = new THREE.Mesh(new THREE.PlaneGeometry(w, d), edge);
      e.rotation.x = -Math.PI / 2;
      e.position.set(zone.cx + x, 0.05, zone.cz + zz);
      group.add(e);
    }
  }
  /** 无人机退到远景建筑后面时，把挡在镜头和目标之间的那几栋藏起来 */
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  const reveal = (cam: THREE.Vector3, at: THREE.Vector3): void => {
    const dx = at.x - cam.x, dz = at.z - cam.z, l2 = Math.max(1e-3, dx * dx + dz * dz);
    lots.forEach((b, i) => {
      const t = Math.min(1, Math.max(0, ((b.x - cam.x) * dx + (b.z - cam.z) * dz) / l2));
      const wide = b.r + 6 * t; // 越靠近目标，需要让出的视野越宽
      const hid = Math.hypot(cam.x + dx * t - b.x, cam.z + dz * t - b.z) < wide && cam.y + (at.y - cam.y) * t < b.h + 3;
      if (hid === b.hid) return;
      b.hid = hid;
      blocks.setMatrixAt(i * 2, hid ? none : b.m);
      blocks.setMatrixAt(i * 2 + 1, hid ? none : b.m2);
      blocks.instanceMatrix.needsUpdate = true;
      bands.forEach((o, k) => { if (o.b === i) band.setMatrixAt(k, hid ? none : o.m); });
      band.instanceMatrix.needsUpdate = true;
    });
  };
  return { group, reveal };
}
