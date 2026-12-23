import * as THREE from 'three';
import { MATERIALS, type MatId } from '../core/materials';
import type { Q4, V3 } from '../core/math';
import type { Piece } from '../sim/simulation';

const MAT_INDEX: Record<MatId, number> = { brick: 0, concrete: 1, steel: 2, wood: 3, glass: 4, tile: 5, panel: 6 };
const SKIN_INDEX: Record<string, number> = { window: 1, curtain: 2 };

/**
 * 所有构件与碎块共用一套材质：一次绘制画完整栋楼。
 * 砖缝、木纹、窗户、裂纹、受力色都在着色器里按局部坐标算出，不需要贴图文件。
 */
const VERT_HEAD = /* glsl */ `
attribute vec4 iData;
varying vec3 vL; varying vec3 vHalf; varying vec3 vNo; varying vec4 vData;
`;
const VERT_BODY = /* glsl */ `
#include <begin_vertex>
vec3 iSc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
vL = position * iSc; vHalf = iSc * 0.5; vNo = normal; vData = iData;
`;
const FRAG_HEAD = /* glsl */ `
varying vec3 vL; varying vec3 vHalf; varying vec3 vNo; varying vec4 vData;
uniform float uStress; uniform float uNight;
float h21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float h31(vec3 p){ return h21(p.xy + p.z * 17.13); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
vec3 heat(float u){
  vec3 a = vec3(0.16,0.36,0.62), b = vec3(0.20,0.66,0.52), c = vec3(0.96,0.80,0.24), d = vec3(0.93,0.36,0.16), e = vec3(0.80,0.06,0.12);
  if (u < 0.25) return mix(a, b, u / 0.25);
  if (u < 0.55) return mix(b, c, (u - 0.25) / 0.3);
  if (u < 0.85) return mix(c, d, (u - 0.55) / 0.3);
  return mix(d, e, clamp((u - 0.85) / 0.25, 0.0, 1.0));
}
`;
const FRAG_BODY = /* glsl */ `
#include <color_fragment>
{
  vec3 an = abs(vNo);
  vec2 uv, ex;
  if (an.x > an.y && an.x > an.z) { uv = vL.zy; ex = vHalf.zy; }
  else if (an.y > an.z) { uv = vL.xz; ex = vHalf.xz; }
  else { uv = vL.xy; ex = vHalf.xy; }
  float code = vData.x; float skin = floor(code / 10.0 + 0.01); float mat = floor(code - skin * 10.0 + 0.5);
  float seed = vData.w;
  vec3 col = diffuseColor.rgb;
  // 体素颗粒感
  vec3 cell = floor(vL / 0.125 + 0.5);
  float grain = h31(cell + floor(seed * 91.0));
  bool side = an.y < 0.6;
  if (mat < 0.5) { // 砖
    float row = floor(uv.y / 0.13); float bx = uv.x / 0.38 + mod(row, 2.0) * 0.5;
    vec2 f = vec2(fract(bx) * 0.38, fract(uv.y / 0.13) * 0.13);
    float m = step(f.x, 0.022) + step(f.y, 0.020);
    col *= 0.86 + 0.26 * h21(vec2(floor(bx), row) + floor(seed * 50.0));
    col = mix(col, vec3(0.80, 0.74, 0.66), clamp(m, 0.0, 1.0) * 0.55);
  } else if (mat < 1.5) { // 混凝土
    col *= 0.93 + 0.12 * grain;
    vec2 g = abs(fract(uv / 1.5 + 0.5) - 0.5) * 1.5;
    col *= 1.0 - 0.10 * step(min(g.x, g.y), 0.02);
  } else if (mat < 2.5) { // 型钢：翼缘 + 腹板
    float s = min(ex.x, ex.y); float t = ex.x < ex.y ? abs(uv.x) : abs(uv.y);
    if (s < 0.6) col *= t < s * 0.62 ? 0.78 : 1.08;
    else { vec2 g = abs(fract(uv / 1.0 + 0.5) - 0.5); col *= 1.0 - 0.18 * step(min(g.x, g.y), 0.02); }
    col *= 0.96 + 0.08 * grain;
  } else if (mat < 3.5) { // 木
    float a = ex.x > ex.y ? uv.y : uv.x; float b = ex.x > ex.y ? uv.x : uv.y;
    col *= 0.88 + 0.20 * h21(vec2(floor(a / 0.11), floor(b / 0.9)));
    col *= 1.0 - 0.18 * step(fract(a / 0.11), 0.10);
  } else if (mat < 4.5) { // 玻璃幕墙
    vec2 p = vec2(1.25, 1.1); vec2 q = (uv + ex) / p; vec2 g = fract(q) * p; vec2 id = floor(q);
    float fr = step(min(g.x, g.y), 0.06) + step(ex.x - abs(uv.x), 0.05) + step(ex.y - abs(uv.y), 0.05);
    float r = h21(id + floor(seed * 77.0));
    vec3 gl = mix(vec3(0.20, 0.42, 0.52), vec3(0.62, 0.84, 0.90), clamp(0.25 + 0.5 * (uv.y / (ex.y + 0.01)) + (r - 0.5) * 0.5, 0.0, 1.0));
    gl = mix(gl, vec3(1.0, 0.82, 0.48), step(0.80, r) * (0.25 + 0.6 * uNight));
    col = mix(gl, vec3(0.88, 0.90, 0.90), clamp(fr, 0.0, 1.0));
  } else if (mat < 5.5) { // 瓦
    float row = floor(uv.y / 0.24); col *= 0.86 + 0.22 * h21(vec2(floor(uv.x / 0.3 + mod(row, 2.0) * 0.5), row));
    col *= 1.0 - 0.28 * step(fract(uv.y / 0.24), 0.14);
  } else { // 轻质板
    col *= 1.0 - 0.10 * step(fract(uv.x / 0.3), 0.08);
    col *= 0.96 + 0.07 * grain;
  }
  if (skin > 0.5 && skin < 1.5 && side && ex.x > 0.9 && ex.y > 0.8) { // 开窗墙面
    float n = max(1.0, floor(ex.x * 2.0 / 1.7)); float w = ex.x * 2.0 / n;
    float cx = (fract((uv.x + ex.x) / w) - 0.5) * w; float cy = uv.y - ex.y * 0.12;
    vec2 d = abs(vec2(cx, cy)) - vec2(0.48, min(0.62, ex.y * 0.55));
    float r = h21(vec2(floor((uv.x + ex.x) / w), floor(seed * 99.0)));
    if (max(d.x, d.y) < 0.09) col = vec3(0.93, 0.92, 0.88);
    if (max(d.x, d.y) < 0.0) {
      vec3 g = mix(vec3(0.18, 0.27, 0.34), vec3(0.45, 0.62, 0.70), clamp(cy * 0.6 + 0.4, 0.0, 1.0));
      g = mix(g, vec3(1.0, 0.80, 0.45), step(0.62, r) * (0.15 + 0.75 * uNight));
      if (abs(cx) < 0.025 || abs(cy - 0.12) < 0.022) g = vec3(0.90);
      col = g;
    }
  }
  if (skin > 2.5 && side) { // 远景立面：低对比的窗带，少量亮灯
    vec2 p = vec2(2.3, 3.1); vec2 q = vec2((uv.x + ex.x) / p.x, (uv.y + ex.y) / p.y); vec2 f = fract(q); vec2 id = floor(q);
    float w = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.78);
    float r = h21(id + floor(seed * 77.0));
    vec3 g = mix(col * 0.62 + vec3(0.02, 0.05, 0.08), vec3(1.0, 0.82, 0.5), step(0.86, r) * uNight * 0.85);
    col = mix(col, g, w);
  }
  // 棱边提亮，让构件轮廓清楚
  float e = min(ex.x - abs(uv.x), ex.y - abs(uv.y));
  if (min(ex.x, ex.y) > 0.05) col *= 1.0 + 0.12 * smoothstep(0.045, 0.0, e);
  // 裂纹
  float dmg = vData.y;
  if (dmg > 0.01) {
    float n1 = abs(vn(uv * 2.3 + seed * 40.0) - 0.5), n2 = abs(vn(uv * 5.1 + seed * 71.0) - 0.5);
    float k = max(smoothstep(0.012 + 0.055 * dmg, 0.0, n1), 0.8 * smoothstep(0.05 * dmg, 0.0, n2));
    col = mix(col, vec3(0.10, 0.08, 0.07), k * clamp(0.35 + dmg, 0.0, 0.95));
    col *= 1.0 - 0.18 * dmg;
  }
  if (uStress > 0.001) {
    vec3 hc = heat(vData.z) * (0.88 + 0.12 * dot(col, vec3(0.333)) * 2.0);
    hc = mix(hc, vec3(1.0), 0.35 * smoothstep(0.05, 0.0, e));
    if (vData.z < -0.5) hc = vec3(0.45, 0.47, 0.50);
    col = mix(col, hc, uStress);
  }
  diffuseColor.rgb = col;
}
`;

