import * as THREE from 'three';
import type { V3 } from '../core/math';
import { clamp } from '../core/math';
import { CameraShake } from './shake';
import { MATERIALS } from '../core/materials';
import type { Hit, Session } from '../game/session';
import type { Quality } from '../save/schema';
import { type Charge, DT, type FxEvent, type Piece } from '../sim/simulation';
import { Effects } from './particles';
import { PieceRenderer } from './pieces';
import { chargeInHand, chargeModel, dozerModel, hammerModel, itemModel, ladderModel, pickup, remoteModel, sprayModel } from './models';
import { DecorRenderer, autoDecor, placedDecor } from './decor';
import { Breaker, Crane, disposeTree, label } from './props';
import { Recorder } from './recorder';
import { SEA_LEVEL, quayOf } from '../levels/site';
import { ripple, waterClock, waterReset } from './water';
import { buildScenery } from './scenery';
import { aces, propMat, setMatQuality } from './mats';
import { CloudSky, noise } from './sky';
import { DustSim, type Solid } from './dust';
import { OVERLAY, Post } from './post';

export type ToolView = 'hammer' | 'breaker' | 'ball' | 'blast' | 'dozer' | 'spray' | 'none';
export type CamMode = 'fp' | 'drone' | 'chase' | 'orbit';
export type ReplayAngle = 'orbit' | 'front' | 'side' | 'top' | 'low';

const V = (p: V3): THREE.Vector3 => new THREE.Vector3(p.x, p.y, p.z);
const SHADOW = { low: 1024, medium: 2048, high: 2048 } as const;
const SHADOW_EVERY = { low: 8, medium: 2, high: 1 } as const;
export const PIXEL_RATIO = { low: 1, medium: 1.5, high: 2 } as const;

const _p = { x: 0, y: 0, z: 0 };
const _q = { x: 0, y: 0, z: 0, w: 1 };

/** 一次作业的画面：把 Session 的状态画出来，并负责录像回放 */
export class View {
  readonly scene = new THREE.Scene();
  private fog0 = 0.002;
  private readonly lookAtP = new THREE.Vector3();
  readonly cam = new THREE.PerspectiveCamera(70, 1, 0.1, 1800);
  readonly pieces: PieceRenderer;
  readonly fx: Effects;
  readonly rec: Recorder;
  readonly sky: CloudSky;
  mode: CamMode = 'fp';
  /** 无人机：环绕目标点 */
  drone = { t: new THREE.Vector3(0, 4, 0), yaw: 0.6, pitch: 0.5, dist: 32 };
  stress = false;
  readonly shake = new CameraShake();
  /** 走路时镜头起伏 */
  bobOn = true;
  tool: ToolView = 'hammer';
  replay: { t: number; from: number; to: number; speed: number; angle: ReplayAngle; paused: boolean; ei: number } | null = null;

  private decor: DecorRenderer;
  private sun: THREE.DirectionalLight;
  private shown = 0;
  private moving = new Set<number>();
  private dying: { pc: Piece; t: number }[] = [];
  private deadSeen: Uint8Array = new Uint8Array(4096);
  private time = 0;
  private frames = 0;
  private crane = new Crane();
  private breaker = new Breaker();
  private dozer: THREE.Group | null = null;
  private vm: Record<string, THREE.Group> = {};
  private vmRoot = new THREE.Group();
  private swing = 0;
  private bob = 0;
  private outline: THREE.LineSegments;
  private cursor: THREE.Mesh;
  private arc: THREE.Line;
  private charges = new Map<number, { g: THREE.Group; tag: THREE.Sprite; text: string }>();
  private marks: THREE.InstancedMesh;
  private markCount = 0;
  private items: THREE.Group[] = [];
  private ladders: THREE.Group[] = [];
  private ladderFall = 0;
  private itemTags: THREE.Sprite[] = [];
  private neighborTags: THREE.Sprite[] = [];
  private truckTag: THREE.Sprite;
  private camPos = new THREE.Vector3();
  private lookAt = new THREE.Vector3();
  private crackAt = 0;
  private reveal: ReturnType<typeof buildScenery>['reveal'];
  /** 中、高画质：HDR 画面管线与流体烟尘；低画质直接画到屏幕、烟尘用贴片 */
  private post: Post | null = null;
  private dust: DustSim | null = null;

