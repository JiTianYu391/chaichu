import * as THREE from 'three';
import { Rng } from '../core/math';
import type { LevelDef } from '../levels';
import { type PieceUniforms, pieceMaterial } from './pieces';

export interface Mood {
  top: number; horizon: number; sun: number; sunPower: number; dir: [number, number, number];
  hemiSky: number; hemiGround: number; hemi: number; fogNear: number; fogFar: number; night: number;
}
export const MOODS: Record<LevelDef['time'], Mood> = {
  morning: { top: 0x5fa8d8, horizon: 0xf4e4c8, sun: 0xfff0d2, sunPower: 2.7, dir: [-0.55, 0.8, 0.5], hemiSky: 0xd4e8f5, hemiGround: 0x9c8b6e, hemi: 1.15, fogNear: 60, fogFar: 230, night: 0 },
  noon: { top: 0x3f8fd2, horizon: 0xd9edf4, sun: 0xffffff, sunPower: 2.9, dir: [0.4, 1, 0.45], hemiSky: 0xdceefa, hemiGround: 0xa39a84, hemi: 1.2, fogNear: 70, fogFar: 250, night: 0 },
  dusk: { top: 0x5a6fae, horizon: 0xffc08a, sun: 0xffc58a, sunPower: 3.6, dir: [-0.6, 0.62, 0.7], hemiSky: 0xe2dcf4, hemiGround: 0xc09a80, hemi: 1.95, fogNear: 60, fogFar: 240, night: 0.7 },
  overcast: { top: 0x8497a3, horizon: 0xd8dddc, sun: 0xf0f2ee, sunPower: 1.7, dir: [0.35, 1, 0.5], hemiSky: 0xdfe6ea, hemiGround: 0x8d8c7e, hemi: 1.5, fogNear: 45, fogFar: 190, night: 0.25 },
};

const GROUND: Record<LevelDef['theme'], { base: number; pad: number; tree: number }> = {
  village: { base: 0x8fae62, pad: 0xc7ab7c, tree: 0x5c8f4a },
  lot: { base: 0xa9a48f, pad: 0x8d8f90, tree: 0x7c9a58 },
  city: { base: 0x9ba19b, pad: 0xb2aca0, tree: 0x618f5a },
  works: { base: 0xaaa588, pad: 0xc6b590, tree: 0x72884e },
};

function skyDome(m: Mood): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { a: { value: new THREE.Color(m.top) }, b: { value: new THREE.Color(m.horizon) }, s: { value: new THREE.Vector3(...m.dir).normalize() }, sc: { value: new THREE.Color(m.sun) } },
    vertexShader: 'varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 v; uniform vec3 a,b,s,sc;
      void main(){ float h = clamp(v.y,0.0,1.0); vec3 c = mix(b,a,pow(h,0.55)); float d = max(0.0,dot(normalize(v),s));
      c += sc*(0.25*pow(d,24.0)+0.9*smoothstep(0.9985,0.9992,d)); gl_FragColor = vec4(c,1.0);
      #include <colorspace_fragment>
      }`,
  });
  const g = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 12), mat);
  g.renderOrder = -10;
  g.frustumCulled = false;
  return g;
}

function groundMaterial(base: number, pad: number, hx: number, hz: number): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color: base });
  m.onBeforeCompile = (s) => {
    s.uniforms.uPad = { value: new THREE.Color(pad) };
    s.uniforms.uEx = { value: new THREE.Vector2(hx, hz) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = vec2(position.x, -position.y);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vG; uniform vec3 uPad; uniform vec2 uEx;
        float gh(vec2 p){ p = fract(p*vec2(123.34,345.45)); p += dot(p,p+34.345); return fract(p.x*p.y); }
        float gn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x),f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec2 c = floor(vG/0.5); float n = gh(c); float big = gn(vG*0.09);
          vec3 col = diffuseColor.rgb*(0.92+0.10*n)*(0.90+0.20*big);
          float d = max(abs(vG.x)-uEx.x, abs(vG.y)-uEx.y) + (gn(vG*0.6)-0.5)*2.4;
          vec3 pc = uPad*(0.93+0.09*n)*(0.92+0.16*gn(vG*0.35));
          col = mix(pc,col,smoothstep(-0.3,0.4,d));
          diffuseColor.rgb = col; }`);
  };
  return m;
}

export function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, emissive = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color, emissive }));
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
  return t;
}

