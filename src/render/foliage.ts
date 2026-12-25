import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/math';
import { matQuality, propMat } from './mats';

/** 缩小的贴图会把叶片的透明度平均掉，远处的树就只剩树干：按缩小级数补回来 */
const LEAF_ALPHA = `#include <map_fragment>
#ifdef USE_MAP
  { vec2 px = vMapUv * 256.0; float ml = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))))); diffuseColor.a *= 1.0 + ml * 0.38; }
#endif`;
const keepLeaves = (s: { fragmentShader: string }): void => {
  s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', LEAF_ALPHA).replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
};

/** 一簇树叶 / 一丛草的贴图，画布生成 */
function leafTexture(kind: 'leaf' | 'needle' | 'grass'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = new Rng(kind.length * 31);
  if (kind === 'grass') {
    for (let i = 0; i < 70; i++) {
      const x = r.range(20, 236), h = r.range(90, 240), b = r.range(-40, 40);
      g.strokeStyle = `hsl(${r.range(48, 88)} ${r.range(24, 42)}% ${r.range(30, 58)}%)`;
      g.lineWidth = r.range(2, 5);
      g.beginPath(); g.moveTo(x, 256); g.quadraticCurveTo(x + b * 0.2, 256 - h * 0.6, x + b, 256 - h); g.stroke();
    }
  } else {
    for (let i = 0; i < (kind === 'leaf' ? 150 : 210); i++) {
      const a = r.range(0, 6.283), d = Math.sqrt(r.next()) * 112;
      const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d;
      const l = 34 + (1 - y / 256) * 22 + r.range(-9, 9);
      g.save(); g.translate(x, y); g.rotate(r.range(0, 6.283));
      g.fillStyle = `hsl(${r.range(72, 104)} ${r.range(24, 44)}% ${l}%)`;
      g.beginPath();
      if (kind === 'leaf') { g.ellipse(0, 0, r.range(8, 14), r.range(4, 7), 0, 0, 6.3); g.fill(); g.strokeStyle = 'rgba(30,40,12,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-10, 0); g.lineTo(10, 0); g.stroke(); } else { g.ellipse(0, 0, r.range(12, 20), 1.7, 0, 0, 6.3); g.fill(); }
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** 树冠：许多朝外的叶片面，法线按冠心向外，受光柔和 */
function crown(seed: number, tall: boolean, cards: number): THREE.BufferGeometry {
  const r = new Rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const blobs = Array.from({ length: tall ? 5 : 6 }, (_, i) => tall
    ? { c: new THREE.Vector3(r.range(-0.15, 0.15), 1.6 + i * 1.05, r.range(-0.15, 0.15)), s: 1.5 - i * 0.27 }
    : { c: new THREE.Vector3(r.range(-1.1, 1.1), r.range(2.6, 4.3), r.range(-1.1, 1.1)), s: r.range(1.0, 1.5) });
  const mid = new THREE.Vector3(0, tall ? 3.2 : 3.2, 0);
  for (let i = 0; i < cards; i++) {
    const b = blobs[i % blobs.length];
    const d = new THREE.Vector3(r.range(-1, 1), r.range(-0.8, 1), r.range(-1, 1)).normalize();
    const p = b.c.clone().addScaledVector(d, b.s * r.range(0.55, 0.95));
    const sz = r.range(0.95, 1.55) * (tall ? 0.85 : 1);
    const q = new THREE.PlaneGeometry(sz, sz);
    q.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().add(new THREE.Vector3(r.range(-0.6, 0.6), r.range(-0.4, 0.6), r.range(-0.6, 0.6))).normalize()));
    q.translate(p.x, p.y, p.z);
    const n = q.getAttribute('normal'), pos = q.getAttribute('position');
    for (let k = 0; k < 4; k++) { const v = new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)).sub(mid).normalize().add(new THREE.Vector3(0, 0.35, 0)).normalize(); n.setXYZ(k, v.x, v.y, v.z); }
    parts.push(q);
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((x) => x.dispose());
  return g;
}

function trunk(seed: number, tall: boolean): THREE.BufferGeometry {
  const r = new Rng(seed + 5);
  const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.09, 0.2, tall ? 5 : 3, 7).translate(0, tall ? 2.5 : 1.5, 0)];
  if (!tall) for (let i = 0; i < 4; i++) {
    const a = r.range(0, 6.283);
    parts.push(new THREE.CylinderGeometry(0.035, 0.08, 1.9, 5).translate(0, 0.95, 0).rotateZ(r.range(0.4, 0.8)).rotateY(a).translate(0, r.range(1.6, 2.5), 0));
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((x) => x.dispose());
  return g;
}

