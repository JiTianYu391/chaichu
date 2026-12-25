import * as THREE from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MATERIALS, type MatId } from '../core/materials';
import { type Q4, Rng, type V3 } from '../core/math';
import type { Quality } from '../save/schema';
import { TRUSS_SKINS } from '../sim/blueprint';
import type { Piece } from '../sim/simulation';
import { TEX, TEX_GLSL } from './assets';
import type { DecorRenderer } from './decor';
import { raggedPanel } from './ragged';
import { isShaped, shapedGeometry, unitTruss } from './truss';

const MAT_INDEX: Record<MatId, number> = { brick: 0, concrete: 1, steel: 2, wood: 3, glass: 4, tile: 5, panel: 6 };
/**
 * 贴图之外的表面样式；9 = 断口。
 * burnt 是烧过的厂房外墙，带钢窗洞；没有窗的墙、屋面、筒壁过火用 char。
 * slip 滑模筒壁，form 大模板厚墙，sash 工业钢窗，strip 大板加带形窗。
 */
const SKIN_INDEX: Record<string, number> = { window: 1, curtain: 2, sheet: 4, burnt: 5, net: 6, plate: 7, blade: 8, paint: 10, char: 11, sash: 12, slip: 13, strip: 14, form: 15, slipchar: 16, formchar: 17 };

/**
 * 所有构件与碎块共用一套材质：几次绘制画完整栋楼。
 * 实拍贴图提供砖、混凝土、锈迹的细节；窗洞、室内、幕墙、裂纹、受力色在着色器里算。
 * 贴图坐标取构件的初始位置，相邻墙块的砖缝能对上，打碎后也不会跳动。
 */