export interface PieceUniforms { uStress: { value: number }; uNight: { value: number } }

export function pieceMaterial(u: PieceUniforms): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.onBeforeCompile = (s) => {
    s.uniforms.uStress = u.uStress;
    s.uniforms.uNight = u.uNight;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', VERT_BODY);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_HEAD}`).replace('#include <color_fragment>', FRAG_BODY);
  };
  return m;
}

/** 不规则碎块：八个角随机内收的盒子 */
function chunkGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const p = g.getAttribute('position');
  const j = [0.86, 0.62, 0.95, 0.7, 0.78, 0.98, 0.66, 0.9];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const c = (x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0);
    p.setXYZ(i, x * j[c], y * j[(c + 3) % 8], z * j[(c + 5) % 8]);
  }
  g.computeVertexNormals();
  return g;
}

class Batch {
  mesh: THREE.InstancedMesh;
  data: THREE.InstancedBufferAttribute;
  used = 0;
  constructor(readonly geo: THREE.BufferGeometry, readonly mat: THREE.Material, public cap: number, private scene: THREE.Object3D) {
    [this.mesh, this.data] = this.make(cap);
  }
  private make(cap: number): [THREE.InstancedMesh, THREE.InstancedBufferAttribute] {
    const g = this.geo.clone();
    const d = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    d.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iData', d);
    const m = new THREE.InstancedMesh(g, this.mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.count = 0;
    this.scene.add(m);
    return [m, d];
  }
  alloc(): number {
    if (this.used >= this.cap) {
      const old = this.mesh, od = this.data;
      this.cap *= 2;
      [this.mesh, this.data] = this.make(this.cap);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
      (this.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array as Float32Array);
      (this.data.array as Float32Array).set(od.array as Float32Array);
      this.scene.remove(old);
      old.geometry.dispose();
      old.dispose();
    }
    const i = this.used++;
    this.mesh.count = this.used;
    return i;
  }
  dispose(): void { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.dispose(); }
}

interface Slot { batch: Batch; i: number; hx: number; hy: number; hz: number; hidden: boolean; piece: Piece }

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

export class PieceRenderer {
  readonly uniforms: PieceUniforms = { uStress: { value: 0 }, uNight: { value: 0 } };
  private mat = pieceMaterial(this.uniforms);
  private box: Batch;
  private chunk: Batch;
  private slots: (Slot | null)[] = [];
  /** 本帧是否有位姿变化，用于决定阴影是否重绘 */
  moved = true;

