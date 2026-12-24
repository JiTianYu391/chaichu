import * as THREE from 'three';
import type { Quality } from '../save/schema';
import { type LayerName, TEX, TEX_GLSL, layer } from './assets';

let quality: Quality = 'medium';
/** 新建材质前设定；换画质时整个场景会重建 */
export function setMatQuality(q: Quality): void { quality = q; }
export const matQuality = (): Quality => quality;

export interface PropOpt { tex?: LayerName; rough?: number; metal?: number; emissive?: number; glow?: number; scale?: number; keep?: number; rust?: number; side?: THREE.Side; flat?: boolean; vcol?: boolean; opacity?: number }

/** 道具、车辆、布景用的材质：可选实拍贴图细节（按模型自身坐标投影，无需展开 UV） */
export function propMat(color: number, o: PropOpt = {}): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  const base = { color, emissive: o.emissive ?? 0, emissiveIntensity: o.glow ?? 1, side: o.side ?? THREE.FrontSide, flatShading: o.flat ?? false, vertexColors: o.vcol ?? false, transparent: o.opacity !== undefined, opacity: o.opacity ?? 1 };
  const low = quality === 'low';
  const m = low ? new THREE.MeshLambertMaterial(base) : new THREE.MeshStandardMaterial({ ...base, roughness: o.rough ?? 0.7, metalness: o.metal ?? 0 });
  if (!o.tex) return m;
  m.defines = { ...m.defines, QUAL: low ? 0 : 1 };
  const L = layer(o.tex), sc = o.scale ?? 1, rust = o.rust ?? 0;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, TEX);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPl; varying vec3 vNl; varying mat3 vTb;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPl = position; vNl = normal;
        #ifdef USE_INSTANCING
          vPl *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vPl += instanceMatrix[3].xyz * 0.37;
          vTb = mat3(modelViewMatrix) * mat3(normalize(instanceMatrix[0].xyz), normalize(instanceMatrix[1].xyz), normalize(instanceMatrix[2].xyz));
        #else
          vTb = mat3(modelViewMatrix);
        #endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vPl; varying vec3 vNl; varying mat3 vTb;\n${TEX_GLSL}
        float phash(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p,p+34.345); return fract(p.x*p.y); }
        float pnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(phash(i),phash(i+vec2(1,0)),f.x),mix(phash(i+vec2(0,1)),phash(i+vec2(1,1)),f.x),f.y); }
        vec3 pT, pB; vec3 pn = vec3(0.0, 0.0, 1.0); float prt = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 an = abs(vNl); vec2 m; if (an.x > an.y && an.x > an.z) { m = vPl.zy; pT = vec3(0,0,1); pB = vec3(0,1,0); } else if (an.y > an.z) { m = vPl.xz; pT = vec3(1,0,0); pB = vec3(0,0,1); } else { m = vPl.xy; pT = vec3(1,0,0); pB = vec3(0,1,0); }
          m *= ${sc.toFixed(3)}; gDx = dFdx(m); gDy = dFdy(m);
          vec3 d = texD(${L}, m); diffuseColor.rgb = mix(diffuseColor.rgb * mix(vec3(dot(d, vec3(0.333))), d, 0.5), texA(${L}, m), ${(o.keep ?? 0).toFixed(2)}); pn = texN(${L}, m); prt = pn.z;
          ${rust > 0 ? `float r = pnoise(m*2.6)*0.42 + pnoise(m*9.0)*0.33 + pnoise(m*33.0)*0.25; r = smoothstep(${(0.75 - rust * 0.34).toFixed(3)}, ${(0.83 - rust * 0.34).toFixed(3)}, r); diffuseColor.rgb = mix(diffuseColor.rgb, texA(L_RUST, m)*vec3(0.8,0.75,2.2), r); prt = mix(prt, 0.9, r);` : ''}
          diffuseColor.rgb *= 0.82 + 0.3 * pnoise(m * 0.7); }`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(roughness * (0.55 + 0.6 * prt), 0.04, 1.0);`)
      .replace('#include <normal_fragment_maps>', low ? '' : 'normal = normalize(normalize(vTb * pT) * pn.x + normalize(vTb * pB) * pn.y + normal);');
  };
  m.customProgramCacheKey = () => `prop-${low}-${L}-${sc}-${o.keep ?? 0}-${rust}`;
  return m;
}

/** ACES 胶片曲线（与渲染器一致），用来把雾色换算到屏幕颜色 */
export function aces(c: THREE.Color, exposure: number): THREE.Color {
  const e = exposure / 0.6;
  const r = c.r * e, g = c.g * e, b = c.b * e;
  const f = (v: number): number => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const x = f(0.59719 * r + 0.35458 * g + 0.04823 * b), y = f(0.076 * r + 0.90834 * g + 0.01566 * b), z = f(0.0284 * r + 0.13383 * g + 0.83777 * b);
  const k = (v: number): number => Math.min(1, Math.max(0, v));
  return new THREE.Color(k(1.60475 * x - 0.53108 * y - 0.07367 * z), k(-0.10208 * x + 1.10813 * y - 0.00605 * z), k(-0.00327 * x - 0.07276 * y + 1.07602 * z));
}