const VERT_HEAD = /* glsl */ `
attribute vec4 iData; attribute vec4 iRest;
#ifdef ARC
attribute vec2 iArc;
#endif
varying vec3 vL; varying vec3 vNo; varying vec4 vData; varying vec2 vUvL; varying vec2 vEx; varying vec2 vTx;
varying vec3 vT; varying vec3 vB; varying vec3 vVt; varying vec2 vWy; varying float vRag;
`;
const VERT_BODY = /* glsl */ `
#include <begin_vertex>
{
  mat3 im = mat3(instanceMatrix);
  vec3 iSc = vec3(length(im[0]), length(im[1]), length(im[2]));
  vec3 an = abs(normal), T = vec3(1,0,0), B = vec3(0,1,0);
  if (an.x > an.y && an.x > an.z) T = vec3(0,0,1);
  else if (an.y > an.z) B = vec3(0,0,1);
  if (iRest.w > 0.5 && iRest.w < 1.5) { vec3 t = T; T = B; B = t; }
  vL = position * iSc; vNo = normal; vData = iData;
  vUvL = vec2(dot(vL, T), dot(vL, B)); vEx = iRest.w > 1.5 ? vec2(0.05) : vec2(dot(iSc, T), dot(iSc, B)) * 0.5; // 2：按真实尺寸建的模型，没有“板边”可言
  vTx = vUvL + vec2(dot(iRest.xyz, T), dot(iRest.xyz, B));
  vec3 Tw = normalize(im * (T / max(iSc, 1e-4))), Bw = normalize(im * (B / max(iSc, 1e-4))), Nw = normalize(im * (normal / max(iSc, 1e-4)));
  vec3 wp = (instanceMatrix * vec4(position, 1.0)).xyz;
  vec3 vd = wp - cameraPosition;
  vVt = vec3(dot(vd, Tw), dot(vd, Bw), dot(vd, Nw));
  vT = normalize((viewMatrix * vec4(Tw, 0.0)).xyz); vB = normalize((viewMatrix * vec4(Bw, 0.0)).xyz);
  vWy = vec2(wp.y, Nw.y); vRag = iRest.w > 3.5 ? 1.0 - an.x : iRest.w > 2.5 ? 1.0 - an.z : 0.0; // 断面几何：不朝厚度方向的面都是断口
}
`;
/** 圆锥筒段：先转到水平半径方向，绕中轴弯成真正的圆，再转回构件坐标。iArc = (中径, 母线斜率)；全程只用归一化，不用反三角函数 */
const ARC_GLSL = /* glsl */ `
vec2 arcC; vec2 arcT;
vec3 arcFlat(vec3 v){ return vec3(v.x * arcT.x + v.y * arcT.y, v.y * arcT.x - v.x * arcT.y, v.z); }
vec3 arcBack(vec3 v){ return vec3(v.x * arcT.x - v.y * arcT.y, v.y * arcT.x + v.x * arcT.y, v.z); }
vec3 arcBend(vec3 p){
  vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  arcT = vec2(1.0, iArc.y) * inversesqrt(1.0 + iArc.y * iArc.y);
  vec2 d = vec2(max(iArc.x, 0.01), p.z * sc.z); arcC = d * inversesqrt(dot(d, d));
  vec3 h = arcFlat(p * sc); float R = iArc.x + h.x;
  return arcBack(vec3(R * arcC.x - iArc.x, h.y, R * arcC.y)) / max(sc, vec3(1e-4));
}`;
const FRAG_HEAD = /* glsl */ `
varying vec3 vL; varying vec3 vNo; varying vec4 vData; varying vec2 vUvL; varying vec2 vEx; varying vec2 vTx;
varying vec3 vT; varying vec3 vB; varying vec3 vVt; varying vec2 vWy; varying float vRag;
uniform float uStress; uniform float uNight;
${TEX_GLSL}
float pRough = 0.9, pMetal = 0.0, pEnv = 1.0; vec3 pN = vec3(0.0, 0.0, 1.0); vec3 pEmis = vec3(0.0); vec3 gCol = vec3(0.0);
float h21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ return vn(p) * 0.5 + vn(p * 2.03 + 7.1) * 0.25 + vn(p * 4.1 + 3.7) * 0.125 + 0.06; }
vec3 heat(float u){
  vec3 a = vec3(0.05,0.12,0.36), b = vec3(0.04,0.42,0.26), c = vec3(0.90,0.62,0.06), d = vec3(0.86,0.14,0.03), e = vec3(0.62,0.01,0.02);
  if (u < 0.25) return mix(a, b, u / 0.25);
  if (u < 0.55) return mix(b, c, (u - 0.25) / 0.3);
  if (u < 0.85) return mix(c, d, (u - 0.55) / 0.3);
  return mix(d, e, clamp((u - 0.85) / 0.25, 0.0, 1.0));
}
/** 雨水顺墙往下淌的痕：按真实高度连续，不跟着板块重复 */
float drip(vec2 t){ float a = smoothstep(0.58, 0.95, vn(vec2(t.x * 1.7, t.y * 0.05 + 4.0))), b = smoothstep(0.66, 0.95, vn(vec2(t.x * 5.9 + 9.0, t.y * 0.12))), m = smoothstep(0.35, 0.8, vn(vec2(t.x * 0.41, t.y * 0.09 + 2.0))); return a * 0.7 * (0.25 + 0.75 * m) + b * 0.5 * m; }
void surf(int l, vec2 m, float k){ vec3 n = texN(l, m); pN = vec3(n.xy * k, 1.0); pRough = n.z; }
/** 窗后的房间：视线打到内墙、天花、地面就取相应的颜色 */
vec3 room(vec2 p, vec2 half_, vec3 d, float r, float lit){
  vec3 rd = vec3(d.xy, max(0.12, -d.z)); float D = 3.6;
  vec2 tw = (sign(rd.xy) * half_ - p) / (abs(rd.xy) + 1e-4) * sign(rd.xy); float tz = D / rd.z;
  tw = max(tw, vec2(0.0));
  float t = min(min(tw.x, tw.y), tz); vec3 h = vec3(p, 0.0) + rd * t;
  vec3 wall = mix(vec3(0.42, 0.38, 0.31), vec3(0.30, 0.36, 0.38), step(0.5, fract(r * 7.0)));
  vec3 c = t == tw.y ? (rd.y > 0.0 ? vec3(0.55) : vec3(0.16, 0.11, 0.07)) : wall;
  if (t == tz) { c = wall * 0.8; vec2 q = abs(vec2(h.x - (fract(r * 13.0) - 0.5), h.y + half_.y * 0.45)); if (q.x < 0.7 && q.y < half_.y * 0.5) c *= 0.45; }
  return c * mix(exp(-h.z * 0.75) * 0.55, 1.1 - h.z * 0.12, lit) * mix(vec3(1.0), vec3(1.5, 1.05, 0.6), lit);
}
void glass(vec2 q, vec2 half_, vec3 V, float r, vec3 tint, float refl){
  float lit = step(0.72, r) * uNight;
  vec3 c = tint * 0.12;
#if QUAL > 0
  c = room(q, half_, V, r, lit) * (0.35 + 0.65 * tint);
  float cw = fract(r * 5.3) < 0.55 ? half_.x * (0.15 + 0.75 * fract(r * 17.0)) : 0.0;
  if (cw > 0.0 && half_.x - abs(q.x) < cw * 0.5) c = mix(vec3(0.55, 0.50, 0.42), vec3(0.32, 0.36, 0.42), step(0.5, fract(r * 23.0))) * (0.55 + 0.25 * sin(q.x * 55.0)) * (0.5 + lit);
#endif
  float f = refl + (1.0 - refl) * pow(1.0 - clamp(-V.z, 0.0, 1.0), 5.0);
#if QUAL == 0
  gCol = tint * (0.07 + 0.13 * r) + vec3(0.42, 0.55, 0.66) * f * (0.45 + 0.5 * clamp(V.y * 0.8 + 0.3, 0.0, 1.0)); // 没有环境反射：每格深浅不一，越往上越亮
#else
  // 平视的玻璃照出的不是天，是街对面的楼：反射方向低于天际线的部分压暗
  float az = V.x / max(0.15, -V.z) * 3.2 + r * 0.06, sk = 0.02 + 0.17 * h21(vec2(floor(az * 2.0), 3.0)) + 0.05 * h21(vec2(floor(az * 5.0), 5.0));
  float town = smoothstep(sk + 0.004, sk - 0.004, V.y + r * 0.02);
  gCol = mix(c * 0.8, mix(vec3(0.78, 0.86, 0.92), vec3(0.30, 0.31, 0.32), town), f);
#endif
  pMetal = f; pRough = 0.06; pEnv = 1.0;
  pEmis = c * lit * 0.9 * (1.0 - f);
  pN = vec3((h21(vec2(r, 1.7)) - 0.5) * 0.035 + 0.012 * q.x, (h21(vec2(r, 9.1)) - 0.5) * 0.035 + 0.012 * q.y, 1.0);
}
`;
const FRAG_BODY = /* glsl */ `
#include <color_fragment>
{
  gDx = dFdx(vTx); gDy = dFdy(vTx);
  vec2 uv = vUvL, ex = vEx, tx = vTx;
  float code = vData.x; int skin = int(floor(code / 10.0 + 0.01)); int mat = int(floor(code - float(skin) * 10.0 + 0.5));
  float seed = vData.w, dmg = vData.y;
  bool side = abs(vNo.y) < 0.6;
  vec3 tint = diffuseColor.rgb;
  vec3 V = normalize(vVt);
  float big = fbm(tx * 0.23 + seed * 0.0);
  float edge = min(ex.x - abs(uv.x), ex.y - abs(uv.y));
  vec3 col = tint;
  bool cut = skin == 9 || vRag > 0.45; // 断裂露出的内部
  if (cut && mat != 2 && mat != 4) {
    if (mat == 0) { vec2 q = tx * 0.9; col = mix(texA(L_RUBBLE, q) * vec3(1.05, 0.85, 0.75), tint * texD(L_BRICK, q), step(0.45, vn(uv * 5.0 + seed * 9.0))); surf(L_RUBBLE, q, 1.4); }
    else if (mat == 3) { col = mix(tint, vec3(0.42, 0.26, 0.13), 0.6) * texD(L_WOOD, tx.yx); surf(L_WOOD, tx.yx, 1.0); }
    else { col = mix(texA(L_RUBBLE, tx), tint * texD(L_RUBBLE, tx), 0.35); surf(L_RUBBLE, tx, 1.6); if (mat == 5) col *= vec3(1.3, 0.7, 0.55); }
  } else if (mat == 0) { // 砖
    vec3 d = texD(L_BRICK, tx);
    float white = smoothstep(0.35, 0.6, min(tint.r, min(tint.g, tint.b)));
    col = mix(mix(tint, uMean[L_BRICK], 0.45) * d, tint * mix(vec3(1.0), vec3(dot(d, vec3(0.333))), 0.55), white);
    surf(L_BRICK, tx, 1.0);
    col *= 0.78 + 0.42 * big;
  } else if (mat == 1) { // 混凝土：模板纹 + 水渍
    float k = smoothstep(0.42, 0.62, fbm(tx * 0.31 + 11.0));
    col = tint * mix(texD(L_CONCRETE, tx), texD(L_STAIN, tx * 0.8), k); surf(k > 0.5 ? L_STAIN : L_CONCRETE, tx, 1.0);
    if (side) col *= 1.0 - 0.46 * drip(tx);
    col *= 0.80 + 0.36 * big;
    if (side && (skin == 13 || skin == 16)) { // 滑模筒壁：每次提升留一道浅浅的横纹，深浅一带一带地变；竖缝看不见
      float l = tx.y / 0.31, f = fract(l), ln = smoothstep(0.10, 0.0, min(f, 1.0 - f));
      col *= (0.955 + 0.09 * h21(vec2(floor(l), 3.0))) * (1.0 - 0.10 * ln * (0.4 + 0.6 * vn(tx * vec2(0.9, 3.0)))); pN.y += ln * (f > 0.5 ? 0.22 : -0.22);
      float pt = smoothstep(0.80, 0.84, vn(floor(tx * vec2(0.55, 0.42)) * 3.7 + 1.3)); col = mix(col, col * vec3(1.13, 1.12, 1.10), pt * 0.55); // 补过的地方
      float wt = smoothstep(0.62, 0.80, vn(vec2(tx.x * 1.6, tx.y * 0.10 + 21.0))); col = mix(col, vec3(0.62, 0.60, 0.56), wt * 0.22); // 泛碱
      col *= 1.0 - 0.30 * smoothstep(3.6, 0.0, tx.y + 1.6 * vn(vec2(tx.x * 0.9, 2.0)));
    }
    if (side && (skin == 15 || skin == 17)) { // 大模板厚墙：拼缝、对拉螺栓孔
      vec2 q = tx / vec2(1.85, 1.30), g = (fract(q) - 0.5) * vec2(1.85, 1.30), e2 = vec2(0.925, 0.65) - abs(g); float r = h21(floor(q));
      col *= 0.93 + 0.13 * r; float jn = smoothstep(0.022, 0.004, min(e2.x, e2.y)); col *= 1.0 - 0.22 * jn; pN.xy += vec2(e2.x < 0.022 ? sign(g.x) : 0.0, e2.y < 0.022 ? sign(g.y) : 0.0) * 0.25;
      float ho = length(abs(g) - vec2(0.46, 0.33)); col *= 1.0 - 0.7 * smoothstep(0.034, 0.022, ho); col *= 1.0 - 0.22 * smoothstep(0.09, 0.0, abs(abs(g.x) - 0.46)) * smoothstep(0.0, 0.5, vn(vec2(floor(q.x) * 3.0, tx.y * 0.8))) * step(g.y, 0.33);
    }
  } else if (mat == 2) { // 钢：油漆 + 锈
    // 锈从边角、焊缝和积水处起，顺着往下挂，不是一块块的斑
    float rim = smoothstep(0.10, 0.0, edge), run = vn(vec2(tx.x * 13.0, tx.y * 0.9 + 3.0));
    float r = fbm(tx * 0.7 + 5.0) * 0.55 + fbm(tx * 5.3 + 2.0) * 0.40 + 0.16 * rim + 0.22 * run * run - (skin == 10 ? 0.10 : skin == 7 ? 0.05 : 0.02) + 0.30 * dmg;
    float k = smoothstep(0.60, 0.80, r); k *= 0.55 + 0.45 * smoothstep(0.35, 0.6, vn(tx * 23.0));
    vec3 paint = tint * mix(vec3(1.0), vec3(dot(texD(L_STEEL, tx), vec3(0.333))), 0.5); vec3 np = texN(L_STEEL, tx), nr = texN(L_RUST, tx);
    col = mix(paint * (1.0 - 0.25 * smoothstep(0.45, 0.62, r)), texA(L_RUST, tx) * vec3(0.8, 0.75, 2.2), k);
    pN = vec3(mix(np.xy, nr.xy, k), 1.0); pRough = mix(0.42, 0.88, k); pMetal = mix(0.25, 0.1, k);
    col *= 0.85 + 0.25 * big;
  } else if (mat == 3) { // 木
    vec2 q = ex.x > ex.y ? tx : tx.yx; vec3 d = texD(L_WOOD, q); if (ex.x <= ex.y) { vec2 t = gDx; }
    col = mix(tint, uMean[L_WOOD], 0.35) * d; surf(L_WOOD, q, 1.0);
  } else if (mat == 4) { // 玻璃幕墙
    vec2 p = vec2(1.25, 1.1); vec2 q = (uv + ex) / p; vec2 id = floor(q); vec2 g = (fract(q) - 0.5) * p;
    float fr = max(max(step(p.x * 0.5 - abs(g.x), 0.035), step(p.y * 0.5 - abs(g.y), 0.035)), step(edge, 0.045));
    float r = h21(id + floor(seed * 77.0));
    if (min(ex.x, ex.y) < 0.1 || fr > 0.5) { col = QUAL == 0 ? vec3(0.50, 0.52, 0.53) : vec3(0.30, 0.32, 0.34); pMetal = 0.7; pRough = 0.35; vec2 b = p * 0.5 - abs(g); pN = vec3(b.x < 0.035 ? sign(g.x) * 0.5 : 0.0, b.y < 0.035 ? sign(g.y) * 0.5 : 0.0, 1.0); }
    else { glass(g, vec2(1.2, 1.4), V, r, vec3(0.55, 0.78, 0.80), 0.34); col = gCol; if (dmg > 0.3 && r < dmg * 0.8) { col = vec3(0.015); pMetal = 0.0; pRough = 0.9; } }
  } else if (mat == 5) { // 瓦
    col = mix(tint, uMean[L_TILE], 0.5) * texD(L_TILE, tx); surf(L_TILE, tx, 1.3); col *= 0.75 + 0.45 * big;
  } else { // 抹灰、隔墙
    float k = smoothstep(0.60, 0.68, fbm(tx * 0.9 + 3.0) + 0.25 * dmg);
    col = tint * mix(vec3(1.0), texD(L_PLASTER, tx * 0.55), 0.8); surf(L_PLASTER, tx * 0.55, 0.8);
#if QUAL > 0
    if (k > 0.0) { vec3 n = texN(L_WORN, tx); col = mix(col, texA(L_WORN, tx), k * 0.9); pN.xy = mix(pN.xy, n.xy, k); }
#endif
    if (side) { float s = vn(vec2(tx.x * 2.7, tx.y * 0.25 + 9.0)); col *= 1.0 - 0.34 * smoothstep(0.55, 0.92, s) * smoothstep(-ex.y, ex.y, uv.y); }
    col *= 0.82 + 0.34 * big;
  }
  if (skin == 4) { // 压型钢板
    float k = smoothstep(0.55, 0.72, fbm(tx * 1.1 + 2.0) + 0.2 * dmg); vec3 n = texN(L_SHEET, tx);
    col = mix(tint * texD(L_SHEET, tx), texA(L_RUST, tx) * vec3(0.8, 0.75, 2.2), k * 0.8); pN = vec3(n.xy * 1.2, 1.0); pRough = mix(0.45, 0.85, k); pMetal = 0.3 * (1.0 - k);
  }
  if (skin == 7) { // 焊接箱形截面：分段焊缝、边角加劲、喷码
    float L = max(ex.x, ex.y); vec2 q = ex.x > ex.y ? vec2(uv.x, uv.y) : vec2(uv.y, uv.x); float hw = min(ex.x, ex.y);
    float w1 = abs(mod(q.x + L, 2.4) - 1.2) - 1.2; float seam = smoothstep(0.035, 0.0, abs(w1)); float lip = smoothstep(0.02, 0.0, abs(hw - abs(q.y) - 0.07));
    pN.xy += (ex.x > ex.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) * seam * sign(sin(q.x * 90.0)) * 0.35; col *= 1.0 - 0.28 * seam - 0.3 * lip;
    col = mix(col, texA(L_RUST, tx) * vec3(0.8, 0.75, 2.2), seam * smoothstep(0.35, 0.7, vn(tx * 2.3)) * 0.7);
  }
  if (skin == 8) { // 玻璃钢叶片：光滑胶衣，前缘磨损
    col = tint * (0.92 + 0.12 * big); pN = vec3(0.0, 0.0, 1.0); pRough = 0.32; pMetal = 0.0; col *= 1.0 - 0.25 * smoothstep(0.6, 0.85, vn(vec2(tx.x * 0.9, tx.y * 7.0)));
  }
  if (!cut && (skin == 11 || skin == 16 || skin == 17)) { // 过火，没有窗洞
    if (mat == 2) { // 薄钢板烧过不是黑的：漆掉光，整片锈成橙褐，夹着灰白的氧化皮
      vec3 rs = texA(L_RUST, tx * 0.7) * vec3(0.85, 0.80, 2.0); rs = mix(vec3(dot(rs, vec3(0.4))), rs, 0.55) * 0.72; float a = fbm(tx * vec2(0.30, 0.22) + 21.0), b = vn(tx * vec2(1.7, 0.5) + 3.0);
      col = mix(rs * (0.75 + 0.35 * b), vec3(0.23, 0.215, 0.205), smoothstep(0.50, 0.78, a) * 0.6); col *= 0.62 + 0.5 * big; pN = vec3(texN(L_SHEET, tx).xy * 1.1, 1.0); pRough = 0.9; pMetal = 0.05;
    } else { // 混凝土、砖：烟贴着墙往上舔，越往上越淡；烤过的边上发红发白
      float f = fbm(vec2(tx.x * 0.42, tx.y * 0.17) + 21.0) + 0.16 * vn(vec2(tx.x * 1.9, tx.y * 0.35 + 5.0)) + 0.26 * fbm(tx * vec2(2.1, 1.1) + 3.0) - 0.20, lo = skin == 16 ? 6.0 : skin == 17 ? 17.0 : -20.0; f -= 0.34 * smoothstep(lo + 9.0, lo, tx.y); float k = smoothstep(0.40, 0.70, f), w = smoothstep(0.30, 0.42, f) * (1.0 - k);
      col = mix(col, col * vec3(1.13, 0.99, 0.90), w * 0.8); col = mix(col, vec3(0.034, 0.031, 0.029) + 0.05 * col, k * 0.86); pRough = mix(pRough, 0.96, k);
    }
  }
  if (skin == 12) { // 工业钢窗：小格玻璃，积灰、开裂，碎了不少
    vec2 p = vec2(0.56, 0.62), q = (uv + ex) / p, id = floor(q), g = (fract(q) - 0.5) * p; float r = h21(id + floor(seed * 77.0)), r2 = h21(id * 1.7 + 5.0 + floor(seed * 31.0));
    float my = mod(id.x, 4.0), heavy = (my < 0.5 && g.x < 0.0 || my > 2.5 && g.x > 0.0) ? 0.055 : 0.017; vec2 b = p * 0.5 - abs(g);
    if (min(ex.x, ex.y) < 0.1 || b.x < heavy || b.y < 0.017 || edge < 0.07) { col = mix(vec3(0.095, 0.10, 0.097), texA(L_RUST, tx) * vec3(0.42, 0.42, 1.2), smoothstep(0.4, 0.7, vn(tx * 2.3))); pMetal = 0.2; pRough = 0.8; pN = vec3(b.x < heavy ? sign(g.x) * 0.5 : 0.0, b.y < 0.017 ? sign(g.y) * 0.5 : 0.0, 1.0); }
    else {
      float gone = step(r, 0.30 + 0.35 * vn(id * 0.23 + seed * 9.0) + dmg); float an = atan(g.y, g.x) / 6.2832 * 9.0 + 9.0, ai = floor(an), hr = 0.45 + 0.75 * mix(h21(vec2(mod(ai, 9.0), r * 91.0)), h21(vec2(mod(ai + 1.0, 9.0), r * 91.0)), fract(an)); float shard = step(hr, max(abs(g.x) / p.x, abs(g.y) / p.y) * 2.0) * step(0.62, r2); // 有些碎玻璃还嵌在框里
      if (gone > 0.5 && shard < 0.5) { col = vec3(0.016, 0.017, 0.018); pRough = 1.0; pMetal = 0.0; pN = vec3(0.0, 0.0, 1.0); }
      else { glass(g, vec2(1.2, 1.4), V, r, vec3(0.62, 0.70, 0.66), 0.16); float du = 0.20 + 0.45 * vn(tx * 1.1) + 0.30 * r2 + 0.2 * smoothstep(0.1, -0.4, g.y / p.y); col = mix(gCol * 0.8, vec3(0.135, 0.13, 0.112), clamp(du, 0.0, 0.88)); pMetal *= 0.5; pRough = mix(0.12, 0.8, du); }
    }
  }
  if (skin == 14 && side && ex.y > 0.8) { // 大板外墙加一条带形窗
    float H2 = ex.y * 2.0, y = uv.y + ex.y, y0 = H2 * 0.40, y1 = H2 * 0.40 + min(2.1, H2 * 0.36); float jy = min(abs(y - H2 * 0.20), min(y, H2 - y)), jx = abs(mod(uv.x + ex.x + 1.5, 3.0) - 1.5);
    if (y > y0 && y < y1 && ex.x - abs(uv.x) > 0.16) {
      vec2 p = vec2(0.86, y1 - y0), c = vec2((fract((uv.x + ex.x) / 0.86) - 0.5) * 0.86, y - (y0 + y1) * 0.5); float id = floor((uv.x + ex.x) / 0.86) + (c.y > p.y * 0.18 ? 40.0 : 0.0), r = h21(vec2(id, floor(seed * 99.0))), r2 = h21(vec2(id + 7.0, floor(seed * 51.0))); vec2 b = p * 0.5 - abs(c); vec2 qv = c;
#if QUAL > 0
      qv = c + V.xy * (0.10 / max(0.16, -V.z));
#endif
      if (b.y < 0.05 || b.x < 0.035 || abs(c.y - p.y * 0.18) < 0.02) { col = mix(vec3(0.36, 0.37, 0.35), texA(L_RUST, tx) * vec3(0.8, 0.75, 2.0), smoothstep(0.5, 0.75, vn(tx * 2.1 + seed * 9.0))); pRough = 0.75; pN = vec3(0.0, 0.0, 1.0); }
      else if (r < 0.42) { col = vec3(0.02) + (qv.y > p.y * 0.5 - 0.1 ? 0.05 : 0.0); pRough = 1.0; pN = vec3(0.0, 0.0, 1.0); }
      else { glass(c, vec2(0.75, p.y * 0.5), V, r2, vec3(0.62, 0.70, 0.66), 0.14); col = mix(gCol * 0.7, vec3(0.15, 0.148, 0.13), 0.35 + 0.45 * vn(tx * 1.3)); pMetal *= 0.5; pRough = 0.35; }
    } else {
      if (jy < 0.014 || jx < 0.012) { col *= 0.42; pN.xy = vec2(0.0); } else if (abs(y - y0) < 0.08 && y < y0) { col *= 1.12; pN.y += 0.4; }
      if (y < y0) col *= 1.0 - 0.32 * smoothstep(y0 - 1.6, y0, y) * vn(vec2(tx.x * 6.0, 1.0));
    }
  }
  if (skin == 6 && side) { // 安全网 / 脚手板
    vec2 g = abs(fract(tx * vec2(9.0, 9.0)) - 0.5); col = tint * (0.55 + 0.6 * smoothstep(0.08, 0.3, min(g.x, g.y))) * (0.8 + 0.4 * vn(tx * vec2(0.8, 0.3))); pN = vec3((vn(tx * 1.6) - 0.5) * 0.7, (vn(tx * 1.6 + 9.0) - 0.5) * 0.5, 1.0); pRough = 0.95;
  }
  if (skin == 5 && side && ex.x > 0.9 && ex.y > 0.8) { // 烧空的厂房外墙：大钢窗只剩框，火从窗口往外舔过，上沿一片黑
    float n = max(1.0, floor(ex.x * 2.0 / 3.3)), w = ex.x * 2.0 / n, cell = floor((uv.x + ex.x) / w), r = h21(vec2(cell, floor(seed * 99.0)));
    vec2 hs = vec2(min(1.25, w * 0.36), min(1.15, ex.y * 0.42)), c = vec2((fract((uv.x + ex.x) / w) - 0.5) * w, uv.y - ex.y * 0.10), d = abs(c) - hs;
    float up2 = c.y - hs.y, plume = smoothstep(2.4, 0.0, up2 + 0.9 * vn(tx * 1.3)) * step(-0.3, up2) * smoothstep(0.75, 0.0, d.x - 0.18 * up2), base2 = smoothstep(0.42, 0.72, fbm(vec2(tx.x * 0.4, tx.y * 0.15) + 21.0)) * 0.55;
    float k = clamp(max(plume * (0.55 + 0.45 * r), base2), 0.0, 1.0); col = mix(col, vec3(0.032, 0.029, 0.027) + 0.05 * col, k * 0.9); pRough = mix(pRough, 0.96, k);
    if (abs(c.x) < hs.x + 0.12 && c.y < -hs.y && c.y > -hs.y - 0.12) { col = vec3(0.30, 0.285, 0.26) * (0.7 + 0.5 * big); pN = vec3(0.0, c.y > -hs.y - 0.04 ? 0.7 : 0.0, 1.0); }
    if (max(d.x, d.y) < 0.0) {
      vec2 q = c;
#if QUAL > 0
      q = c + V.xy * (0.24 / max(0.16, -V.z)); // 三七墙，窗洞深
#endif
      vec2 e = abs(q) - hs, g = abs(fract(q / vec2(0.52, 0.46) + 0.5) - 0.5) * vec2(0.52, 0.46); float bent = h21(floor(q / vec2(0.52, 0.46) + 0.5) + cell * 3.0 + floor(seed * 40.0));
      if (max(e.x, e.y) > 0.0) { col *= e.y > 0.0 && q.y > 0.0 ? 0.30 : e.y > 0.0 ? 0.9 : 0.55; pN = vec3(e.x > e.y ? -sign(q.x) : 0.0, e.y >= e.x ? -sign(q.y) : 0.0, 0.35); pRough = 0.95; }
      else if (max(e.x, e.y) > -0.05 || (min(g.x, g.y) < 0.014 && bent > 0.25)) { col = vec3(0.10, 0.062, 0.042); pRough = 0.9; pMetal = 0.1; pN = vec3(0.0, 0.0, 1.0); }
      else { col = vec3(0.011); pRough = 1.0; pN = vec3(0.0, 0.0, 1.0); }
    }
  }
  if (skin == 1 && side && ex.x > 0.9 && ex.y > 0.8) { // 开窗墙面
    float n = max(1.0, floor(ex.x * 2.0 / 1.7)); float w = ex.x * 2.0 / n; float cell = floor((uv.x + ex.x) / w);
    vec2 c = vec2((fract((uv.x + ex.x) / w) - 0.5) * w, uv.y - ex.y * 0.12);
    vec2 hs = vec2(0.52, min(0.68, ex.y * 0.55)); vec2 d = abs(c) - hs;
    float r = h21(vec2(cell, floor(seed * 99.0)));
    bool dead = r < 0.05 + dmg;
    // 窗台与台下的流水痕
    if (abs(c.x) < hs.x + 0.08 && c.y < -hs.y && c.y > -hs.y - 0.09) { col = vec3(0.42, 0.41, 0.38) * (0.8 + 0.4 * big); pN = vec3(0.0, c.y > -hs.y - 0.03 ? 0.7 : 0.0, 1.0); pRough = 0.85; }
    else if (d.x < 0.02 && c.y < -hs.y) col *= 1.0 - 0.35 * smoothstep(-hs.y - 0.8, -hs.y, c.y) * vn(vec2(tx.x * 9.0, 1.0));
    if (max(d.x, d.y) < 0.0) {
      vec2 q = c;
#if QUAL > 0
      q = c + V.xy * (0.13 / max(0.16, -V.z)); // 窗洞退进墙里 13 厘米
#endif
      vec2 e = abs(q) - hs;
      if (max(e.x, e.y) > 0.0) { col *= e.y > 0.0 && q.y > 0.0 ? 0.30 : e.y > 0.0 ? 0.9 : 0.55; pN = vec3(e.x > e.y ? -sign(q.x) : 0.0, e.y >= e.x ? -sign(q.y) : 0.0, 0.35); pRough = 0.95; }
      else if (max(e.x, e.y) > -0.055 || abs(q.x) < 0.028 || abs(q.y - hs.y * 0.45) < 0.024) { col = dead ? vec3(0.07, 0.06, 0.055) : vec3(0.62, 0.62, 0.59); pRough = 0.5; pMetal = 0.0; pN = vec3(0.0, 0.0, 1.0); }
      else if (dead) { col = vec3(0.012); pRough = 1.0; pN = vec3(0.0, 0.0, 1.0); }
      else { glass(q, vec2(w * 0.5, ex.y), V, r, vec3(0.75, 0.85, 0.85), 0.16); col = gCol; }
    }
  }
  if (skin == 3 && side) { // 远景立面
    vec2 p = vec2(2.6, 3.1); vec2 q = (uv + ex) / p; vec2 g = (fract(q) - 0.5) * p; float r = h21(floor(q) + floor(seed * 77.0));
    vec2 d = abs(g - vec2(0.0, 0.15)) - vec2(0.85, 0.72);
    if (q.y > 0.9 || seed > 0.4) { if (max(d.x, d.y) < 0.0) { glass(g, vec2(1.3, 1.5), V, r, vec3(0.7, 0.82, 0.84), 0.22); col = max(d.x, d.y) > -0.07 ? vec3(0.45) : gCol; if (max(d.x, d.y) > -0.07) { pMetal = 0.0; pRough = 0.7; } }
      else if (g.y < -1.35) col *= 0.75; }
  }
  // 棱边倒角：细一圈法线外翻，光照下边缘会亮起来
  if (mat != 4 && mat != 0 && skin != 6 && skin != 13 && skin != 16 && !cut && min(ex.x, ex.y) > 0.06) {
    vec2 b = smoothstep(vec2(0.022), vec2(0.0), ex - abs(uv)) * sign(uv); pN.xy += b * 0.8; col *= 1.0 + 0.10 * max(abs(b.x), abs(b.y));
  }
  // 裂纹：越伤越密，露出内芯
  if (dmg > 0.01) {
    float n1 = abs(vn(uv * 2.3 + seed * 40.0) - 0.5), n2 = abs(vn(uv * 5.1 + seed * 71.0) - 0.5);
    float k = max(smoothstep(0.012 + 0.05 * dmg, 0.0, n1), 0.8 * smoothstep(0.045 * dmg, 0.0, n2));
    float spall = smoothstep(0.62, 0.70, vn(uv * 3.3 + seed * 13.0) * (0.55 + 0.75 * dmg));
    if (mat != 4 && mat != 2 && spall > 0.0) { col = mix(col, texA(L_RUBBLE, tx) * 1.1, spall); pN.xy += texN(L_RUBBLE, tx).xy * spall; }
    col = mix(col, vec3(0.012, 0.010, 0.009), k * clamp(0.35 + dmg, 0.0, 0.95));
    col *= 1.0 - 0.15 * dmg;
  }
  // 落灰与墙根的泥
  float up = smoothstep(0.65, 0.95, vWy.y) * (mat == 4 ? 0.3 : 1.0);
  col = mix(col, vec3(0.26, 0.235, 0.20) * (0.7 + 0.5 * big), up * (0.25 + 0.35 * vn(tx * 1.9)));
  pRough = mix(pRough, 0.95, up * 0.5);
  float foot = 1.0 - smoothstep(0.0, 0.75, vWy.x + 0.35 * vn(tx * 2.1)); if (side) col *= 1.0 - 0.42 * foot;
  if (uStress > 0.001) {
    vec3 hc = heat(vData.z) * (0.75 + 0.5 * clamp(dot(col, vec3(0.6)), 0.0, 1.0));
    hc = mix(hc, vec3(0.9), 0.30 * smoothstep(0.05, 0.0, edge));
    if (vData.z < -0.5) hc = vec3(0.16, 0.17, 0.19);
    col = mix(col, hc, uStress); pRough = mix(pRough, 0.8, uStress); pMetal *= 1.0 - uStress; pEmis = mix(pEmis, hc * 0.35, uStress); pN = mix(pN, vec3(0.0, 0.0, 1.0), uStress * 0.6);
  }
  diffuseColor.rgb = max(col, vec3(0.0));
}
`;