export interface Spot { x: number; z: number; s: number }

export function plantTrees(spots: Spot[], color: number, tall: boolean, rng: Rng): THREE.Group {
  const g = new THREE.Group();
  const low = matQuality() === 'low';
  const map = leafTexture(tall ? 'needle' : 'leaf');
  const leaf = low ? new THREE.MeshLambertMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, envMapIntensity: 0.8 });
  // 双面叶片不翻法线，避免背面发黑
  leaf.onBeforeCompile = keepLeaves;
  leaf.customProgramCacheKey = () => 'leaf';
  const bark = propMat(0x5d4a38, { tex: 'wood', rough: 0.95 });
  const V = low ? 2 : 3;
  const m = new THREE.Matrix4(), c = new THREE.Color();
  for (let v = 0; v < V; v++) {
    const mine = spots.filter((_, i) => i % V === v);
    if (!mine.length) continue;
    const cr = new THREE.InstancedMesh(crown(100 + v * 17, tall, low ? 34 : 84), leaf, mine.length);
    const tr = new THREE.InstancedMesh(trunk(100 + v * 17, tall), bark, mine.length);
    mine.forEach((o, i) => {
      m.compose(new THREE.Vector3(o.x, 0, o.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.range(0, 6.283)), new THREE.Vector3(o.s * rng.range(0.9, 1.1), o.s * rng.range(0.9, 1.25), o.s * rng.range(0.9, 1.1)));
      cr.setMatrixAt(i, m); tr.setMatrixAt(i, m);
      cr.setColorAt(i, c.setHex(color).offsetHSL(rng.range(-0.03, 0.03), rng.range(-0.08, 0.08), rng.range(-0.06, 0.06)));
    });
    cr.castShadow = tr.castShadow = cr.receiveShadow = true;
    g.add(cr, tr);
  }
  return g;
}

export function plantGrass(spots: Spot[], color: number, rng: Rng): THREE.InstancedMesh {
  const quads = [0, 1.05, 2.1].map((a) => new THREE.PlaneGeometry(1, 0.62).translate(0, 0.29, 0).rotateY(a));
  const geo = mergeGeometries(quads)!;
  const n = geo.getAttribute('normal');
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  const map = leafTexture('grass');
  const mat = matQuality() === 'low' ? new THREE.MeshLambertMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.95 });
  mat.onBeforeCompile = keepLeaves;
  mat.customProgramCacheKey = () => 'leaf';
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  im.count = spots.length;
  const m = new THREE.Matrix4(), c = new THREE.Color();
  spots.forEach((o, i) => {
    im.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, 0, o.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.range(0, 6.283)), new THREE.Vector3(o.s, o.s * rng.range(0.7, 1.3), o.s)));
    im.setColorAt(i, c.setHex(color).offsetHSL(rng.range(-0.02, 0.02), rng.range(-0.05, 0.05), rng.range(-0.08, 0.08)));
  });
  im.receiveShadow = true;
  return im;
}

