import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/math';
import type { LevelDef, Theme } from '../levels';
import { type LayerName, TEX, TEX_GLSL, layer } from './assets';
import { type Spot, plantGrass, plantTrees, treeLine } from './foliage';
import { type PropOpt, matQuality, propMat } from './mats';
import { type PieceUniforms, pieceMaterial } from './pieces';
import { siteProps } from '../levels/site';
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
function groundMaterial(k: Look, hx: number, hz: number, cx: number): THREE.Material {
  const low = matQuality() === 'low';
  const m = low ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 1 });
  const A = layer(k.pad), B = layer(k.out);
  m.defines = { ...m.defines, QUAL: low ? 0 : 1 };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, TEX, { uPad: { value: new THREE.Color(k.padTint) }, uOut: { value: new THREE.Color(k.outTint) }, uEx: { value: new THREE.Vector3(hx, hz, cx) } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG; varying mat3 vTb;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = vec2(position.x, -position.y); vTb = mat3(viewMatrix);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vG; varying mat3 vTb; uniform vec3 uPad, uOut, uEx; ${TEX_GLSL}
        vec3 gN = vec3(0.0, 0.0, 1.0); float gR = 0.95;
        float gh(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p,p+34.345); return fract(p.x*p.y); }
        float gn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x),f.y); }
        void lay(int l, vec3 tint, out vec3 c, out vec3 n){
          #if QUAL == 0
          c = texture(uAlb, vec3(vG / uSize[l], float(l))).rgb; n = vec3(0.0, 0.0, 0.95);
          #else
          c = texA(l, vG); n = texN(l, vG); float k = smoothstep(0.35, 0.65, gn(vG * 0.21 + 3.0)) * 0.75;
          if (k > 0.01) { vec2 r = vec2(vG.x * 0.83 + vG.y * 0.56, vG.y * 0.83 - vG.x * 0.56) * 0.41; vec2 dx = gDx, dy = gDy; gDx *= 0.41; gDy *= 0.41; c = mix(c, texA(l, r), k); n = mix(n, texN(l, r), k); gDx = dx; gDy = dy; }
          #endif
          c *= mix(vec3(1.0), tint / max(uMean[l], vec3(0.03)), 0.45); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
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
          // 车辙
          float t = abs(abs(vG.x - uEx.z - 5.0 - 2.5 * sin(vG.y * 0.11)) - 0.9); float tr = smoothstep(0.32, 0.1, t) * smoothstep(-9.0, 6.0, vG.y) * smoothstep(24.0, 21.0, vG.y) * (1.0 - k) * (0.5 + 0.5 * gn(vG * vec2(1.0, 3.0))); c *= 1.0 - 0.35 * tr;
          diffuseColor.rgb = c; gN = n; gR = n.z; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gR, 0.3, 1.0);')
      .replace('#include <normal_fragment_maps>', low ? '' : 'normal = normalize(vTb * vec3(gN.x, 1.0, gN.y));');
  };
  m.customProgramCacheKey = () => `ground-${low}-${A}-${B}`;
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
function scatter(geo: THREE.BufferGeometry, mat: THREE.Material, at: { x: number; y?: number; z: number; ry?: number; s?: number | [number, number, number] }[]): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, at.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3();
  at.forEach((o, i) => {
    const s = o.s ?? 1;
    im.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y ?? 0, o.z), q.setFromAxisAngle(Y, o.ry ?? 0), typeof s === 'number' ? v.setScalar(s) : v.set(...s)));
  });
  im.count = at.length;
  im.castShadow = im.receiveShadow = true;
  return im;
}
const merged = (g: THREE.BufferGeometry[]): THREE.BufferGeometry => { const r = mergeGeometries(g.map((x) => (x.index ? x.toNonIndexed() : x)))!; return r; };
const slab = (w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export function buildScenery(level: LevelDef, u: PieceUniforms): { group: THREE.Group; reveal(cam: THREE.Vector3, at: THREE.Vector3): void } {
  const group = new THREE.Group();
  const q = matQuality(), low = q === 'low';
  const K = LOOK[level.theme];
  const rng = new Rng(level.id.length * 977 + level.id.charCodeAt(0) * 13 + level.id.charCodeAt(level.id.length - 1));
  u.uNight.value = SKIES[level.time].night;
  const zone = level.zone;
  const R = level.radius ?? 14;

  const ground = new THREE.Mesh(new THREE.CircleGeometry(950, 64), groundMaterial(K, zone ? Math.max(R + 7, 21) : R + 1, R, zone ? zone.cx * 0.3 : 0));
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
  const road = new THREE.Mesh(new THREE.PlaneGeometry(900, 8), roadMaterial());
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.025, 27);
  road.receiveShadow = true;
  group.add(road);
  if (K.skyline) {
    const walk = propMat(0xa09a90, { tex: 'paving', rough: 0.95, keep: 0.4 });
    for (const z of [22.1, 31.9]) { const w = new THREE.Mesh(slab(500, 0.14, 1.8, 0, 0.07, z), walk); w.receiveShadow = true; group.add(w); }
  }

  const blocked = (x: number, z: number, r: number): boolean => {
    if (Math.abs(z - 27) < 6 + r) return true;
    if (zone && Math.abs(x - zone.cx) < zone.hx + 4 + r && Math.abs(z - zone.cz) < zone.hz + 3 + r) return true;
    if (Math.hypot(x - level.truck.pos.x, z - level.truck.pos.z) < 7 + r) return true;
    if (Math.hypot(x - level.spawn.pos.x, z - level.spawn.pos.z) < 5 + r) return true;
    return Math.abs(x) < R + 8 && z > -R - 4 && z < 22;
  };
  const spot = (r0: number, r1: number, pad: number): { x: number; z: number } | null => {
    for (let k = 0; k < 40; k++) { const a = rng.range(0, 6.283), r = r0 + (r1 - r0) * Math.sqrt(rng.next()); const x = Math.cos(a) * r, z = Math.sin(a) * r; if (!blocked(x, z, pad)) return { x, z }; }
    return null;
  };

  const trees: Spot[] = [], tufts: Spot[] = [];
  for (let i = 0; i < K.trees * (low ? 0.45 : 1); i++) { const p = spot(R + 6, 95, 1.6); if (p) trees.push({ ...p, s: rng.range(0.95, 1.9) }); }
  for (let i = 0; i < K.grass * (q === 'high' ? 2.2 : low ? 0.25 : 1); i++) { const p = spot(R - 1, 48, 0.2); if (p) tufts.push({ ...p, s: rng.range(0.35, 0.95) }); }
  group.add(plantTrees(trees, K.tree, K.tall, rng), plantGrass(tufts, K.grassTint, rng), treeLine(K.tree, K.tall, new Rng(level.id.length * 71 + 3)));

  // 碎石、砖头散在场地边
  const stones = Array.from({ length: low ? 40 : 160 }, () => { const a = rng.range(0, 6.283), r = rng.range(R - 5, R + 22), s = rng.range(0.05, 0.3); return { x: Math.cos(a) * r, z: Math.sin(a) * r, y: s * 0.2, ry: rng.range(0, 6), s: [s, s * 0.6, s * 0.8] as [number, number, number] }; }).filter((o) => Math.abs(o.z - 27) > 5);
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
  const cityish = level.theme === 'city' || level.theme === 'lot';
  const pal = cityish ? [0xb4b4b0, 0xc9bca4, 0x9fa6aa, 0xbca68c, 0x9c948c, 0xd2ccc0] : level.theme === 'village' ? [0xb98d6a, 0xb5774f, 0xcfc3a8, 0xa9a698] : [0x9aa1a0, 0xa98a70, 0x8c989c];
  const lots: { x: number; z: number; r: number; h: number; m: THREE.Matrix4; m2: THREE.Matrix4; hid: boolean }[] = [];
  const m = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < nB; i++) {
    const w = rng.range(9, 17), d = rng.range(9, 15);
    const far = i > nB * 0.45;
    let p = spot(far ? 110 : R + 28, far ? 330 : 115, 8);
    for (let k = 0; k < 12 && p && ((p.z > 27 && p.z < 46 && Math.abs(p.x) < 28) || lots.some((o) => Math.hypot(o.x - p!.x, o.z - p!.z) < o.r + 7)); k++) p = spot(far ? 110 : R + 28, far ? 330 : 115, 8);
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
  const HX = R + 9.5, zB = -R - 5.5;
  if (K.hoarding) {
    const panel: { x: number; z: number; ry: number }[] = [];
    for (let x = -HX + 1; x < HX; x += 2) panel.push({ x, z: zB, ry: 0 });
    for (let z = zB + 1; z < 19; z += 2) { panel.push({ x: -HX, z, ry: Math.PI / 2 }); if (!zone) panel.push({ x: HX, z, ry: Math.PI / 2 }); }
    const keep = panel.filter((o) => !zone || Math.abs(o.x - zone.cx) > zone.hx + 2 || Math.abs(o.z - zone.cz) > zone.hz + 2);
    group.add(scatter(slab(1.98, 2.1, 0.05, 0, 1.25, 0), propMat(K.hoarding, { tex: 'sheet', rough: 0.55, metal: 0.2, rust: 0.25 }), keep),
      scatter(merged([slab(0.07, 2.4, 0.07, -1, 1.2, -0.06), slab(2, 0.06, 0.05, 0, 2.28, -0.03), slab(2, 0.24, 0.1, 0, 0.12, 0)]), propMat(0xd8d8d2, { rough: 0.5, metal: 0.3 }), keep));
  }
  const jersey = new THREE.Shape();
  [[-0.3, 0], [-0.3, 0.08], [-0.13, 0.33], [-0.09, 0.82], [0.09, 0.82], [0.13, 0.33], [0.3, 0.08], [0.3, 0]].forEach(([x, y], i) => (i ? jersey.lineTo(x, y) : jersey.moveTo(x, y)));
  const jg = new THREE.ExtrudeGeometry(jersey, { depth: 1.9, bevelEnabled: false }).translate(0, 0, -0.95).rotateY(Math.PI / 2);
  const wall: { x: number; z: number; ry: number }[] = [];
  for (let x = -HX + 2; x < HX - 1; x += 2.1) if (Math.abs(x - level.truck.pos.x) > 5 && Math.abs(x) > 3 && rng.next() < 0.8) wall.push({ x, z: 20.6, ry: rng.range(-0.05, 0.05) });
  group.add(scatter(jg, propMat(0xb7b3aa, { tex: 'concrete', rough: 0.95 }), wall));
  const cone = merged([slab(0.42, 0.04, 0.42, 0, 0.02, 0), new THREE.ConeGeometry(0.15, 0.62, 12).translate(0, 0.34, 0)]);
  const cones = Array.from({ length: 12 }, (_, i) => ({ x: level.truck.pos.x + (i % 2 ? -4.6 : 4.6) + rng.range(-0.3, 0.3), z: 12 + Math.floor(i / 2) * 1.7, ry: rng.range(0, 1) })).filter((o) => !zone || o.x < zone.cx - zone.hx);
  group.add(scatter(cone, propMat(0xd9481c, { rough: 0.6 }), cones), scatter(new THREE.CylinderGeometry(0.085, 0.105, 0.12, 12).translate(0, 0.38, 0), propMat(0xf2f2ee, { rough: 0.4 }), cones));

  // 路边电线杆与路灯
  const poles: { x: number; z: number }[] = [];
  for (let x = -168; x <= 168; x += 28) poles.push({ x: x + 9, z: 32.6 });
  group.add(scatter(merged([new THREE.CylinderGeometry(0.11, 0.16, 8.6, 8).translate(0, 4.3, 0), slab(1.9, 0.1, 0.1, 0, 7.9, 0), slab(1.4, 0.1, 0.1, 0, 7.2, 0)]), propMat(0x8d8a84, { tex: 'concrete', rough: 0.95 }), poles));
  const wire: number[] = [];
  for (let i = 0; i + 1 < poles.length; i++) for (const [dx, y] of [[-0.85, 7.98], [0.85, 7.98], [-0.6, 7.28], [0.6, 7.28]]) for (let k = 0; k < 8; k++) { const f = (t: number): [number, number, number] => [poles[i].x + dx * 0.2 + 28 * t, y - 0.9 * 4 * t * (1 - t), 32.6 + dx]; wire.push(...f(k / 8), ...f((k + 1) / 8)); }
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)), new THREE.LineBasicMaterial({ color: 0x0b0b0c })));
  if (K.skyline) {
    const lamps = [-46, -16, 14, 44].map((x) => ({ x, z: 21.6 }));
    group.add(scatter(merged([new THREE.CylinderGeometry(0.06, 0.1, 7, 8).translate(0, 3.5, 0), slab(0.09, 0.09, 2, 0, 7, 0.95)]), propMat(0x6d7478, { rough: 0.45, metal: 0.6 }), lamps),
      scatter(slab(0.26, 0.09, 0.6, 0, 6.95, 1.9), propMat(0xfff0d0, { emissive: 0xffc98a, glow: 30 * SKIES[level.time].night * SKIES[level.time].night }), lamps));
  }

  // 场地杂物：布局来自 levels/site.ts，与走动时的碰撞一致
  const props = siteProps(level);
  group.add(buildSite(props));
  if (K.skyline) {
    const cc = [0x9aa1a6, 0x22303f, 0x7d1f1b, 0xd9d9d4, 0x3b4a3e, 0x8a7a5c];
    group.add(parkedCars(Array.from({ length: low ? 3 : 7 }, (_, i) => ({ x: -46 + i * 13 + rng.range(-2, 2), z: 29.9, ry: Math.PI / 2 + rng.range(-0.03, 0.03), van: rng.next() < 0.35, c: cc[Math.floor(rng.range(0, cc.length))] })).filter((o) => Math.abs(o.x - level.truck.pos.x) > 5)));
  }
  const pile = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const pp = pile.getAttribute('position');
  for (let i = 0; i < pp.count; i++) { const k = 1 + 0.14 * Math.sin(pp.getX(i) * 7 + pp.getZ(i) * 5); pp.setXYZ(i, pp.getX(i) * k, pp.getY(i) ** 1.35 * 0.62 * k, pp.getZ(i) * k); }
  pile.computeVertexNormals();
  group.add(scatter(pile, propMat(0xb39a72, { tex: 'dirt', rough: 1, scale: 1.4 }), props.filter((o) => o.kind === 'sand').flatMap((o) => [{ x: o.x, z: o.z, s: 1.8, ry: o.ry }, { x: o.x + 0.6, z: o.z - 2.1, s: 1.2, ry: 2 }])));

  // 倒塌方向划线区
  if (zone) {
    const tex = stripeTexture('rgba(244,192,33,0.0)', 'rgba(244,192,33,0.55)', 128);
    tex.repeat.set((zone.hx * 2) / 3, (zone.hz * 2) / 3);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(zone.hx * 2, zone.hz * 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false }));
    pl.rotation.x = -Math.PI / 2;
    pl.position.set(zone.cx, 0.04, zone.cz);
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