  constructor(private renderer: THREE.WebGLRenderer, readonly s: Session, readonly quality: Quality, rec?: Recorder) {
    setMatQuality(quality);
    waterReset();
    this.pieces = new PieceRenderer(this.scene, Math.max(600, s.sim.pieces.length + 400), quality);
    const sc = buildScenery(s.level, this.pieces.uniforms);
    this.reveal = sc.reveal;
    this.scene.add(sc.group);
    // 天空、太阳、雾、环境光都来自同一套大气计算
    const sky = (this.sky = new CloudSky(renderer, s.level.time, quality));
    const hd = quality !== 'low';
    renderer.toneMapping = hd ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = sky.p.exposure;
    this.scene.add(sky.mesh);
    this.scene.environment = sky.env;
    const top = Math.max(sky.sunColor.r, sky.sunColor.g, sky.sunColor.b, 1e-3);
    this.sun = new THREE.DirectionalLight(sky.sunColor.clone().multiplyScalar(1 / top), top);
    // 太阳贴着地平线时影子会拉到看不清，照明角度不低于 17 度
    const y = Math.max(0.3, sky.sun.y), h = Math.sqrt(1 - y * y) / Math.hypot(sky.sun.x, sky.sun.z);
    this.sun.position.set(sky.sun.x * h, y, sky.sun.z * h).multiplyScalar(90);
    this.scene.add(this.sun, this.sun.target);
    if (quality === 'low') this.scene.add(new THREE.HemisphereLight(sky.ambient, sky.ambient.clone().multiplyScalar(0.45), Math.PI));
    this.fog0 = 0.0016 + 0.0012 * sky.p.haze;
    if (hd) this.post = new Post(renderer, quality, { fog: sky.fog, fogK: this.fog0, sun: sky.sunColor, sunDir: sky.sun, exposure: sky.p.exposure * 1.3, night: sky.p.night });
    else this.scene.fog = new THREE.FogExp2(aces(sky.fog, sky.p.exposure).getHex(), this.fog0);
    this.setupShadow();
    this.fx = new Effects(quality, sky.ambient, sky.sunColor, sky.sun, sky.p.exposure, clamp(Math.cbrt(s.sim.metrics.total / 250_000), 0.7, 4));
    if (hd) this.fx.fluid = this.dust = this.makeDust(quality, sky);
    this.fx.setWater(s.level.water ? quayOf(s.level) : null);
    this.scene.add(this.fx.group);
    this.rec = rec ?? new Recorder(s.sim);

    const truck = pickup();
    const t = s.level.truck;
    truck.position.set(t.pos.x, 0, t.pos.z);
    truck.rotation.y = t.yaw;
    this.scene.add(truck, this.crane.group, this.breaker.group);
    this.truckTag = label('皮卡 · 收工点', '#d8482f', '#fff', 256);
    this.truckTag.position.set(t.pos.x, 3.1, t.pos.z);
    this.scene.add(this.truckTag);

    this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ toneMapped: false, fog: false, color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false }));
    this.outline.visible = false;
    this.outline.renderOrder = 15;
    this.cursor = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.22, 24), new THREE.MeshBasicMaterial({ color: 0xffc21a, depthTest: false, transparent: true, toneMapped: false, fog: false, side: THREE.DoubleSide }));
    this.cursor.visible = false;
    this.cursor.renderOrder = 16;
    this.arc = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(33 * 3), 3)), new THREE.LineDashedMaterial({ toneMapped: false, fog: false, color: 0xffc21a, dashSize: 0.4, gapSize: 0.25, depthTest: false, transparent: true }));
    this.arc.visible = false;
    this.arc.frustumCulled = false;
    this.arc.renderOrder = 14;
    for (const o of [this.outline, this.cursor, this.arc]) o.layers.set(OVERLAY);
    this.cam.layers.enable(OVERLAY);
    this.scene.add(this.outline, this.cursor, this.arc);

    this.marks = new THREE.InstancedMesh(new THREE.CircleGeometry(0.11, 8), new THREE.MeshBasicMaterial({ color: 0xff5a1f, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide }), 400);
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.scene.add(this.marks);

    for (const l of s.level.ladders ?? []) {
      const g = ladderModel(l.top + 0.8);
      g.position.set(l.x, 0, l.z);
      g.rotation.set(0, Math.atan2(l.nx, l.nz), 0, 'YXZ');
      this.ladders.push(g);
      this.scene.add(g);
    }
    for (const i of s.items) {
      const g = itemModel(i.def.id);
      this.items.push(g);
      const tag = label('？', i.def.clue ? '#2f7fb8' : '#c98a1a', '#fff', 64);
      tag.scale.setScalar(0.36);
      this.itemTags.push(tag);
      this.scene.add(g, tag);
    }
    // 受保护建筑的标牌
    const groups = new Map<string, { x: number; y: number; z: number; n: number }>();
    for (const m of s.sim.members) {
      if (m.def.group === 'main') continue;
      const e = groups.get(m.def.group) ?? { x: 0, y: 0, z: 0, n: 0 };
      e.x += m.def.pos.x; e.z += m.def.pos.z; e.n++; e.y = Math.max(e.y, m.def.pos.y + m.def.half.y);
      groups.set(m.def.group, e);
    }
    for (const e of groups.values()) {
      const tag = label('勿损坏', '#2f7f5c', '#fff', 160);
      tag.position.set(e.x / e.n, e.y + 1, e.z / e.n);
      tag.scale.multiplyScalar(2);
      this.neighborTags.push(tag);
      this.scene.add(tag);
    }

    const mk = (k: string, g: THREE.Group, x: number, y: number, z: number, rx: number, ry: number, rz: number): void => {
      g.position.set(x, y, z);
      g.rotation.set(rx, ry, rz);
      g.scale.setScalar(k === 'hammer' ? 0.32 : 0.36);
      g.visible = false;
      g.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined; if (m && 'fog' in m) m.fog = false; });
      this.vm[k] = g;
      this.vmRoot.add(g);
    };
    mk('hammer', hammerModel(), 0.25, -0.26, -0.46, 0.25, 0.25, -0.12);
    mk('breaker', remoteModel(0x7fd0ff), 0.13, -0.17, -0.36, 0.75, 0.15, 0);
    mk('ball', remoteModel(0xffc64a), 0.13, -0.17, -0.36, 0.75, 0.15, 0);
    mk('dozer', remoteModel(0x9be07a), 0.13, -0.17, -0.36, 0.75, 0.15, 0);
    mk('blast', chargeInHand(), 0.14, -0.16, -0.36, 0.3, -0.35, 0.06);
    mk('spray', sprayModel(), 0.15, -0.17, -0.36, 0.1, 0, -0.15);
    this.cam.add(this.vmRoot);
    this.scene.add(this.cam);

    const seed = [...s.level.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7);
    this.pieces.decor = this.decor = new DecorRenderer([...autoDecor(s.sim, seed, { homes: s.level.homes }), ...placedDecor(s.sim, s.decor)]);
    this.scene.add(this.decor.group);
    this.addNew();
    this.drone.dist = clamp(Math.max(14 + s.sim.height0 * 1.5, 2.1 * (s.level.radius ?? 0)), 24, 230);
    this.drone.t.y = Math.min(s.sim.height0 * 0.42, 62);
    this.pieces.refreshData();
    this.scene.traverse((o) => this.unlit(o));
    this.resize();
    this.post?.warm(this.scene, this.cam, this.dust);
  }

  /** 高动态范围画面里，不受光的标线要按曝光折算亮度 */
  private unlit(o: THREE.Object3D): void {
    const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (this.post && m?.isMeshBasicMaterial && o.layers.isEnabled(0)) m.color.multiplyScalar(0.62 / this.sky.p.exposure);
  }

  /** 流体网格罩住主体和倒塌范围；邻楼填成实心 */
  private makeDust(q: 'medium' | 'high', sky: CloudSky): DustSim {
    const boxes = new Map<string, THREE.Box3>(), v = new THREE.Vector3();
    for (const m of this.s.sim.members) {
      const b = boxes.get(m.def.group) ?? new THREE.Box3(), { pos: p, half: h } = m.def;
      b.expandByPoint(v.set(p.x - h.x, p.y - h.y, p.z - h.z)).expandByPoint(v.set(p.x + h.x, p.y + h.y, p.z + h.z));
      boxes.set(m.def.group, b);
    }
    const main = boxes.get('main')!, c = main.getCenter(new THREE.Vector3()), size = main.getSize(new THREE.Vector3()), z = this.s.level.zone;
    if (z) { c.x += (z.cx - c.x) * 0.45; c.z += (z.cz - c.z) * 0.45; }
    const w = clamp(Math.max(size.x, size.z) + 2 * Math.max(16, size.y * 0.75), 52, 270);
    const solids: Solid[] = [];
    for (const [k, b] of boxes) if (k !== 'main') solids.push({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2, hx: (b.max.x - b.min.x) / 2, hy: (b.max.y - b.min.y) / 2, hz: (b.max.z - b.min.z) / 2 });
    return new DustSim(this.renderer, q, { cx: c.x, cz: c.z, w, h: Math.max(w * 0.34, size.y * 1.12) }, solids, noise!.shape.texture, sky.sun, sky.sunColor, sky.ambient);
  }

  /** 显卡断开又恢复：显存里的东西全部重算 */
  restore(): void { this.sky.rebuild(); this.scene.environment = this.sky.env; this.dust?.restore(noise!.shape.texture); this.renderer.shadowMap.needsUpdate = true; }

  private setupShadow(): void {
    const l = this.sun;
    const size = SHADOW[this.quality];
    l.castShadow = true;
    l.shadow.mapSize.set(size, size);
    const c = l.shadow.camera;
    const H = this.s.sim.height0, r = Math.max(H > 20 ? 38 : 27, (this.s.level.radius ?? 0) * 1.55, H * 0.72, this.s.level.zone ? (this.s.level.zone.cx + this.s.level.zone.hx) * 0.75 : 0);
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 1; c.far = 150 + H * 1.6;
    if (H > 34) { l.position.multiplyScalar(1 + H / 120); l.target.position.y = H * 0.3; l.position.y += H * 0.3; }
    if (this.s.level.zone) { l.target.position.x = this.s.level.zone.cx * 0.5; l.position.x += this.s.level.zone.cx * 0.5; }
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  resize(): void {
    const c = this.renderer.domElement;
    const w = c.clientWidth || innerWidth, h = c.clientHeight || innerHeight;
    this.cam.aspect = w / h;
    this.cam.fov = this.cam.aspect < 1 ? 82 : 68;
    this.cam.updateProjectionMatrix();
    this.fx.setViewport(this.renderer.domElement.height, this.cam.fov);
  }

  // ───────────── 每个模拟步 ─────────────

  onEvent(e: FxEvent): void {
    this.rec.event(e);
    this.play(e);
  }

  private play(e: FxEvent): void {
    const d = this.camPos.distanceTo(V(e.pos));
    const side = (): number => clamp(V(e.pos).sub(this.camPos).normalize().dot(new THREE.Vector3(1, 0, 0).applyQuaternion(this.cam.quaternion)) * 1.6, -1, 1);
    const quay = quayOf(this.s.level), W = this.s.level.water;
    if (quay !== null && e.t !== 'splash' && e.pos.x > quay && e.pos.y < SEA_LEVEL) return; // 水下的动静看不见
    if (e.t === 'splash') { const k = clamp((Math.log10(Math.max(10, e.mass * e.v)) - 2.2) / 1.2, 0, 3); if (k > 0.1) { ripple(e.pos.x, e.pos.z, k); this.fx.splash(e.pos, k); if (k > 1.6) this.shake.rumble(k * 0.12, d, 40); } return; }
    if (e.t === 'impact' && W && !W.sea && e.pos.y < 0.8 && Math.abs(e.pos.x - W.cx) < W.hx - 2.5 && Math.abs(e.pos.z - W.cz) < W.hz - 2.5) { const k = clamp(Math.log10(Math.max(10, e.energy)) - 2.6, 0, 3); if (k > 0.25) { ripple(e.pos.x, e.pos.z, k); this.fx.splash({ x: e.pos.x, y: 0.05, z: e.pos.z }, k * 0.7); } return; }
    if (e.t === 'explosion') { this.fx.explosion(e.pos, e.power); if (e.power > 1) this.fx.billow(e.pos, 'concrete', e.pos, 0.35 + e.power * 0.08); this.shake.impulse(0.55 + e.power * 0.13, d, 75, side()); }
    else if (e.t === 'break') {
      const s = clamp(e.size, 0.3, 2.6);
      this.fx.puff(e.pos, e.mat, s * 1.15, 2 + s * 2.4, 0.6 + Math.min(2, e.vel * 0.12));
      this.fx.debris(e.pos, MATERIALS[e.mat].color, 3 + s * 3, 1.8 + Math.min(4, e.vel * 0.25), 0.1 + s * 0.05);
    } else if (e.t === 'impact') {
      const k = clamp(Math.log10(Math.max(10, e.energy)) - 2.6, 0, 3.4);
      if (k > 0.25) { this.fx.puff({ x: e.pos.x, y: Math.max(0.2, e.pos.y), z: e.pos.z }, e.pos.y < 1 ? 'ground' : e.mat, 0.7 + k * 0.7, k * 2.4, 0.7 + k * 0.6); if (k > 0.8 && e.pos.y < 3) this.fx.roll(e.pos, e.mat === 'steel' || e.mat === 'glass' ? 'ground' : e.mat, k * 0.55); if (k > 1.5) this.fx.billow(e.pos, e.pos.y < 1.5 && Math.random() < 0.4 ? 'ground' : e.mat, e.pos, 0.55 + k * 0.17); this.shake.rumble(0.12 + k * 0.2, d, 38); if (k > 2.4) this.shake.impulse((k - 2) * 0.4, d, 45, side()); }
    } else if (e.t === 'hit') {
      const big = e.tool === 'ball';
      this.fx.puff(e.pos, e.mat, big ? 1.6 : 0.5, big ? 8 : e.tool === 'hammer' ? 3 : 1, big ? 1.4 : 0.7);
      this.fx.debris(e.pos, MATERIALS[e.mat].color, big ? 14 : e.tool === 'hammer' ? 6 : 2, big ? 4 : 2, big ? 0.16 : 0.09, e.normal);
      if (e.mat === 'steel') this.fx.sparks(e.pos, e.normal, 5);
      if (big) this.shake.impulse(0.5, d, 40, side());
      else if (!this.replay) this.shake.tool(e.tool === 'hammer' ? 'hammer' : 'breaker');
    } else if (e.t === 'crack') {
      if (this.time - this.crackAt > 0.12) { this.crackAt = this.time; this.fx.puff(e.pos, e.mat, 0.35, 1, 0.3); }
    } else if (e.t === 'collapse') this.shake.rumble(clamp(e.mass / 90000, 0.1, 0.8), d, 70);
  }

  hammerSwing(): void { this.swing = 1; }

  /** 模拟步之后调用：补录像与新增构件 */
  tick(): void {
    this.addNew();
    this.rec.capture();
    // 下坠中的大块沿途扬尘
    const sim = this.s.sim;
    if (sim.tick % 4 === 0) for (const b of sim.bodies) {
      if (!b.awake || b.mass < 1200 || b.isBall || b.isVehicle || Math.hypot(b.lv.x, b.lv.y, b.lv.z) < 2.2 || Math.random() > 0.3) continue;
      const pc = b.pieces[Math.floor(Math.random() * b.pieces.length)];
      if (pc.mat !== 'steel' && pc.mat !== 'glass') this.fx.puff(sim.piecePos(pc), pc.mat, 1.5, 1.2, 0.5);
      // 大块下坠时拖着空气一起走，落地前就在往外挤
      if (this.dust && b.mass > 3000) this.dust.splat(sim.piecePos(pc), clamp(Math.cbrt(b.mass / 700), 1.2, 7), { x: b.lv.x * 0.7, y: b.lv.y * 0.7, z: b.lv.z * 0.7 }, 0.05, 0, pc.mat, 0.1);
      if (b.mass > 20_000 && pc.mat !== 'glass') { const p = sim.piecePos(pc); this.fx.billow(p, pc.mat, p, 0.5, 0.5); }
    }
  }

  private addNew(): void {
    const ps = this.s.sim.pieces;
    for (; this.shown < ps.length; this.shown++) {
      const pc = ps[this.shown];
      this.pieces.add(pc, this.s.sim.piecePos(pc), this.s.sim.pieceRot(pc));
      if (pc.dead >= 0) this.pieces.hide(pc.id); else this.pieces.setPose(pc.id, this.s.sim.piecePos(pc), this.s.sim.pieceRot(pc));
    }
    if (ps.length > this.deadSeen.length) { const n = new Uint8Array(ps.length * 2); n.set(this.deadSeen); this.deadSeen = n; }
  }

  // ───────────── 每帧 ─────────────

  private syncPieces(a: number, dt: number): void {
    const sim = this.s.sim;
    const next = new Set<number>();
    for (const b of sim.bodies) {
      if (!b.dynamic) continue;
      const still = !b.awake && b.still > 2;
      if (still && !this.moving.has(b.id)) continue;
      if (!still) next.add(b.id);
      const x = b.pp.x + (b.p.x - b.pp.x) * a, y = b.pp.y + (b.p.y - b.pp.y) * a, z = b.pp.z + (b.p.z - b.pp.z) * a;
      const s = b.q.x * b.pq.x + b.q.y * b.pq.y + b.q.z * b.pq.z + b.q.w * b.pq.w < 0 ? -1 : 1;
      let qx = b.pq.x * s + (b.q.x - b.pq.x * s) * a, qy = b.pq.y * s + (b.q.y - b.pq.y * s) * a, qz = b.pq.z * s + (b.q.z - b.pq.z * s) * a, qw = b.pq.w * s + (b.q.w - b.pq.w * s) * a;
      const l = Math.hypot(qx, qy, qz, qw) || 1;
      qx /= l; qy /= l; qz /= l; qw /= l;
      for (const pc of b.pieces) {
        const v = pc.lp, r = pc.lq;
        const tx = 2 * (qy * v.z - qz * v.y), ty = 2 * (qz * v.x - qx * v.z), tz = 2 * (qx * v.y - qy * v.x);
        _p.x = x + v.x + qw * tx + (qy * tz - qz * ty);
        _p.y = y + v.y + qw * ty + (qz * tx - qx * tz);
        _p.z = z + v.z + qw * tz + (qx * ty - qy * tx);
        _q.w = qw * r.w - qx * r.x - qy * r.y - qz * r.z;
        _q.x = qw * r.x + qx * r.w + qy * r.z - qz * r.y;
        _q.y = qw * r.y - qx * r.z + qy * r.w + qz * r.x;
        _q.z = qw * r.z + qx * r.y - qy * r.x + qz * r.w;
        this.pieces.setPose(pc.id, _p, _q);
      }
    }
    this.moving = next;
    for (const pc of sim.pieces) {
      if (pc.dead < 0 || this.deadSeen[pc.id]) continue;
      this.deadSeen[pc.id] = 1;
      this.decor.shed(pc.id, pc.body.lv);
      if (pc.replaced || pc.member) this.pieces.hide(pc.id);
      else this.dying.push({ pc, t: 0.35 });
    }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      d.t -= dt;
      if (d.t <= 0) { this.pieces.hide(d.pc.id); this.dying.splice(i, 1); } else this.pieces.setPose(d.pc.id, sim.piecePos(d.pc), sim.pieceRot(d.pc), d.t / 0.35);
    }
  }

  private syncProps(a: number, dt: number): void {
    const s = this.s, sim = s.sim;
    const b = sim.ball;
    if (b) {
      const p = b.body;
      this.crane.update({ p: { x: p.pp.x + (p.p.x - p.pp.x) * a, y: p.pp.y + (p.p.y - p.pp.y) * a, z: p.pp.z + (p.p.z - p.pp.z) * a }, q: p.q, tip: b.tip, dir: b.dir, rope: b.rope, radius: b.radius, attached: b.mode !== 'free' });
      this.arc.visible = b.mode === 'hold';
      if (b.mode === 'hold') {
        const at = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i <= 32; i++) {
          const g = -b.angle + (b.angle * 1.5 * i) / 32;
          at.setXYZ(i, b.tip.x + b.dir.x * Math.sin(g) * b.rope, b.tip.y - Math.cos(g) * b.rope, b.tip.z + b.dir.z * Math.sin(g) * b.rope);
        }
        at.needsUpdate = true;
        this.arc.computeLineDistances();
      }
    } else { this.crane.update(null); this.arc.visible = false; }

    const br = s.breaking;
    this.breaker.update(dt, br ? { p: br.hit.point, n: br.hit.normal } : null, this.cam.position, !!br && br.ticks > 20, this.time);
    if (this.tool !== 'breaker' && !br) this.breaker.reset();

    if (s.vehicle) {
      if (!this.dozer) { this.dozer = dozerModel(); this.scene.add(this.dozer); }
      const v = s.vehicle.body;
      this.dozer.position.set(v.pp.x + (v.p.x - v.pp.x) * a, v.pp.y + (v.p.y - v.pp.y) * a, v.pp.z + (v.p.z - v.pp.z) * a);
      this.dozer.quaternion.set(v.q.x, v.q.y, v.q.z, v.q.w);
      this.dozer.visible = true;
      if (Math.abs(s.vehicle.speed) > 0.1) this.pieces.moved = true;
    } else if (this.dozer) this.dozer.visible = false;

    if (!s.laddersUp && this.ladderFall < 1) {
      this.ladderFall = Math.min(1, this.ladderFall + dt * 1.1);
      for (const g of this.ladders) { g.rotation.x = this.ladderFall ** 2 * (Math.PI / 2 - 0.02); g.position.y = 0.05 * this.ladderFall; }
    }
    s.items.forEach((i, k) => {
      const g = this.items[k], tag = this.itemTags[k];
      g.visible = tag.visible = !i.taken;
      if (i.taken) return;
      const p = i.body.p;
      g.position.set(p.x, p.y, p.z);
      g.quaternion.set(i.body.q.x, i.body.q.y, i.body.q.z, i.body.q.w);
      const d = this.camPos.distanceTo(g.position);
      tag.visible = d < 11 && this.mode === 'fp';
      tag.position.set(p.x, p.y + 0.65 + Math.sin(this.time * 3 + k) * 0.06, p.z);
    });

    this.syncTrail();
    this.syncCharges();
    this.syncMarks();
  }

  /** 地面引导箭头：沿路线排开，朝皮卡流动 */
  private trail: THREE.InstancedMesh | null = null;
  private trailPath: V3[] = [];
  guide(path: V3[] | null): void { this.trailPath = path ?? []; }
  private syncTrail(): void {
    const P = this.trailPath;
    if (P.length < 2 && !this.trail) return;
    if (!this.trail) {
      const s = new THREE.Shape();
      [[-0.42, -0.3], [0, 0.12], [0.42, -0.3], [0.42, 0], [0, 0.42], [-0.42, 0]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
      this.trail = new THREE.InstancedMesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.85, toneMapped: false, fog: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), 40);
      this.trail.frustumCulled = false;
      this.unlit(this.trail);
      this.scene.add(this.trail);
    }
    const o = new THREE.Object3D(), step = 1.8;
    let n = 0, at = step * ((this.time * 1.4) % 1), base = 0;
    for (let i = 0; i + 1 < P.length && n < 40; i++) {
      const a = P[i], b = P[i + 1], l = Math.hypot(b.x - a.x, b.z - a.z);
      for (; at < base + l && n < 40; at += step) {
        if (at < 1.2) continue;
        const t = (at - base) / l;
        o.position.set(a.x + (b.x - a.x) * t, 0.09, a.z + (b.z - a.z) * t);
        o.rotation.y = Math.atan2(a.x - b.x, a.z - b.z);
        o.scale.setScalar(Math.min(1, (at - 1.2) / 1.5));
        o.updateMatrix();
        this.trail.setMatrixAt(n++, o.matrix);
      }
      base += l;
    }
    this.trail.count = n;
    this.trail.visible = n > 0 && !this.replay;
    this.trail.instanceMatrix.needsUpdate = true;
  }
  /** 世界坐标 → 屏幕 -1..1 */
  project(p: V3, up = 0): { x: number; y: number; behind: boolean } {
    const c = new THREE.Vector3(p.x, p.y + up, p.z).applyMatrix4(this.cam.matrixWorldInverse);
    const behind = c.z > -0.1;
    c.applyMatrix4(this.cam.projectionMatrix);
    return { x: behind ? -c.x : c.x, y: behind ? -c.y : c.y, behind };
  }

  private syncCharges(): void {
    const sim = this.s.sim;
    const alive = new Set<number>();
    const order = [...sim.charges].sort((p, q) => p.delay - q.delay);
    order.forEach((c, i) => {
      if (c.fired || c.piece.dead >= 0) return;
      alive.add(c.id);
      const text = `${i + 1}·${c.delay.toFixed(2).replace(/0$/, '')}s`;
      let e = this.charges.get(c.id);
      if (!e) { e = { g: chargeModel(), tag: label(text, '#c93a2b', '#fff', 160), text }; this.charges.set(c.id, e); this.scene.add(e.g, e.tag); }
      else if (e.text !== text) { this.scene.remove(e.tag); disposeTree(e.tag); e.tag = label(text, '#c93a2b', '#fff', 160); e.text = text; this.scene.add(e.tag); }
      this.placeOn(e.g, c.piece, c.lp, c.ln, 0.08);
      e.tag.position.copy(e.g.position).y += 0.45;
      const d = this.camPos.distanceTo(e.g.position);
      e.tag.scale.set(0.05 * d + 0.25, (0.05 * d + 0.25) * 0.4, 1);
      const armed = sim.detonateTick >= 0;
      e.g.scale.setScalar(armed && Math.floor(this.time * 10) % 2 ? 1.35 : 1 + this.pulse(c, order) * 0.8);
    });
    for (const [id, e] of this.charges) if (!alive.has(id)) { this.scene.remove(e.g, e.tag); disposeTree(e.g); disposeTree(e.tag); this.charges.delete(id); }
  }

  /** 顺序预览：按延时依次放大并闪光 */
  previewT = -1;
  private pulse(c: Charge, order: Charge[]): number {
    if (this.previewT < 0) return 0;
    const x = this.previewT - c.delay;
    if (order[order.length - 1] === c && x > 0.6) this.previewT = -1;
    return x >= 0 && x < 0.5 ? Math.sin((x / 0.5) * Math.PI) * 2 : 0;
  }
  preview(): void { if (this.s.sim.charges.length) this.previewT = 0; }

  private placeOn(o: THREE.Object3D, pc: Piece, lp: V3, ln: V3, off: number): void {
    const p = this.s.sim.piecePos(pc), r = this.s.sim.pieceRot(pc);
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const n = V(ln).applyQuaternion(q);
    o.position.copy(V(lp).applyQuaternion(q)).add(V(p)).addScaledVector(n, off);
    const x = Math.abs(n.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0).cross(n).normalize();
    o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n.clone().cross(x), n));
  }

  private syncMarks(): void {
    const ms = this.s.marks;
    this.marks.count = ms.length;
    const loose = ms.some((m) => m.piece && m.piece.body.dynamic && m.piece.body.awake);
    if (ms.length === this.markCount && !loose && !this.pieces.moved) return;
    this.markCount = ms.length;
    const o = new THREE.Object3D();
    ms.forEach((m, i) => {
      if (m.piece && m.piece.dead >= 0) o.scale.setScalar(0);
      else {
        o.scale.setScalar(1);
        if (m.piece) this.placeOn(o, m.piece, m.p, m.n, 0.012);
        else { o.position.set(m.p.x, 0.045, m.p.z); o.rotation.set(-Math.PI / 2, 0, 0); }
      }
      o.updateMatrix();
      this.marks.setMatrixAt(i, o.matrix);
    });
    this.marks.instanceMatrix.needsUpdate = true;
  }

  /** 准星所指构件的描边 */
  aim(h: Hit | null, color = 0xffffff): void {
    this.outline.visible = this.cursor.visible = !!h;
    if (!h) return;
    const p = this.s.sim.piecePos(h.piece), q = this.s.sim.pieceRot(h.piece);
    this.outline.position.set(p.x, p.y, p.z);
    this.outline.quaternion.set(q.x, q.y, q.z, q.w);
    this.outline.scale.set(h.piece.half.x * 2 + 0.03, h.piece.half.y * 2 + 0.03, h.piece.half.z * 2 + 0.03);
    (this.outline.material as THREE.LineBasicMaterial).color.setHex(color);
    (this.cursor.material as THREE.MeshBasicMaterial).color.setHex(color);
    const n = V(h.normal);
    this.cursor.position.copy(V(h.point)).addScaledVector(n, 0.03);
    this.cursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    this.cursor.scale.setScalar(this.mode === 'fp' ? 0.7 : clamp(this.camPos.distanceTo(this.cursor.position) * 0.06, 0.8, 4));
  }

  private camera(a: number, dt: number): void {
    const s = this.s, pl = s.player;
    this.vmRoot.visible = false;
    if (this.replay) {
      const R = this.replay;
      const h = s.sim.height0, zx = s.level.zone ? s.level.zone.cx * 0.45 : 0;
      const d = 17 + h * 1.15 + Math.abs(zx) * 0.6;
      const k = (R.t - R.from) / Math.max(1, R.to - R.from);
      const at = new THREE.Vector3(zx, h * (0.42 - 0.24 * k), 0);
      const pose: Record<ReplayAngle, [number, number, number]> = {
        orbit: [0.5 + k * 2.2, 0.32, 1], front: [0, 0.2, 1], side: [Math.PI / 2, 0.16, 1.05], top: [0.3, 1.15, 1.05], low: [2.6, 0.03, 0.85],
      };
      const [yaw, pitch, m] = pose[R.angle];
      this.camPos.set(at.x + Math.sin(yaw) * Math.cos(pitch) * d * m, Math.max(1.2, at.y + Math.sin(pitch) * d * m), at.z + Math.cos(yaw) * Math.cos(pitch) * d * m);
      this.lookAt.copy(at);
      this.cam.up.set(0, 1, 0);
      this.cam.position.copy(this.camPos);
      this.cam.lookAt(at);
      this.reveal(this.camPos, at);
    } else if (this.mode === 'fp') {
      this.reveal(this.camPos, this.camPos);
      const mv = Math.hypot(pl.pos.x - pl.prev.x, pl.pos.z - pl.prev.z);
      if (pl.grounded && mv > 0.005) this.bob += dt * 9 * Math.min(1.5, mv / 0.07);
      const by = this.bobOn ? Math.sin(this.bob) * 0.014 : 0;
      this.camPos.set(pl.prev.x + (pl.pos.x - pl.prev.x) * a, pl.prev.y + (pl.pos.y - pl.prev.y) * a + pl.eye + by, pl.prev.z + (pl.pos.z - pl.prev.z) * a);
      this.cam.position.copy(this.camPos);
      this.cam.rotation.set(pl.pitch, pl.yaw, 0, 'YXZ');
      this.vmRoot.visible = true;
      this.swing = Math.max(0, this.swing - dt * 3.1);
      const w = 1 - this.swing;
      const arcK = this.swing > 0 ? (w < 0.28 ? w / 0.28 : 1 - (w - 0.28) / 0.72) : 0;
      for (const [k, g] of Object.entries(this.vm)) g.visible = k === this.tool;
      const h = this.vm.hammer;
      h.rotation.set(0.25 - arcK * 1.5, 0.25 + arcK * 0.35, -0.12 + arcK * 0.15);
      h.position.set(0.25 - arcK * 0.14, -0.26 + arcK * 0.12, -0.46 - arcK * 0.08);
      const hd = this.shake.hand;
      this.vmRoot.position.set(Math.cos(this.bob * 0.5) * 0.006, by * 0.5 + hd.y, hd.z);
      this.vmRoot.rotation.x = hd.pitch;
    } else if (this.mode === 'chase' && s.vehicle) {
      const v = s.vehicle.body;
      const p = new THREE.Vector3(v.pp.x + (v.p.x - v.pp.x) * a, 0, v.pp.z + (v.p.z - v.pp.z) * a);
      const y = s.vehicle.yaw + pl.yaw;
      const want = p.clone().add(new THREE.Vector3(Math.sin(y) * 9, 5.4 - pl.pitch * 5, Math.cos(y) * 9));
      if (this.camPos.distanceTo(want) > 40) this.camPos.copy(want);
      this.camPos.lerp(want, 1 - Math.exp(-dt * 6));
      this.cam.position.copy(this.camPos);
      this.cam.lookAt(p.x - Math.sin(y) * 4, 1.6, p.z - Math.cos(y) * 4);
    } else {
      const d = this.drone;
      if (this.mode === 'orbit') d.yaw += dt * 0.05;
      const c = Math.cos(d.pitch);
      this.camPos.set(d.t.x + Math.sin(d.yaw) * c * d.dist, Math.max(0.8, d.t.y + Math.sin(d.pitch) * d.dist), d.t.z + Math.cos(d.yaw) * c * d.dist);
      this.cam.position.copy(this.camPos);
      this.cam.lookAt(d.t);
      this.reveal(this.cam.position, d.t);
    }
    // 镜头拉得越远，雾越薄，否则整座楼都泡在雾里
    const away = this.camPos.distanceTo(this.lookAtP.set(0, Math.min(this.camPos.y, this.s.sim.height0 * 0.5), 0));
    const thin = this.fog0 * Math.min(1, 90 / Math.max(1, away));
    if (this.post) this.post.look.fogK = thin * 0.42; else (this.scene.fog as THREE.FogExp2).density = thin;
    const q = this.shake.update(dt), damp = this.replay ? 0.5 : 1;
    this.cam.rotateX(q.pitch * damp);
    this.cam.rotateY(q.yaw * damp);
    this.cam.rotateZ(q.roll * damp);
    const far = this.mode === 'fp' && !this.replay;
    const nearP = far ? 0.08 : 0.5;
    if (this.cam.near !== nearP) { this.cam.near = nearP; this.cam.updateProjectionMatrix(); }
    const tags = !this.replay && this.mode !== 'orbit';
    for (const t of this.neighborTags) t.visible = tags && this.mode === 'drone';
    this.truckTag.visible = tags && this.camPos.distanceTo(this.truckTag.position) > 7;
    if (this.truckTag.visible) { const k = clamp(this.camPos.distanceTo(this.truckTag.position) * 0.045, 0.4, 1.6); this.truckTag.scale.set(k * 2, k * 0.5, 1); }
  }

  startReplay(): boolean {
    const s = this.s;
    if (s.collapseTick < 0 && s.lastActive === 0) return false;
    const from = Math.max(0, (s.collapseTick < 0 ? 0 : s.collapseTick) - 90);
    const to = Math.min(s.sim.tick, Math.max(from + 240, Math.min(s.lastActive + 40, from + 1500)));
    this.decor.setReplay(true);
    this.replay = { t: from, from, to, speed: 1, angle: 'orbit', paused: false, ei: 0 };
    this.fx.clear();
    this.aim(null);
    this.arc.visible = false;
    if (this.trail) this.trail.visible = false;
    this.crane.group.visible = false;
    this.breaker.reset();
    for (const e of this.charges.values()) { e.g.visible = false; e.tag.visible = false; }
    for (const t of [...this.itemTags, ...this.items, ...this.ladders]) t.visible = false;
    this.seek(from);
    return true;
  }

  seek(t: number): void {
    const R = this.replay;
    if (!R) return;
    R.t = clamp(t, R.from, R.to);
    R.ei = this.rec.events.findIndex((e) => e.t >= R.t);
    if (R.ei < 0) R.ei = this.rec.events.length;
    this.fx.clear();
  }

  private stepReplay(dt: number): void {
    const R = this.replay!;
    if (!R.paused) R.t = Math.min(R.to, R.t + (dt / DT) * R.speed);
    const ev = this.rec.events;
    let n = 0;
    while (R.ei < ev.length && ev[R.ei].t <= R.t) { const e = ev[R.ei++].e; if (n++ < 60) { this.play(e); this.onReplayEvent?.(e); } }
    let ball: Piece | null = null, veh: Piece | null = null;
    for (const pc of this.s.sim.pieces) {
      const ok = this.rec.pose(pc.id, R.t, _p, _q);
      if (pc.skin === 'ball') { if (ok) { ball = pc; this.replayBall(pc, _p, _q); } continue; }
      if (pc.skin === 'vehicle') { if (ok && this.dozer) { veh = pc; this.dozer.visible = true; this.dozer.position.set(_p.x, _p.y, _p.z); this.dozer.quaternion.set(_q.x, _q.y, _q.z, _q.w); } continue; }
      if (ok) this.pieces.setPose(pc.id, _p, _q); else this.pieces.hide(pc.id);
    }
    if (!ball && this.rball) this.rball.visible = false;
    if (!veh && this.dozer) this.dozer.visible = false;
  }
  onReplayEvent: ((e: FxEvent) => void) | null = null;
  private rball: THREE.Mesh | null = null;
  private replayBall(pc: Piece, p: V3, q: { x: number; y: number; z: number; w: number }): void {
    if (!this.rball) { this.rball = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), propMat(0x4a4d50, { tex: 'steel', rust: 0.6, rough: 0.5, metal: 0.6 })); this.rball.castShadow = true; this.scene.add(this.rball); }
    this.rball.visible = true;
    this.rball.position.set(p.x, p.y, p.z);
    this.rball.quaternion.set(q.x, q.y, q.z, q.w);
    this.rball.scale.setScalar(pc.half.x);
  }

  /** 离开回放，画面恢复到当前状态 */
  stopReplay(): void {
    if (!this.replay) return;
    this.replay = null;
    this.decor.setReplay(false);
    this.fx.clear();
    if (this.rball) this.rball.visible = false;
    for (const pc of this.s.sim.pieces) {
      if (pc.dead >= 0) this.pieces.hide(pc.id);
      else this.pieces.setPose(pc.id, this.s.sim.piecePos(pc), this.s.sim.pieceRot(pc));
    }
  }

  frame(dt: number, alpha: number, fxDt = dt): void {
    this.time += dt;
    waterClock(this.replay ? dt : fxDt);
    this.frames++;
    if (this.previewT >= 0) this.previewT += dt;
    if (this.replay) this.stepReplay(dt);
    else { this.syncPieces(alpha, fxDt); this.syncProps(alpha, dt); }
    if (!this.replay && this.decor.step(fxDt)) this.pieces.moved = true;
    this.camera(alpha, dt);
    this.fx.update(this.replay ? (this.replay.paused ? 0 : dt * this.replay.speed) : fxDt, this.cam);
    const u = this.pieces.uniforms.uStress;
    u.value += ((this.stress && !this.replay ? 1 : 0) - u.value) * Math.min(1, dt * 9);
    if (u.value < 0.002) u.value = 0;
    if (this.frames % 4 === 0) this.pieces.refreshData();
    if (this.pieces.moved && this.frames % SHADOW_EVERY[this.quality] === 0) { this.renderer.shadowMap.needsUpdate = true; this.pieces.moved = false; }
    if (this.sky.update(dt)) this.scene.environment = this.sky.env;
    this.post?.pace(dt, this.dust);
    if (this.post) this.post.render(this.scene, this.cam, this.dust, dt); else this.renderer.render(this.scene, this.cam);
  }

  /** 屏幕坐标（-1..1）→ 射线 */
  ray(nx: number, ny: number): { o: V3; d: V3 } {
    this.cam.updateMatrixWorld();
    const d = new THREE.Vector3(nx, ny, 0.5).unproject(this.cam).sub(this.cam.position).normalize();
    return { o: { x: this.cam.position.x, y: this.cam.position.y, z: this.cam.position.z }, d: { x: d.x, y: d.y, z: d.z } };
  }
  get camAt(): V3 { return { x: this.camPos.x, y: this.camPos.y, z: this.camPos.z }; }

  dispose(): void {
    this.pieces.dispose();
    this.decor.dispose();
    this.fx.dispose();
    this.dust?.dispose();
    this.post?.dispose();
    this.scene.remove(this.sky.mesh);
    this.sky.dispose();
    disposeTree(this.scene);
    this.marks.dispose();
  }
}