/** 远处的林带：几圈带树影轮廓的立面，遮住空荡荡的地平线。town：城里只留最远一圈，近处的林带会横在街上 */
export function treeLine(color: number, tall: boolean, rng: Rng, R = 14, town = false, /** 海边：岸壁以东不长树 */ east = Infinity): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 620; i++) {
    const x = rng.range(0, 2048), big = 0.45 + 0.55 * Math.abs(Math.sin(x * 0.011) * Math.cos(x * 0.0043 + 1));
    const h = rng.range(34, 104) * big, w = h * (tall ? rng.range(0.28, 0.42) : rng.range(0.55, 0.95));
    const l = rng.range(15, 34);
    for (const dx of [-2048, 0, 2048]) {
      if (x + dx < -80 || x + dx > 2128) continue;
      for (let k = 0; k < 16; k++) { // 一棵树由十几团叶影堆成，顶亮底暗
        const t = rng.next(), y = 128 - h * (0.18 + 0.82 * t), sp = tall ? 1 - t * 0.9 : Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12));
        g.fillStyle = `hsl(${rng.range(66, 98)} ${rng.range(18, 32)}% ${l + t * 13}%)`;
        g.beginPath(); g.ellipse(x + dx + rng.range(-0.5, 0.5) * w * sp, y, w * 0.17, h * 0.085, rng.range(0, 3), 0, 6.3); g.fill();
      }
      g.fillStyle = `hsl(80 22% ${l * 0.75}%)`;
      g.fillRect(x + dx - w * 0.5, 128 - h * 0.22, w, h * 0.22);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  // 一段段林带，不围成整圆：半径随方位起伏，隔几段留个豁口
  const base = Math.max(150, R + 104), parts = [[base, 11, 3, 0], [base + 65, 14, 4, 0.37], [base + 180, 18, 5, 0.71]].slice(town ? 2 : 0).map(([r, h, rep, off], k) => {
    const N = 96, q = new THREE.CylinderGeometry(r, r, h, N, 1, true).translate(0, h / 2 - 0.4, 0), uv = q.getAttribute('uv'), n = q.getAttribute('normal'), p = q.getAttribute('position'), idx = q.getIndex()!, keep: number[] = [];
    const wave = (a: number): number => 1 + 0.13 * Math.sin(a * 2 + k * 2.1 + 0.6) + 0.07 * Math.sin(a * 5 + k * 1.3) + 0.03 * Math.sin(a * 11 + k);
    const lush = (c: number): number => Math.sin((c / N) * Math.PI * 6 + k * 1.9 + 1) + 0.8 * Math.sin((c / N) * Math.PI * 14 + k * 4.2) + 0.35;
    for (let i = 0; i < uv.count; i++) {
      const f = wave(Math.atan2(p.getZ(i), p.getX(i))), y = Math.min(1, Math.max(0.12, lush(i % (N + 1)) / 0.7)); // 林带两头渐矮，不留刀切的断面
      p.setXYZ(i, p.getX(i) * f, p.getY(i) * y, p.getZ(i) * f);
      uv.setX(i, uv.getX(i) * rep + off); n.setXYZ(i, n.getX(i) * -0.35, 0.94, n.getZ(i) * -0.35);
    }
    for (let i = 0; i < N; i++) { if (Math.max(p.getX(i), p.getX(i + 1)) > east - 6) continue; if (lush(i) > 0 || lush(i + 1) > 0) for (let j = 0; j < 6; j++) keep.push(idx.getX(i * 6 + j)); }
    // 人在圈里往外看，内侧要算正面，否则双面材质会把法线翻到朝下，林带一片漆黑
    for (let i = 0; i < keep.length; i += 3) [keep[i + 1], keep[i + 2]] = [keep[i + 2], keep[i + 1]];
    q.setIndex(keep);
    return q;
  });
  const geo = mergeGeometries(parts)!;
  parts.forEach((x) => x.dispose());
  const o = { map: t, color, alphaTest: 0.5, side: THREE.DoubleSide };
  const m = new THREE.Mesh(geo, matQuality() === 'low' ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial({ ...o, roughness: 1 }));
  m.frustumCulled = false;
  return m;
}