export function buildScenery(level: LevelDef, u: PieceUniforms, detail: 'low' | 'medium' | 'high'): { group: THREE.Group; mood: Mood; sun: THREE.DirectionalLight; reveal(cam: THREE.Vector3, at: THREE.Vector3): void } {
  const group = new THREE.Group();
  const mood = MOODS[level.time];
  const G = GROUND[level.theme];
  const rng = new Rng(level.id.length * 977 + level.id.charCodeAt(0));
  u.uNight.value = mood.night;

  group.add(skyDome(mood));
  const sun = new THREE.DirectionalLight(mood.sun, mood.sunPower);
  sun.position.set(...mood.dir).multiplyScalar(60);
  group.add(sun, sun.target, new THREE.HemisphereLight(mood.hemiSky, mood.hemiGround, mood.hemi));

  const ground = new THREE.Mesh(new THREE.CircleGeometry(260, 48), groundMaterial(G.base, G.pad, level.zone ? 21 : 15, 14));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // 道路
  const road = new THREE.Mesh(new THREE.PlaneGeometry(400, 8), new THREE.MeshLambertMaterial({ color: 0x5d6166 }));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.02, 27);
  road.receiveShadow = true;
  group.add(road);
  const dash = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.6, 0.22), new THREE.MeshBasicMaterial({ color: 0xf2ead2 }), 40);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  for (let i = 0; i < 40; i++) dash.setMatrixAt(i, m.compose(new THREE.Vector3(-117 + i * 6, 0.035, 27), q, new THREE.Vector3(1, 1, 1)));
  group.add(dash);

  const blocked = (x: number, z: number, r: number): boolean => {
    if (Math.abs(z - 27) < 5 + r) return true;
    const zone = level.zone;
    if (zone && Math.abs(x - zone.cx) < zone.hx + 4 + r && Math.abs(z - zone.cz) < zone.hz + 3 + r) return true;
    if (Math.hypot(x - level.truck.pos.x, z - level.truck.pos.z) < 7 + r) return true;
    if (Math.hypot(x - level.spawn.pos.x, z - level.spawn.pos.z) < 5 + r) return true;
    return Math.abs(x) < 22 && z > -18 && z < 22;
  };

  // 树：树干 + 两层锥形树冠
  const nT = detail === 'low' ? 26 : level.theme === 'village' ? 70 : 46;
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 1.4, 5), new THREE.MeshLambertMaterial({ color: 0x7a5a3c }), nT);
  const crown = new THREE.InstancedMesh(level.theme === 'village' ? new THREE.IcosahedronGeometry(1.35, 0) : new THREE.ConeGeometry(1.25, 2.6, 6), new THREE.MeshLambertMaterial({ flatShading: true }), nT * 2);
  const c = new THREE.Color();
  const id = new THREE.Quaternion();
  for (let i = 0; i < nT; i++) {
    let x = 0, z = 0;
    for (let k = 0; k < 40; k++) { const a = rng.range(0, 6.283), r = rng.range(19, 72); x = Math.cos(a) * r; z = Math.sin(a) * r; if (!blocked(x, z, 1.5)) break; }
    const s = rng.range(0.85, 1.6);
    trunk.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0.7 * s, z), id, new THREE.Vector3(s, s, s)));
    const rq = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.range(-0.2, 0.2), rng.range(0, 6), 0));
    crown.setMatrixAt(i * 2, m.compose(new THREE.Vector3(x, 2.3 * s, z), rq, new THREE.Vector3(s, s, s)));
    crown.setMatrixAt(i * 2 + 1, m.compose(new THREE.Vector3(x + 0.2, 3.4 * s, z), rq, new THREE.Vector3(s * 0.7, s * 0.7, s * 0.7)));
    c.setHex(G.tree).offsetHSL(rng.range(-0.03, 0.03), rng.range(-0.08, 0.06), rng.range(-0.05, 0.05));
    crown.setColorAt(i * 2, c);
    crown.setColorAt(i * 2 + 1, c.offsetHSL(0, 0, 0.03));
  }
  trunk.castShadow = crown.castShadow = true;
  trunk.receiveShadow = crown.receiveShadow = true;
  group.add(trunk, crown);

  // 远景建筑：复用构件着色器画窗户，只有一次绘制
  const nB = level.theme === 'city' ? 64 : level.theme === 'lot' ? 40 : 26;
  const bg = new THREE.BoxGeometry(1, 1, 1);
  const data = new Float32Array(nB * 4);
  bg.setAttribute('iData', new THREE.InstancedBufferAttribute(data, 4));
  const uBg: PieceUniforms = { uStress: { value: 0 }, uNight: u.uNight };
  const blocks = new THREE.InstancedMesh(bg, pieceMaterial(uBg), nB);
  const pal = level.theme === 'city' ? [0xb9c2c9, 0xd6c9b2, 0x9fb0bc, 0xcbb49c, 0xa8a3a0] : level.theme === 'works' ? [0x9aa1a0, 0xb08a6c, 0x8c989c] : [0xd9b38c, 0xc98f6d, 0xe2d2b4, 0xb7c2b4];
  const lots: { x: number; z: number; r: number; h: number; m: THREE.Matrix4; hid: boolean }[] = [];
  for (let i = 0; i < nB; i++) {
    let x = 0, z = 0;
    const w = rng.range(7, 13), d = rng.range(7, 12);
    for (let k = 0; k < 60; k++) { const a = rng.range(0, 6.283), r = rng.range(level.theme === 'village' ? 44 : 40, 105); x = Math.cos(a) * r; z = Math.sin(a) * r; if (Math.abs(z - 27) > 12 && !(z > 27 && z < 44 && Math.abs(x) < 26) && !blocked(x, z, 7)) break; }
    const far = Math.hypot(x, z) / 100;
    const h = level.theme === 'city' ? rng.range(9, 20) + far * rng.range(0, 34) : level.theme === 'lot' ? rng.range(5, 15) : rng.range(3.4, 7);
    blocks.setMatrixAt(i, m.compose(new THREE.Vector3(x, h / 2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.round(rng.range(0, 3)) * (Math.PI / 2)), new THREE.Vector3(w, h, d)));
    lots.push({ x, z, r: Math.hypot(w, d) / 2 + 1, h, m: m.clone(), hid: false });
    data.set([36, 0, -1, rng.next()], i * 4); // skin 3：远景立面，按层高排窗
    blocks.setColorAt(i, c.setHex(pal[Math.floor(rng.range(0, pal.length))]));
  }
  blocks.receiveShadow = false;
  blocks.frustumCulled = false;
  group.add(blocks);

  // 围挡：警示条纹路障
  const bar = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 0.5, 0.12), new THREE.MeshLambertMaterial({ map: stripeTexture('#f4c021', '#2c2d30') }), 22);
  const leg = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1, 0.5), new THREE.MeshLambertMaterial({ color: 0xd8d4c8 }), 44);
  let bi = 0;
  const putBar = (x: number, z: number, ry: number): void => {
    if (bi >= 22) return;
    const rq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    bar.setMatrixAt(bi, m.compose(new THREE.Vector3(x, 0.78, z), rq, new THREE.Vector3(1, 1, 1)));
    for (const s of [-0.9, 0.9]) leg.setMatrixAt(bi * 2 + (s > 0 ? 1 : 0), m.compose(new THREE.Vector3(x + Math.cos(ry) * s, 0.5, z - Math.sin(ry) * s), rq, new THREE.Vector3(1, 1, 1)));
    bi++;
  };
  for (let i = 0; i < 9; i++) { const x = -20 + i * 5; if (Math.abs(x - level.truck.pos.x) > 5) putBar(x, 21.8, rng.range(-0.08, 0.08)); }
  for (let i = 0; i < 5; i++) putBar(-23, -12 + i * 6, Math.PI / 2 + rng.range(-0.08, 0.08));
  if (!level.zone) for (let i = 0; i < 5; i++) putBar(23, -12 + i * 6, Math.PI / 2 + rng.range(-0.08, 0.08));
  bar.count = bi; leg.count = bi * 2;
  bar.castShadow = leg.castShadow = true;
  group.add(bar, leg);

  // 云
  const cl = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(mood.horizon).lerp(new THREE.Color(0xffffff), 0.55), fog: false, transparent: true, opacity: 0.85 }), 36);
  for (let i = 0; i < 12; i++) {
    const a = rng.range(0, 6.283), r = rng.range(120, 210), y = rng.range(55, 95);
    for (let k = 0; k < 3; k++) cl.setMatrixAt(i * 3 + k, m.compose(new THREE.Vector3(Math.cos(a) * r + (k - 1) * 11, y + rng.range(-2, 2), Math.sin(a) * r + rng.range(-5, 5)), id, new THREE.Vector3(rng.range(9, 15), rng.range(3, 4.5), rng.range(6, 9))));
  }
  cl.frustumCulled = false;
  group.add(cl);

  // 倒塌方向划线区
  if (level.zone) {
    const z = level.zone;
    const tex = stripeTexture('rgba(244,192,33,0.0)', 'rgba(244,192,33,0.55)', 128);
    tex.repeat.set((z.hx * 2) / 3, (z.hz * 2) / 3);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(z.hx * 2, z.hz * 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false }));
    pl.rotation.x = -Math.PI / 2;
    pl.position.set(z.cx, 0.04, z.cz);
    group.add(pl);
    const edge = new THREE.MeshBasicMaterial({ color: 0xffc21a });
    for (const [w, d, x, zz] of [[z.hx * 2, 0.22, 0, z.hz], [z.hx * 2, 0.22, 0, -z.hz], [0.22, z.hz * 2, z.hx, 0], [0.22, z.hz * 2, -z.hx, 0]]) {
      const e = new THREE.Mesh(new THREE.PlaneGeometry(w, d), edge);
      e.rotation.x = -Math.PI / 2;
      e.position.set(z.cx + x, 0.05, z.cz + zz);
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
      blocks.setMatrixAt(i, hid ? none : b.m);
      blocks.instanceMatrix.needsUpdate = true;
    });
  };
  return { group, mood, sun, reveal };
}