  constructor(private scene: THREE.Object3D, cap = 900) {
    this.box = new Batch(new THREE.BoxGeometry(1, 1, 1), this.mat, cap, this.scene);
    this.chunk = new Batch(chunkGeometry(), this.mat, 700, this.scene);
  }

  has(id: number): boolean { return this.slots[id] !== undefined; }

  add(pc: Piece): void {
    if (pc.skin === 'ball' || pc.skin === 'vehicle' || pc.skin === 'item') { this.slots[pc.id] = null; return; }
    const batch = pc.chunk ? this.chunk : this.box;
    const i = batch.alloc();
    this.slots[pc.id] = { batch, i, hx: pc.half.x * 2, hy: pc.half.y * 2, hz: pc.half.z * 2, hidden: false, piece: pc };
    _c.setHex(pc.tint ?? MATERIALS[pc.mat].color);
    batch.mesh.setColorAt(i, _c);
    batch.mesh.instanceColor!.needsUpdate = true;
    const skin = pc.skin ? SKIN_INDEX[pc.skin] ?? 0 : 0;
    batch.data.setXYZW(i, MAT_INDEX[pc.mat] + skin * 10, 0, -1, pc.seed);
    batch.data.needsUpdate = true;
  }

  setPose(id: number, p: V3, q: Q4, scale = 1): void {
    const s = this.slots[id];
    if (!s) return;
    _m.compose(_p.set(p.x, p.y, p.z), _q.set(q.x, q.y, q.z, q.w), _s.set(s.hx * scale, s.hy * scale, s.hz * scale));
    s.batch.mesh.setMatrixAt(s.i, _m);
    s.batch.mesh.instanceMatrix.needsUpdate = true;
    s.hidden = scale <= 0;
    this.moved = true;
  }

  hide(id: number): void {
    const s = this.slots[id];
    if (!s || s.hidden) return;
    _m.makeScale(0, 0, 0);
    s.batch.mesh.setMatrixAt(s.i, _m);
    s.batch.mesh.instanceMatrix.needsUpdate = true;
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

  dispose(): void { this.box.dispose(); this.chunk.dispose(); this.mat.dispose(); }
}