export interface PieceUniforms { uStress: { value: number }; uNight: { value: number } }

export type Surface = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

/** 低画质用便宜的漫反射模型，其余用物理材质；两者共用同一段表面着色 */
export function pieceMaterial(u: PieceUniforms, q: Quality, arc = false): Surface {
  const m = q === 'low' ? new THREE.MeshLambertMaterial({ color: 0xffffff }) : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  m.defines = { ...m.defines, QUAL: q === 'low' ? 0 : q === 'medium' ? 1 : 2 };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, TEX, { uStress: u.uStress, uNight: u.uNight });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}${arc ? ARC_GLSL : ''}`).replace('#include <begin_vertex>', VERT_BODY + (arc ? 'transformed = arcP;' : ''));
    if (arc) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 arcP = arcBend(position); vec3 an_ = arcFlat(normal); vec3 objectNormal = arcBack(vec3(an_.x * arcC.x - an_.z * arcC.y, an_.y, an_.x * arcC.y + an_.z * arcC.x));');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_HEAD}`).replace('#include <color_fragment>', FRAG_BODY)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(pRough, 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(pMetal, 0.0, 1.0);')
      .replace('#include <normal_fragment_maps>', q === 'low' ? '' : 'normal = normalize(vT * pN.x + vB * pN.y + normal * pN.z);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += pEmis;');
  };
  if (arc) m.defines.ARC = 1;
  m.customProgramCacheKey = () => `piece-${q}-${arc}`;
  return m;
}
/** 弧面构件的阴影也要跟着弯，否则会有错位的影子 */
function arcDepth(): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec2 iArc;${ARC_GLSL}`).replace('#include <begin_vertex>', 'vec3 transformed = arcBend(position);'); };
  m.customProgramCacheKey = () => 'arc-depth';
  return m;
}

/** 混凝土、砖的碎块：盒子表面随机取点求凸包，棱角分明 */
function chunkGeometry(seed: number): THREE.BufferGeometry {
  const r = new Rng(seed);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 15; i++) {
    const v = new THREE.Vector3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1));
    const k = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
    pts.push(v.multiplyScalar((0.5 * r.range(0.74, 1)) / k));
  }
  const g = new ConvexGeometry(pts);
  g.deleteAttribute('uv');
  return g;
}

/** 工字钢：长轴为 Y，截面高沿 X、宽沿 Z，外包尺寸 1×1×1 */
function ibeamGeometry(): THREE.BufferGeometry {
  const f = 0.11, w = 0.09;
  const s = new THREE.Shape();
  const P = [[-0.5, -0.5], [-0.5, 0.5], [-0.5 + f, 0.5], [-0.5 + f, w / 2], [0.5 - f, w / 2], [0.5 - f, 0.5], [0.5, 0.5], [0.5, -0.5], [0.5 - f, -0.5], [0.5 - f, -w / 2], [-0.5 + f, -w / 2], [-0.5 + f, -0.5]];
  P.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5).rotateX(-Math.PI / 2);
  g.deleteAttribute('uv');
  return g;
}

function pipeGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  g.deleteAttribute('uv');
  return g;
}

/** 圆盘 / 圆桶：竖轴 */
function discGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 36);
  g.deleteAttribute('uv');
  return g;
}
/** 叶片段：梢部收窄的椭圆截面 */
function bladeGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.4, 0.5, 1, 18);
  g.deleteAttribute('uv');
  return g;
}
/** 弧面用的板：弦向多分几段 */
function arcGeometry(n: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 1, 1, n);
  g.deleteAttribute('uv');
  return g;
}
/** 断口伸出的几根弯钢筋 */
function rebarGeometry(): THREE.BufferGeometry {
  const r = new Rng(77);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const x = r.range(-0.36, 0.36), z = r.range(-0.36, 0.36), e = i % 2 ? 1 : -1;
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(x, 0, z), new THREE.Vector3(x, e * 0.45, z), new THREE.Vector3(x + r.range(-0.12, 0.12), e * 0.62, z + r.range(-0.12, 0.12)), new THREE.Vector3(x + r.range(-0.35, 0.35), e * r.range(0.68, 0.85), z + r.range(-0.35, 0.35))]);
    parts.push(new THREE.TubeGeometry(c, 5, 0.022, 4));
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((q) => q.dispose());
  return g;
}

class Batch {
  mesh: THREE.InstancedMesh;
  arc: THREE.InstancedBufferAttribute | null = null;
  data!: THREE.InstancedBufferAttribute;
  rest!: THREE.InstancedBufferAttribute;
  used = 0;
  constructor(readonly geo: THREE.BufferGeometry, readonly mat: THREE.Material, public cap: number, private scene: THREE.Object3D, private depth: THREE.Material | null = null) {
    this.mesh = this.make(cap);
  }
  private make(cap: number): THREE.InstancedMesh {
    const g = this.geo.clone();
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.data.setUsage(THREE.DynamicDrawUsage);
    this.rest = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    g.setAttribute('iData', this.data);
    g.setAttribute('iRest', this.rest);
    if (this.depth) { this.arc = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2); g.setAttribute('iArc', this.arc); }
    const m = new THREE.InstancedMesh(g, this.mat, cap);
    if (this.depth) m.customDepthMaterial = this.depth;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.count = 0;
    this.scene.add(m);
    return m;
  }
  alloc(): number {
    if (this.used >= this.cap) {
      const old = this.mesh, od = this.data, or = this.rest, oa = this.arc;
      this.cap *= 2;
      this.mesh = this.make(this.cap);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
      (this.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array as Float32Array);
      (this.data.array as Float32Array).set(od.array as Float32Array);
      (this.rest.array as Float32Array).set(or.array as Float32Array);
      if (oa) (this.arc!.array as Float32Array).set(oa.array as Float32Array);
      this.scene.remove(old);
      old.geometry.dispose();
      old.dispose();
    }
    const i = this.used++;
    this.mesh.count = this.used;
    return i;
  }
  dispose(): void { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.dispose(); this.geo.dispose(); }
}

/** 钢构件截面：长条形的画成工字钢或圆管，其余保持板状 */
type Shape = 'ragged' | 'box' | 'ibeam' | 'pipe' | 'lattice' | 'disc' | 'arc' | 'blade' | 'shaped';
function profile(pc: Piece): { shape: Shape; axis: 0 | 1 | 2 } {
  const h = [pc.half.x, pc.half.y, pc.half.z];
  const axis = (h[1] >= h[0] && h[1] >= h[2] ? 1 : h[0] >= h[2] ? 0 : 2) as 0 | 1 | 2;
  const rest = h.filter((_, i) => i !== axis);
  const d = pc.member?.def;
  if (d && !pc.chunk && d.half.x === pc.half.x && d.half.y === pc.half.y && d.half.z === pc.half.z) {
    if (d.cut) return { shape: 'ragged', axis: 1 };
    if (d.arc) return { shape: 'arc', axis: 1 };
    if (d.skin === 'disc') return { shape: 'disc', axis: 1 };
    if (isShaped(d.skin)) return { shape: 'shaped', axis: d.skin === 'slew' || d.skin === 'cab' || d.skin === 'slabs' || d.skin === 'hook' ? 1 : axis };
  }
  if (pc.skin && TRUSS_SKINS.has(pc.skin) && !pc.chunk) return { shape: 'lattice', axis };
  if (pc.skin === 'blade' && !pc.chunk) return { shape: 'blade', axis };
  if (pc.skin === 'plate' && !pc.chunk) return { shape: 'box', axis: 1 };
  const k = pc.member?.def.kind;
  const long = h[axis] > Math.max(...rest) * 2.4 && Math.min(...rest) > Math.max(...rest) * 0.4;
  if (pc.mat !== 'steel' || !long || (k && !['column', 'beam', 'leg', 'brace', 'post', 'truss'].includes(k))) return { shape: 'box', axis: 1 };
  return { shape: k === 'brace' || pc.skin === 'pipe' ? 'pipe' : 'ibeam', axis };
}

interface Slot { batch: Batch; i: number; hx: number; hy: number; hz: number; turn: THREE.Quaternion | null; hidden: boolean; piece: Piece; bar: number }

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
/** 把几何体的 Y 长轴转到构件的局部 X 或 Z */
const TURN: Record<number, THREE.Quaternion> = { 0: new THREE.Quaternion().setFromAxisAngle(Z, -Math.PI / 2), 2: new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2) };

export class PieceRenderer {
  readonly uniforms: PieceUniforms = { uStress: { value: 0 }, uNight: { value: 0 } };
  private mat: Surface;
  private barMat: Surface;
  private box: Batch;
  private ibeam: Batch;
  private pipe: Batch;
  private disc: Batch;
  private lattice: Batch;
  /** 按真实尺寸生成的桁架与塔吊部件，同尺寸共用一批 */
  private shaped = new Map<string, Batch>();
  private blade: Batch;
  private arc: Batch;
  private arcMat: Surface;
  private depth = arcDepth();
  private fine: number;
  private chunks: Batch[];
  private bars: THREE.InstancedMesh;
  private barUsed = 0;
  private slots: (Slot | null)[] = [];
  /** 挂在构件上的装饰件，随构件一起移动 */
  decor: DecorRenderer | null = null;
  /** 本帧是否有位姿变化，用于决定阴影是否重绘 */
  moved = true;

  constructor(private scene: THREE.Object3D, cap: number, q: Quality) {
    this.fine = q === 'low' ? 0.3 : q === 'medium' ? 0.17 : 0.12;
    this.mat = pieceMaterial(this.uniforms, q);
    this.barMat = q === 'low' ? new THREE.MeshLambertMaterial({ color: 0x5a3a28 }) : new THREE.MeshStandardMaterial({ color: 0x5a3a28, roughness: 0.75, metalness: 0.4 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.deleteAttribute('uv');
    this.box = new Batch(box, this.mat, cap, scene);
    this.ibeam = new Batch(ibeamGeometry(), this.mat, 160, scene);
    this.pipe = new Batch(pipeGeometry(), this.mat, 64, scene);
    this.disc = new Batch(discGeometry(), this.mat, 16, scene);
    this.lattice = new Batch(unitTruss(), this.mat, 32, scene);
    this.blade = new Batch(bladeGeometry(), this.mat, 12, scene);
    this.arcMat = pieceMaterial(this.uniforms, q, true);
    this.arc = new Batch(arcGeometry(q === 'low' ? 3 : 6), this.arcMat, 64, scene, this.depth);
    this.chunks = [11, 23, 37].map((k) => new Batch(chunkGeometry(k), this.mat, 260, scene));
    this.bars = new THREE.InstancedMesh(rebarGeometry(), this.barMat, q === 'low' ? 0 : q === 'medium' ? 90 : 220);
    this.bars.count = 0;
    this.bars.frustumCulled = false;
    this.bars.castShadow = true;
    scene.add(this.bars);
  }

  private shapedBatch(skin: string, hx: number, hy: number, hz: number): Batch {
    const key = [skin, ...[hx, hy, hz].map((v) => v.toFixed(2))].join();
    let b = this.shaped.get(key);
    if (!b) this.shaped.set(key, (b = new Batch(shapedGeometry(skin, hx, hy, hz), this.mat, 4, this.scene)));
    return b;
  }

  /** 断口几何：同尺寸、同断边的共用三种花样 */
  private raggedBatch(pc: Piece): Batch {
    const d = pc.member!.def, h = pc.half, arc = d.arc, thinX = !!arc || h.x < h.z, w = (thinX ? h.z : h.x) * 2, t = (thinX ? h.x : h.z) * 2, seed = pc.id % 3;
    const key = ['cut', d.cut, seed, thinX, arc ? arc.r.toFixed(2) : 0, ...[w, h.y * 2, t].map((v) => v.toFixed(2))].join();
    let b = this.shaped.get(key);
    if (!b) {
      const g = raggedPanel(w, h.y * 2, t, d.cut!, seed * 17 + d.cut!, arc?.r ?? 0, this.fine);
      if (thinX && !arc) g.rotateY(-Math.PI / 2); // 宽从 X 转到 +Z
      this.shaped.set(key, (b = new Batch(g, this.mat, 4, this.scene)));
    }
    return b;
  }

  has(id: number): boolean { return this.slots[id] !== undefined; }

  add(pc: Piece, p: V3, q: Q4): void {
    if (pc.skin === 'ball' || pc.skin === 'vehicle' || pc.skin === 'item') { this.slots[pc.id] = null; return; }
    const pf = profile(pc);
    let hx = pc.half.x * 2, hy = pc.half.y * 2, hz = pc.half.z * 2;
    const turn = pf.axis === 1 ? null : TURN[pf.axis];
    if (pf.axis === 0) [hx, hy] = [hy, hx];
    else if (pf.axis === 2) [hy, hz] = [hz, hy];
    const rag = pf.shape === 'ragged', raw = pf.shape === 'shaped' || rag;
    const batch = rag ? this.raggedBatch(pc) : raw ? this.shapedBatch(pc.member!.def.skin!, hx, hy, hz) : pf.shape === 'arc' ? this.arc : pf.shape === 'disc' ? this.disc : pf.shape === 'lattice' ? this.lattice : pf.shape === 'blade' ? this.blade : pf.shape === 'ibeam' ? this.ibeam : pf.shape === 'pipe' ? this.pipe : pc.chunk ? this.chunks[pc.id % 3] : this.box;
    if (raw) hx = hy = hz = 1;
    const i = batch.alloc();
    let bar = -1;
    if (pc.chunk && pc.mat === 'concrete' && Math.max(hx, hy, hz) > 0.4 && this.barUsed < this.bars.instanceMatrix.count) { bar = this.barUsed++; this.bars.count = this.barUsed; }
    this.slots[pc.id] = { batch, i, hx, hy, hz, turn, hidden: false, piece: pc, bar };
    _c.setHex(pc.tint ?? MATERIALS[pc.mat].color);
    batch.mesh.setColorAt(i, _c);
    batch.mesh.instanceColor!.needsUpdate = true;
    const skin = pc.chunk && pc.mat !== 'steel' ? 9 : pc.skin ? SKIN_INDEX[pc.skin] ?? 0 : 0;
    batch.data.setXYZW(i, MAT_INDEX[pc.mat] + skin * 10, 0, -1, pc.seed);
    batch.data.needsUpdate = true;
    // 贴图坐标原点：构件出现时的位置换算到自身坐标轴，相邻构件因此连续
    _q.set(q.x, q.y, q.z, q.w);
    if (turn) _q.multiply(turn);
    const inv = _q.clone().invert();
    _v.set(p.x, p.y, p.z).applyQuaternion(inv);
    // 瓦片、压型板的纹路顺着坡向
    const ax = Math.abs(new THREE.Vector3(1, 0, 0).applyQuaternion(_q).y), az = Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(_q).y);
    batch.rest.setXYZW(i, _v.x, _v.y, _v.z, rag ? (pc.member!.def.arc || pc.half.x < pc.half.z ? 4 : 3) : raw ? 2 : (pc.mat === 'tile' || pc.skin === 'sheet') && ax > az + 0.05 ? 1 : 0);
    const arc = pc.member?.def.arc;
    if (rag && arc) batch.rest.setXYZW(i, 0, p.y, arc.u, 4);
    if (pf.shape === 'arc' && arc) { batch.arc!.setXY(i, arc.r, arc.slope); batch.arc!.needsUpdate = true; batch.rest.setXYZW(i, 0, p.y, arc.u, 0); }
    batch.rest.needsUpdate = true;
  }

  setPose(id: number, p: V3, q: Q4, scale = 1): void {
    const s = this.slots[id];
    if (!s) return;
    this.decor?.pose(id, p, q);
    _q.set(q.x, q.y, q.z, q.w);
    if (s.turn) _q.multiply(s.turn);
    _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(s.hx * scale, s.hy * scale, s.hz * scale));
    s.batch.mesh.setMatrixAt(s.i, _m);
    s.batch.mesh.instanceMatrix.needsUpdate = true;
    if (s.bar >= 0) { this.bars.setMatrixAt(s.bar, _m); this.bars.instanceMatrix.needsUpdate = true; }
    s.hidden = scale <= 0;
    this.moved = true;
  }

  hide(id: number): void {
    const s = this.slots[id];
    if (!s || s.hidden) return;
    this.decor?.hide(id);
    _m.makeScale(0, 0, 0);
    s.batch.mesh.setMatrixAt(s.i, _m);
    s.batch.mesh.instanceMatrix.needsUpdate = true;
    if (s.bar >= 0) { this.bars.setMatrixAt(s.bar, _m); this.bars.instanceMatrix.needsUpdate = true; }
    s.hidden = true;
    this.moved = true;
  }

  isHidden(id: number): boolean { return this.slots[id]?.hidden ?? true; }

  /** 同步损伤与受力色 */
  refreshData(): void {
    for (const s of this.slots) {
      if (!s || s.hidden) continue;
      const m = s.piece.member;
      if (!m) continue;
      const a = s.batch.data.array as Float32Array;
      const o = s.i * 4;
      let dent = 0;
      for (const d of m.dents) dent = Math.max(dent, d.d);
      const dmg = Math.min(1, Math.max(1 - m.integrity, dent * 0.8));
      const ut = m.state === 'attached' ? m.util : -1;
      if (Math.abs(a[o + 1] - dmg) > 0.004 || Math.abs(a[o + 2] - ut) > 0.004) {
        a[o + 1] = dmg; a[o + 2] = ut;
        s.batch.data.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const b of [this.box, this.ibeam, this.pipe, this.disc, this.lattice, this.blade, this.arc, ...this.shaped.values(), ...this.chunks]) b.dispose();
    this.arcMat.dispose();
    this.depth.dispose();
    this.scene.remove(this.bars);
    this.bars.geometry.dispose();
    this.bars.dispose();
    this.barMat.dispose();
    this.mat.dispose();
  }
}
