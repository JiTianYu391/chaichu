import * as THREE from 'three';
import type { Quality } from '../save/schema';
import { LAYERS } from './assets.gen';

export type LayerName = (typeof LAYERS)[number]['name'];
export const layer = (n: LayerName): number => LAYERS.findIndex((l) => l.name === n);

const N = LAYERS.length;
let aniso = 1;
const url = (p: string): string => new URL(p, document.baseURI).href;

function array(size: number, data: Uint8Array<ArrayBuffer>, srgb: boolean): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(data, size, size, N);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/** 贴图没到之前先用每层的平均色顶着，断网也能玩 */
function placeholder(): [THREE.DataArrayTexture, THREE.DataArrayTexture] {
  const a = new Uint8Array(N * 4), n = new Uint8Array(N * 4);
  const enc = (x: number): number => Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055));
  LAYERS.forEach((l, i) => { a.set([enc(l.mean[0]), enc(l.mean[1]), enc(l.mean[2]), 255], i * 4); n.set([128, 128, 200, 255], i * 4); });
  return [array(1, a, true), array(1, n, false)];
}

const [a0, n0] = placeholder();
/** 所有材质共用的贴图数组：颜色、法线 xy + 粗糙度 */
export const TEX = {
  uAlb: { value: a0 },
  uNor: { value: n0 },
  uMean: { value: LAYERS.map((l) => new THREE.Vector3(...l.mean)) },
  uSize: { value: LAYERS.map((l) => l.size) },
};

/** 着色器里取样贴图数组的公共函数；ddx/ddy 预先算好，可以放在分支里用 */
export const TEX_GLSL = /* glsl */ `
uniform sampler2DArray uAlb; uniform sampler2DArray uNor; uniform vec3 uMean[${N}]; uniform float uSize[${N}];
vec2 gDx, gDy;
#if defined(QUAL) && QUAL == 0
vec3 texA(int l, vec2 m){ return texture(uAlb, vec3(m / uSize[l], float(l))).rgb; }
#else
vec3 texA(int l, vec2 m){ float s = 1.0 / uSize[l]; return textureGrad(uAlb, vec3(m * s, float(l)), gDx * s, gDy * s).rgb; }
#endif
/** 去掉底色后的明暗细节，乘到任意颜色上 */
vec3 texD(int l, vec2 m){ return texA(l, m) / uMean[l]; }
#if defined(QUAL) && QUAL == 0
vec3 texN(int l, vec2 m){ return vec3(0.0, 0.0, 0.9); }
#else
vec3 texN(int l, vec2 m){ float s = 1.0 / uSize[l]; vec3 t = textureGrad(uNor, vec3(m * s, float(l)), gDx * s, gDy * s).rgb; return vec3(t.xy * 2.0 - 1.0, t.z); }
#endif
${LAYERS.map((l, i) => `#define L_${l.name.toUpperCase()} ${i}`).join('\n')}
`;

let loaded = 0;
let pending: Promise<void> | null = null;
let pendingSize = 0;

async function pixels(src: string): Promise<ImageData> {
  const r = await fetch(url(src));
  if (!r.ok) throw new Error(`${src} ${r.status}`);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return g.getImageData(0, 0, c.width, c.height);
}

/** 按画质加载材质贴图；重复调用只加载一次，加载失败保持占位色 */
export function loadTextures(q: Quality): Promise<void> {
  const size = q === 'high' ? 1024 : 512;
  if (loaded >= size) return Promise.resolve();
  if (pending && pendingSize >= size) return pending;
  pendingSize = size;
  aniso = q === 'high' ? 8 : q === 'medium' ? 4 : 1;
  pending = (async () => {
    const a = new Uint8Array(N * size * size * 4), n = new Uint8Array(N * size * size * 4);
    await Promise.all(LAYERS.map(async (l, i) => {
      const [c, d] = await Promise.all([pixels(`tex/${size}/${l.name}.webp`), pixels(`tex/${size}/${l.name}_n.webp`)]);
      a.set(c.data, i * size * size * 4);
      const o = i * size * size * 4, w = size * 3;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const t = o + (y * size + x) * 4, s = y * w + x;
        n[t] = d.data[s * 4]; n[t + 1] = d.data[(s + size) * 4]; n[t + 2] = d.data[(s + size * 2) * 4]; n[t + 3] = 255;
      }
    }));
    if (loaded >= size) return;
    loaded = size;
    TEX.uAlb.value.dispose(); TEX.uNor.value.dispose();
    TEX.uAlb.value = array(size, a, true);
    TEX.uNor.value = array(size, n, false);
  })().catch((e: unknown) => { pending = null; console.warn('材质贴图没有加载成功，改用纯色', e); });
  return pending;
}
