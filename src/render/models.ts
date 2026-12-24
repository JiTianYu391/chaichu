import * as THREE from 'three';
import { type Fin, Kit, fin } from './kit';
import { matQuality } from './mats';

// ───────────── 饰面 ─────────────
const RUBBER = fin(0x1d1e20, { rough: 0.95 });
const BLACK = fin(0x17181a, { rough: 0.55 });
const PLASTIC = fin(0x2a2c30, { rough: 0.7 });
const FRAME = fin(0x34373b, { tex: 'steel', rough: 0.7, metal: 0.3, rust: 0.25 });
const STEEL = fin(0x9aa0a4, { tex: 'steel', rough: 0.4, metal: 0.75, rust: 0.12 });
const CHROME = fin(0xd6dade, { rough: 0.16, metal: 0.95 });
const RIM = fin(0xa7abad, { rough: 0.35, metal: 0.75 });
const GLASS = fin(0x0e1518, { rough: 0.05, metal: 0.55 });
const YEL = fin(0xe0a21a, { tex: 'steel', rough: 0.42, metal: 0.15, rust: 0.16 });
const RED = fin(0xa92a1b, { tex: 'steel', rough: 0.36, metal: 0.2, rust: 0.1 });
const BLUE = fin(0x2c5f8c, { tex: 'steel', rough: 0.42, metal: 0.15, rust: 0.14 });
const WHITE = fin(0xd9dad4, { rough: 0.5 });
const HEAD = fin(0xfff3d6, { rough: 0.15, emissive: 0xffe2ac, glow: 0.8 });
const TAIL = fin(0x9c1410, { rough: 0.2, emissive: 0x7a0c08, glow: 0.8 });
const AMBER = fin(0xff9a1c, { rough: 0.2, emissive: 0xff7a10, glow: 1.4 });
const PLATE = fin(0x1d4fa3, { rough: 0.45 });
const ASH = fin(0xb07c45, { tex: 'wood', rough: 0.6, scale: 3 });
const LEATHER = fin(0xb68646, { tex: 'plaster', rough: 0.85, scale: 7 });
const PALM = fin(0x5b4a38, { tex: 'plaster', rough: 0.9, scale: 9 });
const SLEEVE = fin(0x2b3a4e, { tex: 'plaster', rough: 0.95, scale: 5 });
const HIVIS = fin(0xd9dcc8, { rough: 0.4 });

type Q3 = readonly [number, number, number];

/** 轮胎 + 轮毂，轴向 X，外侧朝 sx 方向 */
function wheel(k: Kit, x: number, y: number, z: number, r: number, w: number, sx: number): void {
  const h = w / 2;
  k.lathe([[r * 0.6, -h * 0.9], [r * 0.86, -h], [r * 0.97, -h * 0.8], [r, -h * 0.35], [r, h * 0.35], [r * 0.97, h * 0.8], [r * 0.86, h], [r * 0.6, h * 0.9]], 'x', RUBBER, x, y, z);
  const n = matQuality() === 'low' ? 0 : 26;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; for (const s of [-1, 1]) k.box(h * 0.72, 0.022, r * 0.13, RUBBER, x + s * h * 0.42, y + Math.cos(a + s * 0.06) * r, z + Math.sin(a + s * 0.06) * r, Math.PI + a + s * 0.06); }
  k.lathe([[r * 0.63, -h * 0.2 * sx], [r * 0.62, h * 0.8 * sx], [r * 0.55, h * 0.72 * sx], [r * 0.5, h * 0.25 * sx], [r * 0.2, h * 0.42 * sx], [r * 0.18, h * 0.62 * sx], [0, h * 0.66 * sx]], 'x', RIM, x, y, z);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; k.box(0.012, r * 0.13, r * 0.13, BLACK, x + sx * h * 0.36, y + Math.cos(a) * r * 0.36, z + Math.sin(a) * r * 0.36, a); }
}

/** 履带总成：链板一块块绕着驱动轮、引导轮排开 */
function crawler(k: Kit, x: number, len: number, h: number, w: number, z0 = 0): void {
  const r = h / 2 - 0.03, L = len - h, per = 2 * L + 2 * Math.PI * r;
  const n = Math.round(per / (matQuality() === 'low' ? 0.34 : 0.2)), pitch = per / n;
  for (const s of [-1, 1]) {
    const X = s * x;
    for (let i = 0; i < n; i++) {
      let d = (i + 0.5) * pitch, y = 0, z = 0, a = 0;
      if (d < L) { z = -L / 2 + d; y = r; a = 0; } else if ((d -= L) < Math.PI * r) { a = d / r; z = L / 2 + Math.sin(a) * r; y = Math.cos(a) * r; } else if ((d -= Math.PI * r) < L) { z = L / 2 - d; y = -r; a = Math.PI; } else { d -= L; a = Math.PI + d / r; z = -L / 2 + Math.sin(a) * r; y = Math.cos(a) * r; }
      k.at(X, h / 2 + y, z0 + z, a, 0, 0, () => { k.box(w, 0.045, pitch * 0.9, FRAME); k.box(w, 0.035, 0.03, FRAME, 0, 0.035, 0); });
    }
    k.rbox(w * 0.5, h * 0.42, L * 0.96, 0.04, YEL, X, h / 2, z0);
    k.lathe([[r * 0.9, -w * 0.18], [r * 0.9, w * 0.18], [r * 0.6, w * 0.24], [r * 0.25, w * 0.3], [0, w * 0.3]], 'x', FRAME, X, h / 2, z0 + L / 2);
    k.lathe([[0, -w * 0.3], [r * 0.25, -w * 0.3], [r * 0.6, -w * 0.24], [r * 0.9, -w * 0.18], [r * 0.9, w * 0.18], [r * 0.6, w * 0.24], [r * 0.25, w * 0.3], [0, w * 0.3]], 'x', FRAME, X, h / 2, z0 - L / 2);
    const m = Math.max(4, Math.round(L / 0.42));
    for (let i = 0; i < m; i++) k.cyl(h * 0.13, h * 0.13, w * 0.7, 'x', STEEL, X, h * 0.19, z0 + ((i + 0.5) / m - 0.5) * L * 0.92, 10);
    k.cyl(h * 0.08, h * 0.08, w * 0.7, 'x', STEEL, X, h * 0.83, z0, 10);
  }
}

/** 文字贴片（车门、机身上的公司名） */
export function decal(text: string, w: number, h: number, color = '#f4efe2', bg = ''): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 512; c.height = Math.max(32, Math.round((512 * h) / w));
  const g = c.getContext('2d')!;
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); }
  g.fillStyle = color;
  g.font = `800 ${Math.round(Math.min(c.height * 0.74, (512 / Math.max(1, text.length)) * 0.94))}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, c.height * 0.54);
  // 掉漆
  if (!bg) { g.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 90; i++) { g.globalAlpha = 0.5; g.fillRect((i * 97) % 512, (i * 53) % c.height, 1 + (i % 4), 1 + (i % 3)); } }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const o = { map: t, transparent: !bg, polygonOffset: true, polygonOffsetFactor: -2 };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), matQuality() === 'low' ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial({ ...o, roughness: 0.6 }));
  m.receiveShadow = true;
  return m;
}

/** 公司皮卡，车头朝 -Z：单排座、敞开货斗 */
export function pickup(): THREE.Group {
  const k = new Kit(), P = RED;
  const s = new THREE.Shape();
  s.moveTo(-2.52, 0.5);
  s.lineTo(-2.11, 0.5); s.absarc(-1.62, 0.42, 0.5, Math.PI - 0.16, 0.16, true);
  s.lineTo(1.01, 0.46); s.absarc(1.5, 0.42, 0.5, Math.PI - 0.08, 0.08, true);
  s.lineTo(2.55, 0.5); s.lineTo(2.58, 1.13); s.lineTo(0.72, 1.13); s.lineTo(0.66, 1.1); s.lineTo(-0.95, 1.08); s.lineTo(-2.28, 0.97); s.lineTo(-2.5, 0.86);
  for (const x of [-0.92, 0.92]) k.side(s, 0.09, P, x, 0.018);
  k.box(1.5, 0.22, 4.8, FRAME, 0, 0.5, 0);
  k.side([[-2.5, 0.6], [-2.52, 0.86], [-2.3, 0.985], [-0.95, 1.095], [-0.95, 0.6]], 1.8, P, 0, 0.03);
  k.side([[-2.2, 0.96], [-2.16, 1.01], [-1.0, 1.115], [-1.0, 1.05]], 1.1, P, 0, 0.03); // 机盖筋
  k.box(1.76, 0.5, 1.55, P, 0, 0.84, -0.16);
  // 驾驶室
  k.side([[-0.98, 1.09], [-0.44, 1.7], [0.48, 1.72], [0.6, 1.09]], 1.6, GLASS, 0, 0.03);
  k.rbox(1.64, 0.08, 1.08, 0.035, P, 0, 1.745, 0.02);
  for (const x of [-1, 1]) {
    const V = (a: number, b: number, c: number): THREE.Vector3 => new THREE.Vector3(x * a, b, c);
    k.bar(V(0.83, 1.09, -1.0), V(0.79, 1.72, -0.44), 0.036, P, 8).bar(V(0.83, 1.09, 0.62), V(0.79, 1.72, 0.5), 0.05, P, 8).bar(V(0.79, 1.72, -0.46), V(0.79, 1.72, 0.52), 0.036, P, 8).bar(V(0.84, 1.1, -1.0), V(0.84, 1.1, 0.64), 0.022, BLACK, 6).bar(V(0.82, 1.1, -0.62), V(0.8, 1.52, -0.6), 0.014, BLACK, 6);
    k.box(0.012, 0.5, 0.012, BLACK, x * 0.968, 0.8, -0.88).box(0.012, 0.5, 0.012, BLACK, x * 0.968, 0.8, 0.6).box(0.012, 0.012, 1.48, BLACK, x * 0.968, 0.555, -0.14);
    k.rbox(0.03, 0.035, 0.17, 0.012, CHROME, x * 0.985, 0.98, 0.42);
    k.rbox(0.1, 0.17, 0.14, 0.03, PLASTIC, x * 1.1, 1.22, -0.82).box(0.16, 0.025, 0.03, PLASTIC, x * 0.98, 1.15, -0.82).box(0.085, 0.14, 0.01, CHROME, x * 1.1, 1.22, -0.748);
    for (const [z, y] of [[-1.62, 0.42], [1.5, 0.42]]) { // 轮眉
      const p: Q3[] = [];
      for (let i = 0; i <= 10; i++) { const a = 0.1 + (i / 10) * (Math.PI - 0.2); p.push([x * 0.965, y + Math.sin(a) * 0.5, z + Math.cos(a) * 0.5]); }
      k.tube(p, 0.028, PLASTIC, 6);
      wheel(k, x * 0.82, 0.41, z, 0.41, 0.27, x);
      k.box(0.24, 0.24, 0.015, RUBBER, x * 0.82, 0.32, z + 0.52);
    }
    k.rbox(0.3, 0.17, 0.1, 0.03, HEAD, x * 0.73, 0.79, -2.5).rbox(0.36, 0.22, 0.05, 0.03, CHROME, x * 0.73, 0.79, -2.49).rbox(0.14, 0.09, 0.06, 0.02, AMBER, x * 0.73, 0.49, -2.66);
    k.rbox(0.1, 0.3, 0.06, 0.02, TAIL, x * 0.88, 0.88, 2.57);
    k.rbox(0.16, 0.03, 1.4, 0.012, STEEL, x * 0.98, 0.4, -0.15); // 踏板
    k.bar(V(0.86, 1.14, 0.75), V(0.86, 1.14, 2.52), 0.028, PLASTIC, 6);
  }
  k.box(1.12, 0.2, 0.05, BLACK, 0, 0.79, -2.52);
  for (let i = 0; i < 4; i++) k.box(1.1, 0.018, 0.03, CHROME, 0, 0.72 + i * 0.047, -2.55);
  k.rbox(1.94, 0.2, 0.2, 0.06, PLASTIC, 0, 0.5, -2.6).rbox(0.44, 0.14, 0.02, 0.01, PLATE, 0, 0.52, -2.71);
  k.rbox(1.86, 0.13, 0.2, 0.04, STEEL, 0, 0.48, 2.66).rbox(0.44, 0.14, 0.02, 0.01, PLATE, 0, 0.7, 2.6);
  k.bar(new THREE.Vector3(-0.3, 1.13, -0.98), new THREE.Vector3(0.25, 1.15, -0.95), 0.01, BLACK).bar(new THREE.Vector3(0.1, 1.13, -0.98), new THREE.Vector3(0.62, 1.16, -0.94), 0.01, BLACK);
  // 货斗
  k.box(1.76, 0.05, 1.82, PLASTIC, 0, 0.74, 1.62);
  for (let i = -4; i <= 4; i++) k.box(0.06, 0.03, 1.8, PLASTIC, i * 0.19, 0.775, 1.62);
  k.rbox(1.76, 0.52, 0.06, 0.02, P, 0, 0.87, 2.54).rbox(1.76, 0.44, 0.05, 0.02, P, 0, 0.92, 0.74).rbox(0.26, 0.06, 0.02, 0.01, BLACK, 0, 1.03, 2.575);
  // 货架与警示灯
  for (const x of [-0.84, 0.84]) k.bar(new THREE.Vector3(x, 1.12, 0.8), new THREE.Vector3(x * 0.98, 1.86, 0.8), 0.028, BLACK, 8);
  k.bar(new THREE.Vector3(-0.83, 1.86, 0.8), new THREE.Vector3(0.83, 1.86, 0.8), 0.028, BLACK, 8).bar(new THREE.Vector3(-0.84, 1.5, 0.8), new THREE.Vector3(0.84, 1.5, 0.8), 0.018, BLACK, 6);
  k.rbox(0.9, 0.05, 0.24, 0.02, PLASTIC, 0, 1.81, 0).rbox(0.38, 0.1, 0.2, 0.045, AMBER, -0.24, 1.88, 0).rbox(0.38, 0.1, 0.2, 0.045, AMBER, 0.24, 1.88, 0);
  // 车上的家伙：工具箱、撬棍、绳盘、油桶、木方
  k.rbox(1.5, 0.36, 0.42, 0.03, STEEL, 0, 0.97, 1.02).box(1.52, 0.02, 0.44, CHROME, 0, 1.13, 1.02).rbox(0.1, 0.05, 0.03, 0.01, BLACK, -0.35, 1.05, 1.25).rbox(0.1, 0.05, 0.03, 0.01, BLACK, 0.35, 1.05, 1.25);
  for (let i = 0; i < 3; i++) k.put(new THREE.TorusGeometry(0.2 - i * 0.012, 0.022, 7, 20), fin(0xb9a06a, { rough: 0.95 }), -0.55, 0.83 + i * 0.04, 1.95, Math.PI / 2);
  k.rbox(0.17, 0.42, 0.32, 0.035, fin(0x3f5a34, { rough: 0.6, metal: 0.2 }), 0.68, 0.99, 1.55).box(0.03, 0.05, 0.16, BLACK, 0.68, 1.22, 1.55);
  k.at(0.12, 0.86, 1.95, 0, 0.2, 0, () => { k.cyl(0.022, 0.022, 1.0, 'z', ASH, 0, 0, 0, 8).rbox(0.26, 0.11, 0.11, 0.02, STEEL, 0, 0, -0.5); });
  for (let i = 0; i < 3; i++) k.box(0.09, 0.06, 1.5, ASH, 0.34 + i * 0.1, 0.82, 1.72, 0, 0.02 * i);
  k.tube([[-0.86, 1.1, -0.9], [-0.88, 1.5, -0.94], [-0.88, 1.98, -0.98]], 0.006, BLACK, 4);
  const g = k.done();
  for (const x of [-1, 1]) { const d = decal('铁砧拆除', 0.92, 0.2); d.position.set(x * 0.984, 0.79, -0.18); d.rotation.y = (x * Math.PI) / 2; g.add(d); }
  return g;
}

/** 推土机，铲刀朝 -Z */
export function dozerModel(): THREE.Group {
  const k = new Kit();
  crawler(k, 0.85, 3, 0.85, 0.5);
  k.rbox(1.15, 0.4, 2.6, 0.05, FRAME, 0, 0.62, 0.05);
  // 机罩
  k.side([[-1.42, 0.78], [-1.42, 1.36], [-1.3, 1.46], [0.3, 1.52], [0.3, 0.78]], 1.12, YEL, 0, 0.05);
  k.box(1.0, 0.62, 0.05, BLACK, 0, 1.08, -1.46);
  for (let i = 0; i < 7; i++) k.box(0.98, 0.022, 0.05, YEL, 0, 0.82 + i * 0.085, -1.48, 0.5);
  for (const x of [-1, 1]) for (let i = 0; i < 8; i++) k.box(0.02, 0.3, 0.035, BLACK, x * 0.605, 1.14, -1.05 + i * 0.1);
  k.cyl(0.055, 0.055, 0.6, 'y', FRAME, 0.32, 1.76, -0.75, 12).cyl(0.075, 0.075, 0.3, 'y', FRAME, 0.32, 1.72, -0.75, 12).cyl(0.09, 0.09, 0.16, 'y', BLACK, -0.3, 1.62, -0.6, 14);
  // 驾驶室
  k.rbox(1.3, 0.55, 1.35, 0.05, YEL, 0, 1.05, 0.92);
  k.box(1.14, 0.8, 1.06, GLASS, 0, 1.74, 0.84);
  for (const x of [-1, 1]) for (const z of [0.3, 1.38]) k.rbox(0.08, 0.9, 0.08, 0.02, BLACK, x * 0.58, 1.74, z);
  k.rbox(1.42, 0.1, 1.38, 0.04, YEL, 0, 2.2, 0.84).rbox(1.3, 0.05, 0.05, 0.015, BLACK, 0, 1.35, 0.29);
  for (const x of [-0.5, 0.5]) k.rbox(0.18, 0.12, 0.1, 0.03, BLACK, x, 2.3, 0.22).rbox(0.14, 0.085, 0.03, 0.01, HEAD, x, 2.3, 0.17);
  k.cyl(0.07, 0.06, 0.12, 'y', AMBER, 0, 2.31, 1.2, 12);
  for (const x of [-1, 1]) {
    k.rbox(0.52, 0.04, 2.4, 0.015, YEL, x * 0.85, 0.93, 0.15);
    k.loop([[x * 1.02, 0.95, 0.4], [x * 1.02, 1.5, 0.4], [x * 1.02, 1.5, 1.3], [x * 1.02, 0.95, 1.3]], 0.018, BLACK);
    // 顶推臂与油缸
    k.rbox(0.15, 0.22, 1.9, 0.04, YEL, x * 1.2, 0.5, -1.0);
    k.cyl(0.06, 0.06, 0.5, 'z', YEL, x * 0.62, 0.92, -1.32, 12).cyl(0.032, 0.032, 0.28, 'z', CHROME, x * 0.62, 0.92, -1.66, 10);
    k.tube([[x * 0.55, 1.05, -1.1], [x * 0.7, 1.22, -1.3], [x * 0.66, 1.0, -1.5]], 0.014, RUBBER, 5);
  }
  // 弧形铲刀：背筋、刀刃、侧板
  const arc: [number, number][] = [], back: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; const z = -2.02 + Math.sin(t * Math.PI) * 0.16 - (t > 0.75 ? (t - 0.75) * 0.3 : 0); arc.push([z, 0.17 + t * 1.05]); back.unshift([z + 0.07, 0.17 + t * 1.05]); }
  k.side([...arc, ...back], 2.76, YEL, 0, 0.008);
  k.box(2.8, 0.14, 0.05, STEEL, 0, 0.18, -2.0);
  for (const x of [-1, 1]) k.box(0.05, 1.1, 0.3, YEL, x * 1.4, 0.72, -1.92);
  for (const x of [-0.9, -0.3, 0.3, 0.9]) k.box(0.06, 0.85, 0.12, YEL, x, 0.68, -1.78);
  // 尾部松土器
  k.rbox(1.3, 0.2, 0.2, 0.04, YEL, 0, 0.75, 1.78);
  for (const x of [-0.45, 0, 0.45]) k.side([[1.75, 0.8], [1.86, 0.8], [1.95, 0.3], [1.86, 0.18], [1.84, 0.34]], 0.07, STEEL, x, 0.01);
  const g = k.done();
  for (const x of [-1, 1]) { const d = decal('铁砧拆除', 0.8, 0.16, '#26282b'); d.position.set(x * 0.612, 1.36, -0.55); d.rotation.y = (x * Math.PI) / 2; g.add(d); }
  return g;
}

/** 液压破碎锤底盘与上车体；大臂铰点在 (0, 1.7, -0.7) */
export function excavatorBase(): THREE.Group {
  const k = new Kit();
  crawler(k, 0.95, 3.2, 0.8, 0.55);
  k.rbox(1.5, 0.34, 1.7, 0.05, FRAME, 0, 0.6, 0).cyl(0.62, 0.62, 0.16, 'y', FRAME, 0, 0.84, 0, 28);
  k.rbox(2.12, 0.2, 2.7, 0.05, FRAME, 0, 1.0, 0.38);
  // 配重与机罩
  k.side([[1.1, 1.08], [1.1, 1.95], [1.55, 1.92], [1.86, 1.72], [1.92, 1.4], [1.84, 1.1]], 2.1, YEL, 0, 0.06);
  k.rbox(2.08, 0.8, 1.2, 0.06, YEL, 0, 1.5, 0.62).rbox(1.0, 0.75, 1.25, 0.05, YEL, 0.53, 1.45, -0.5);
  for (const x of [-1, 1]) for (let i = 0; i < 6; i++) k.box(0.02, 0.4, 0.05, BLACK, x * 1.045, 1.52, 0.3 + i * 0.12);
  k.cyl(0.05, 0.05, 0.42, 'y', FRAME, 0.65, 2.1, 0.75, 12).rbox(0.7, 0.05, 0.5, 0.02, BLACK, -0.3, 1.93, 0.75);
  k.loop([[1.0, 1.86, -1.05], [1.0, 2.2, -1.05], [1.0, 2.2, 0.35], [1.0, 1.9, 0.35]], 0.018, BLACK);
  // 驾驶室：骨架 + 大玻璃
  k.rbox(0.92, 0.5, 1.3, 0.04, YEL, -0.58, 1.32, -0.5);
  k.side([[-1.12, 1.55], [-1.02, 2.5], [0.1, 2.54], [0.12, 1.55]], 0.82, GLASS, -0.58, 0.02);
  for (const x of [-1.01, -0.15]) {
    k.bar(new THREE.Vector3(x, 1.52, -1.14), new THREE.Vector3(x, 2.54, -1.04), 0.03, BLACK, 6).bar(new THREE.Vector3(x, 1.52, 0.14), new THREE.Vector3(x, 2.56, 0.12), 0.04, BLACK, 6).bar(new THREE.Vector3(x, 1.52, -0.52), new THREE.Vector3(x, 2.56, -0.5), 0.022, BLACK, 6);
  }
  k.rbox(0.96, 0.08, 1.28, 0.035, YEL, -0.58, 2.58, -0.46).rbox(0.2, 0.12, 0.1, 0.03, BLACK, -0.75, 2.68, -0.98).rbox(0.15, 0.08, 0.03, 0.01, HEAD, -0.75, 2.68, -1.04).cyl(0.06, 0.05, 0.11, 'y', AMBER, -0.4, 2.68, -0.05, 12);
  k.rbox(0.03, 0.03, 0.2, 0.01, CHROME, -1.05, 1.7, -0.25).rbox(0.06, 0.24, 0.16, 0.02, PLASTIC, -1.18, 2.1, -1.1);
  // 大臂座
  for (const x of [-0.24, 0.24]) k.side([[-0.98, 1.1], [-0.92, 1.85], [-0.62, 1.88], [-0.1, 1.1]], 0.08, YEL, x + 0.0, 0.015);
  const g = k.done();
  const d = decal('铁砧拆除', 1.2, 0.26, '#26282b');
  d.position.set(0, 1.5, 1.965); d.rotation.x = 0;
  g.add(d);
  return g;
}

/** 臂节：Y 为长度方向、标称长 1，Z 为厚度；kind 决定形状 */
export function limbModel(kind: 'boom' | 'stick' | 'hammer' | 'bit'): THREE.Group {
  const k = new Kit();
  if (kind === 'boom') {
    k.side([[-0.16, -0.03], [-0.3, 0.42], [-0.26, 0.6], [-0.14, 1.02], [0.12, 1.02], [0.12, 0.55], [0.17, 0.4], [0.16, -0.03]], 0.34, YEL, 0, 0.012);
    k.box(0.4, 0.012, 0.42, YEL, 0, 0.45, -0.06).tube([[0.2, 0.05, -0.12], [0.2, 0.42, -0.27], [0.2, 0.98, -0.12]], 0.02, STEEL, 5).tube([[-0.2, 0.05, -0.12], [-0.2, 0.42, -0.27], [-0.2, 0.98, -0.12]], 0.02, STEEL, 5);
  } else if (kind === 'stick') {
    k.side([[-0.3, -0.12], [-0.2, 0.05], [-0.1, 1.0], [0.1, 1.02], [0.15, 0.05], [0.05, -0.1]], 0.27, YEL, 0, 0.012);
    k.tube([[0.15, 0.0, -0.18], [0.16, 0.5, -0.16], [0.15, 0.95, -0.11]], 0.018, STEEL, 5);
  } else if (kind === 'hammer') {
    k.box(0.3, 1.0, 0.36, FRAME, 0, 0.5, 0).box(0.06, 0.94, 0.46, BLACK, 0.17, 0.5, 0).box(0.06, 0.94, 0.46, BLACK, -0.17, 0.5, 0);
    for (const y of [0.12, 0.5, 0.88]) for (const z of [-0.16, 0.16]) for (const x of [-0.21, 0.21]) k.cyl(0.03, 0.03, 0.03, 'x', STEEL, x, y, z, 6);
    k.cyl(0.12, 0.15, 0.1, 'y', FRAME, 0, 1.0, 0, 14);
  } else k.lathe([[0.085, -0.1], [0.085, 0.72], [0.07, 0.8], [0.012, 1.0], [0, 1.0]], 'y', STEEL, 0, 0, 0, 16);
  return k.done();
}
/** 油缸：缸筒与活塞杆，标称长 1 */
export function ramModel(r: number): { barrel: THREE.Group; rod: THREE.Group } {
  const a = new Kit(), b = new Kit();
  a.cyl(r, r, 1, 'y', YEL, 0, 0.5, 0, 14).cyl(r * 1.18, r * 1.18, 0.05, 'y', YEL, 0, 0.98, 0, 14);
  b.cyl(r * 0.55, r * 0.55, 1, 'y', CHROME, 0, 0.5, 0, 12);
  return { barrel: a.done(), rod: b.done() };
}
export function pinModel(r: number, w: number): THREE.Group { const k = new Kit(); k.cyl(r, r, w, 'x', STEEL, 0, 0, 0, 16).cyl(r * 0.6, r * 0.6, w * 1.08, 'x', FRAME, 0, 0, 0, 12); return k.done(); }

/** 履带吊下车与上车，吊臂根部在 -Z 侧 */
export function craneBase(): THREE.Group {
  const k = new Kit();
  crawler(k, 1.4, 4.4, 1, 0.7);
  k.rbox(2.2, 0.4, 2.2, 0.06, FRAME, 0, 0.75, 0).cyl(0.85, 0.85, 0.2, 'y', FRAME, 0, 1.05, 0, 32);
  k.rbox(2.7, 0.24, 4.2, 0.05, FRAME, 0, 1.26, 0.35);
  k.rbox(1.1, 1.1, 2.7, 0.06, BLUE, 0.78, 1.92, 0.35).rbox(1.1, 1.0, 1.7, 0.06, BLUE, -0.78, 1.87, 1.05);
  for (const x of [-1, 1]) for (let i = 0; i < 9; i++) k.box(0.02, 0.5, 0.06, BLACK, x * 1.335, 1.95, 0.55 + i * 0.13);
  // 叠放的配重块
  for (let i = 0; i < 4; i++) k.rbox(2.8, 0.34, 0.75, 0.05, FRAME, 0, 1.55 + i * 0.36, 2.35);
  // 驾驶室
  k.rbox(0.95, 0.4, 1.5, 0.05, BLUE, -0.86, 1.55, -1.15);
  k.side([[-1.98, 1.72], [-1.72, 2.78], [-0.44, 2.8], [-0.42, 1.72]], 0.86, GLASS, -0.86, 0.02);
  for (const x of [-1.31, -0.41]) k.bar(new THREE.Vector3(x, 1.7, -1.99), new THREE.Vector3(x, 2.8, -1.74), 0.032, BLACK, 6).bar(new THREE.Vector3(x, 1.7, -0.42), new THREE.Vector3(x, 2.82, -0.42), 0.04, BLACK, 6).bar(new THREE.Vector3(x, 1.7, -1.1), new THREE.Vector3(x, 2.82, -1.08), 0.024, BLACK, 6);
  k.rbox(1.0, 0.08, 1.42, 0.035, BLUE, -0.86, 2.85, -1.06).cyl(0.06, 0.05, 0.12, 'y', AMBER, -0.86, 2.95, -0.7, 12);
  // 卷扬筒与人字架
  for (const z of [-0.25, 0.45]) { k.cyl(0.26, 0.26, 0.55, 'x', fin(0x4a4540, { rough: 0.6, metal: 0.5 }), -0.08, 1.75, z, 20); for (const x of [-0.36, 0.2]) k.cyl(0.36, 0.36, 0.04, 'x', BLUE, x, 1.75, z, 20); }
  for (const x of [-0.55, 0.55]) k.bar(new THREE.Vector3(x, 1.4, 0.2), new THREE.Vector3(x * 0.6, 4.1, 1.5), 0.06, BLUE, 8).bar(new THREE.Vector3(x, 1.4, 2.0), new THREE.Vector3(x * 0.6, 4.1, 1.5), 0.05, BLUE, 8);
  k.bar(new THREE.Vector3(-0.4, 4.1, 1.5), new THREE.Vector3(0.4, 4.1, 1.5), 0.06, STEEL, 8);
  k.loop([[1.3, 2.5, -0.9], [1.3, 2.95, -0.9], [1.3, 2.95, 1.6], [1.3, 2.5, 1.6]], 0.02, BLACK);
  const g = k.done();
  const d = decal('铁砧拆除', 1.7, 0.36);
  d.position.set(1.36, 2.15, -0.1); d.rotation.y = Math.PI / 2;
  g.add(d);
  return g;
}
/** 格构吊臂节：四根主弦 + 斜腹杆，1×1×1；r0 为下端收口比例 */
export function latticeGeometry(r0 = 1, r1 = 1): THREE.BufferGeometry {
  const k = new Kit(), f = fin(0xc8452a);
  const V = (x: number, y: number, z: number): THREE.Vector3 => { const s = r0 + (r1 - r0) * y; return new THREE.Vector3(x * 0.5 * s, y, z * 0.5 * s); };
  const C: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  C.forEach(([x, z], i) => {
    const [u, w] = C[(i + 1) % 4];
    k.bar(V(x, 0, z), V(x, 1, z), 0.05, f, 6).bar(V(x, 0, z), V(u, 0.5, w), 0.026, f, 5).bar(V(u, 0.5, w), V(x, 1, z), 0.026, f, 5).bar(V(x, 0, z), V(u, 0, w), 0.022, f, 4);
  });
  return k.single();
}
export function sheaveModel(): THREE.Group {
  const k = new Kit();
  for (const x of [-0.09, 0.09]) k.lathe([[0.05, -0.04], [0.3, -0.04], [0.26, 0], [0.3, 0.04], [0.05, 0.04]], 'x', STEEL, x, 0, 0, 22);
  k.box(0.05, 0.5, 0.36, FRAME, 0.19, -0.05, 0).box(0.05, 0.5, 0.36, FRAME, -0.19, -0.05, 0).cyl(0.05, 0.05, 0.46, 'x', FRAME, 0, 0, 0, 10);
  return k.done();
}
/** 铸钢落锤球，半径 1，顶上有吊耳 */
export function ballModel(): THREE.Group {
  const k = new Kit(), f = fin(0x4c4a47, { tex: 'steel', rough: 0.55, metal: 0.6, rust: 0.7, scale: 0.7 });
  k.put(new THREE.SphereGeometry(1, 36, 24), f).cyl(0.34, 0.3, 0.18, 'y', f, 0, 1.0, 0, 20).put(new THREE.TorusGeometry(0.17, 0.055, 8, 18), STEEL, 0, 1.2, 0);
  k.lathe([[1.0, -0.05], [1.012, 0], [1.0, 0.05]], 'y', f, 0, 0, 0, 40);
  return k.done();
}

// ───────────── 第一人称手持 ─────────────

/** 戴手套的手，握住沿 Y 轴、半径 rg 的杆；掌心在 +X·s 侧，前臂伸向 elbow */
function grip(k: Kit, rg: number, y: number, s: 1 | -1, elbow: Q3): void {
  const r = rg + 0.016;
  k.at(0, y, 0, 0, 0, 0, () => {
    for (let i = 0; i < 4; i++) {
      const p: Q3[] = [], yy = -0.041 + i * 0.027, len = [2.75, 3.2, 3.15, 2.8][i];
      for (let j = 0; j <= 7; j++) { const a = -0.15 + (j / 7) * len; p.push([s * Math.cos(a) * r * (j === 0 ? 1.25 : 1), yy + (i - 1.5) * 0.001 * j, -Math.sin(a) * r]); }
      k.tube(p, i === 0 ? 0.0125 : 0.0142, LEATHER, 8);
      const e = p[7]; k.put(new THREE.SphereGeometry(0.0142, 8, 6), LEATHER, ...e);
      const m = p[3]; k.put(new THREE.SphereGeometry(0.0163, 8, 6), PALM, ...m); // 指节护垫
    }
    k.tube([[s * (r + 0.022), 0.02, 0.012], [s * (r + 0.004), 0.05, 0.03], [s * 0.004, 0.062, r + 0.004], [-s * (r * 0.75), 0.05, r * 0.75]], 0.0158, LEATHER, 8);
    k.put(new THREE.SphereGeometry(0.0158, 8, 6), LEATHER, -s * (r * 0.75), 0.05, r * 0.75);
    k.rbox(0.036, 0.112, 0.078, 0.017, LEATHER, s * (r + 0.016), -0.002, 0.012, 0, s * -0.2);
    k.rbox(0.012, 0.07, 0.05, 0.005, PALM, s * (r + 0.036), 0.0, 0.01, 0, s * -0.2);
    // 腕口、袖子
    const w = new THREE.Vector3(s * (r + 0.024), -0.02, 0.036), e = new THREE.Vector3(...elbow), d = e.clone().sub(w).normalize();
    const at = (t: number): THREE.Vector3 => w.clone().addScaledVector(d, t);
    const cone = (t0: number, t1: number, r0: number, r1: number, f: Fin): void => { const c = at((t0 + t1) / 2); const g = new THREE.CylinderGeometry(r1, r0, t1 - t0, 16).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)); k.put(g, f, c.x, c.y, c.z); };
    cone(-0.01, 0.05, 0.03, 0.034, LEATHER); cone(0.045, 0.1, 0.041, 0.047, LEATHER); cone(0.05, 0.062, 0.044, 0.045, PALM);
    const L = w.distanceTo(e);
    cone(0.09, L, 0.042, 0.062, SLEEVE); cone(0.17, 0.2, 0.051, 0.052, HIVIS); cone(0.23, 0.26, 0.053, 0.055, HIVIS);
  });
}

export function hammerModel(): THREE.Group {
  const k = new Kit();
  // 木柄：中段略细、末端鼓起
  k.at(0, 0, 0, 0, 0, 0, () => { k.lathe([[0.0, -0.4], [0.026, -0.395], [0.029, -0.36], [0.022, -0.28], [0.02, 0], [0.021, 0.3], [0.025, 0.46], [0.025, 0.66], [0, 0.665]], 'y', ASH, 0, 0, 0, 16); });
  k.lathe([[0.0225, -0.3], [0.0245, -0.29], [0.0245, -0.13], [0.0225, -0.12]], 'y', RUBBER, 0, 0, 0, 14);
  // 八角锤头：中段收腰、两端锤面磨亮
  const head = (r: number, f: Fin, z0: number, z1: number, r1 = r): void => { const g = new THREE.CylinderGeometry(r1, r, z1 - z0, 8).rotateY(Math.PI / 8).rotateX(Math.PI / 2); k.put(g, f, 0, 0.56, (z0 + z1) / 2); };
  const HD = fin(0x3b3d40, { tex: 'steel', rough: 0.5, metal: 0.7, rust: 0.4, scale: 3 });
  head(0.07, HD, -0.07, 0.07); head(0.07, HD, 0.07, 0.1, 0.08); head(0.08, HD, -0.1, -0.07, 0.07); head(0.08, HD, 0.1, 0.155); head(0.08, HD, -0.155, -0.1); head(0.08, STEEL, 0.155, 0.168, 0.07); head(0.07, STEEL, -0.168, -0.155, 0.08);
  k.box(0.05, 0.01, 0.06, STEEL, 0, 0.637, 0);
  grip(k, 0.022, 0.2, 1, [0.3, -0.42, 0.42]);
  grip(k, 0.026, -0.2, -1, [-0.34, -0.36, 0.42]);
  return k.done(false);
}

export function remoteModel(color: number): THREE.Group {
  const k = new Kit(), led = fin(color, { rough: 0.3, emissive: color, glow: 0.7 });
  // 工业遥控器：倾斜面板、两根摇杆、急停、护栏
  k.side([[-0.13, -0.04], [-0.14, 0.03], [0.1, 0.06], [0.15, 0.03], [0.15, -0.04]], 0.3, YEL, 0, 0.012);
  k.side([[-0.12, 0.034], [-0.12, 0.042], [0.095, 0.069], [0.095, 0.06]], 0.26, PLASTIC, 0, 0.003);
  for (const x of [-0.075, 0.075]) k.lathe([[0.026, 0.05], [0.022, 0.064], [0.012, 0.075], [0.007, 0.078], [0.007, 0.115], [0.013, 0.12], [0.014, 0.132], [0, 0.136]], 'y', RUBBER, x, 0, 0.02, 16);
  k.box(0.11, 0.004, 0.05, led, 0, 0.051, -0.075, -0.12).cyl(0.017, 0.017, 0.02, 'y', RED, 0, 0.072, 0.045, 14);
  for (let i = 0; i < 4; i++) k.cyl(0.006, 0.006, 0.012, 'y', i % 2 ? CHROME : AMBER, -0.03 + i * 0.02, 0.062, -0.018, 8);
  k.loop([[-0.165, 0.0, -0.14], [-0.165, 0.09, -0.12], [0.165, 0.09, -0.12], [0.165, 0.0, -0.14]], 0.007, BLACK);
  k.cyl(0.006, 0.004, 0.2, 'y', BLACK, 0.12, 0.13, -0.12, 8);
  // 两只手从侧面托住，拇指搭在摇杆上
  for (const s of [-1, 1] as const) {
    k.rbox(0.045, 0.05, 0.13, 0.02, LEATHER, s * 0.175, -0.025, 0.05);
    for (let i = 0; i < 4; i++) k.tube([[s * 0.185, -0.035, 0.0 + i * 0.03], [s * 0.15, -0.062, -0.005 + i * 0.03], [s * 0.09, -0.06, -0.008 + i * 0.03]], 0.0145, LEATHER, 8);
    k.put(new THREE.SphereGeometry(0.03, 12, 8), LEATHER, s * 0.165, 0.028, 0.082).tube([[s * 0.165, 0.035, 0.082], [s * 0.135, 0.085, 0.066], [s * 0.108, 0.115, 0.045]], 0.0195, LEATHER, 8).put(new THREE.SphereGeometry(0.0195, 10, 8), LEATHER, s * 0.108, 0.115, 0.045).tube([[s * 0.108, 0.115, 0.045], [s * 0.09, 0.13, 0.03], [s * 0.076, 0.137, 0.018]], 0.0168, LEATHER, 8).put(new THREE.SphereGeometry(0.0168, 10, 8), LEATHER, s * 0.076, 0.137, 0.018);
    const a = new THREE.Vector3(s * 0.18, -0.03, 0.1), b = new THREE.Vector3(s * 0.32, -0.2, 0.52);
    k.bar(a, a.clone().lerp(b, 0.22), 0.036, LEATHER, 14).bar(a.clone().lerp(b, 0.16), a.clone().lerp(b, 0.32), 0.045, LEATHER, 14).bar(a.clone().lerp(b, 0.28), b, 0.054, SLEEVE, 16).bar(a.clone().lerp(b, 0.42), a.clone().lerp(b, 0.48), 0.0555, HIVIS, 16);
  }
  return k.done(false);
}

/** 游戏里的定向药包：红色外壳、绑带、状态灯。纯道具外形 */
export function chargeModel(): THREE.Group {
  const k = new Kit(), C = fin(0xa3291c, { rough: 0.45, tex: 'plaster', scale: 4 });
  k.rbox(0.34, 0.22, 0.14, 0.025, C).rbox(0.3, 0.18, 0.02, 0.008, PLASTIC, 0, 0, 0.074);
  for (const x of [-0.1, 0.1]) k.rbox(0.035, 0.235, 0.155, 0.008, BLACK, x, 0, 0);
  for (const x of [-1, 1]) k.box(0.05, 0.08, 0.03, STEEL, x * 0.185, 0, -0.05);
  k.cyl(0.014, 0.014, 0.012, 'z', fin(0x7dff8a, { emissive: 0x22e04a, glow: 2.5 }), 0.03, 0.05, 0.088, 10).cyl(0.018, 0.018, 0.02, 'z', CHROME, -0.03, 0.05, 0.088, 12);
  k.tube([[0.03, -0.03, 0.085], [0.0, -0.07, 0.1], [-0.05, -0.06, 0.1], [-0.06, 0.0, 0.085]], 0.005, YEL, 5);
  return k.done();
}
/** 手里拿着的药包 */
export function chargeInHand(): THREE.Group {
  const g = chargeModel(), k = new Kit();
  for (let i = 0; i < 4; i++) k.tube([[0.13 - i * 0.03, -0.12, -0.06], [0.13 - i * 0.03, -0.14, 0.03], [0.13 - i * 0.03, -0.09, 0.095], [0.13 - i * 0.03, -0.04, 0.09]], 0.0148, LEATHER, 8);
  k.rbox(0.13, 0.04, 0.11, 0.018, LEATHER, 0.09, -0.135, -0.04).tube([[0.16, -0.13, -0.05], [0.195, -0.06, -0.01], [0.19, 0.0, 0.03]], 0.017, LEATHER, 8);
  const a = new THREE.Vector3(0.1, -0.14, -0.06), b = new THREE.Vector3(0.26, -0.42, 0.36);
  k.bar(a, a.clone().lerp(b, 0.25), 0.036, LEATHER, 14).bar(a.clone().lerp(b, 0.2), a.clone().lerp(b, 0.36), 0.045, LEATHER, 14).bar(a.clone().lerp(b, 0.32), b, 0.055, SLEEVE, 16);
  g.add(...k.done(false).children);
  g.traverse((o) => { o.castShadow = false; });
  return g;
}
export function sprayModel(): THREE.Group {
  const k = new Kit();
  k.lathe([[0, -0.11], [0.045, -0.11], [0.048, -0.105], [0.046, -0.1], [0.046, 0.08], [0.048, 0.085], [0.045, 0.092], [0.024, 0.11], [0.014, 0.112], [0.014, 0.12]], 'y', fin(0xd8631a, { rough: 0.35, metal: 0.4 }), 0, 0, 0, 24);
  k.lathe([[0.0465, -0.07], [0.0475, -0.068], [0.0475, 0.04], [0.0465, 0.042]], 'y', WHITE, 0, 0, 0, 24).cyl(0.016, 0.014, 0.028, 'y', WHITE, 0, 0.132, 0, 14).cyl(0.004, 0.004, 0.01, 'z', BLACK, 0, 0.136, -0.016, 6);
  grip(k, 0.047, 0.0, 1, [0.32, -0.36, 0.4]);
  k.tube([[0.055, 0.05, 0.03], [0.045, 0.115, 0.03], [0.012, 0.155, 0.008], [0.0, 0.152, -0.004]], 0.0145, LEATHER, 8);
  return k.done(false);
}

/** 铝合金梯子，原点在脚下，踏面朝 +Z */
export function ladderModel(h: number): THREE.Group {
  const k = new Kit(), A = fin(0xc9a03a, { rough: 0.5, metal: 0.3 });
  for (const x of [-0.24, 0.24]) { k.rbox(0.035, h, 0.075, 0.01, A, x, h / 2, 0).rbox(0.05, 0.1, 0.1, 0.015, RUBBER, x, 0.05, 0.005).rbox(0.05, 0.06, 0.09, 0.015, RUBBER, x, h, 0); }
  for (let y = 0.3; y < h - 0.1; y += 0.32) k.cyl(0.018, 0.018, 0.47, 'x', RIM, 0, y, 0, 10);
  return k.done();
}

// ───────────── 可拾取物品 ─────────────
export function itemModel(id: string): THREE.Group {
  const k = new Kit();
  const gl = (c: number, o: Partial<Fin> = {}): Fin => fin(c, { rough: 0.55, emissive: c, glow: 0.16, ...o });
  if (/safe/.test(id)) {
    const B = gl(0x4a545c, { metal: 0.5 });
    k.rbox(0.5, 0.5, 0.42, 0.025, B, 0, 0.02).rbox(0.42, 0.42, 0.03, 0.01, B, 0, 0.02, 0.215).cyl(0.055, 0.055, 0.03, 'z', CHROME, -0.08, 0.06, 0.24, 20);
    for (let i = 0; i < 3; i++) { const a = (i * Math.PI * 2) / 3; k.bar(new THREE.Vector3(0.09, 0.02, 0.25), new THREE.Vector3(0.09 + Math.cos(a) * 0.07, 0.02 + Math.sin(a) * 0.07, 0.25), 0.009, CHROME); }
  } else if (/box|sample/.test(id)) {
    const s = id.includes('sample'), B = gl(s ? 0x3b8fae : 0x8f5636, s ? { rough: 0.4 } : { tex: 'rust', metal: 0.3 });
    k.rbox(0.44, 0.24, 0.3, 0.025, B, 0, -0.05).rbox(0.46, 0.07, 0.32, 0.025, s ? gl(0xe4e6e2) : B, 0, 0.1).rbox(0.07, 0.07, 0.03, 0.01, CHROME, 0, 0.05, 0.16);
    k.tube([[-0.1, 0.13, 0], [-0.09, 0.19, 0], [0.09, 0.19, 0], [0.1, 0.13, 0]], 0.012, BLACK, 6);
  } else if (/log|ledger|file|diary/.test(id)) {
    const B = gl(id.includes('ledger') ? 0x7a2f2a : 0x2f5478);
    k.rbox(0.3, 0.012, 0.4, 0.005, B, 0, -0.135).box(0.28, 0.05, 0.38, gl(0xe9dfc6, { rough: 0.95 }), 0.005, -0.104).rbox(0.3, 0.012, 0.4, 0.005, B, 0, -0.072).rbox(0.02, 0.075, 0.4, 0.008, B, -0.148, -0.104).box(0.14, 0.004, 0.09, gl(0xe9dfc6), 0.02, -0.065, -0.06);
  } else if (/vase/.test(id)) k.lathe([[0, -0.18], [0.07, -0.18], [0.075, -0.165], [0.1, -0.1], [0.135, 0], [0.12, 0.09], [0.06, 0.16], [0.05, 0.2], [0.075, 0.235], [0.065, 0.235], [0.04, 0.2]], 'y', gl(0x3f78b8, { rough: 0.12 }), 0, 0, 0, 32).lathe([[0.1355, -0.02], [0.137, 0], [0.1335, 0.03]], 'y', gl(0xeef2f4, { rough: 0.12 }), 0, 0, 0, 32);
  else if (/wine/.test(id)) {
    k.box(0.46, 0.03, 0.32, ASH, 0, -0.17); for (const z of [-0.16, 0.16]) for (const y of [-0.12, -0.02]) k.box(0.48, 0.07, 0.018, ASH, 0, y, z); for (const x of [-0.23, 0.23]) k.box(0.018, 0.2, 0.32, ASH, x, -0.07, 0);
    for (let i = 0; i < 6; i++) k.lathe([[0, -0.15], [0.042, -0.15], [0.044, 0.04], [0.036, 0.075], [0.016, 0.11], [0.015, 0.17], [0, 0.17]], 'y', gl(i % 2 ? 0x24401f : 0x4a1820, { rough: 0.12 }), -0.14 + (i % 3) * 0.14, 0, i < 3 ? -0.07 : 0.07, 16);
  } else if (/statue/.test(id)) {
    const G = gl(0xd9a52a, { rough: 0.25, metal: 0.8 });
    k.rbox(0.34, 0.06, 0.22, 0.015, gl(0x5a2a1a), 0, -0.17).put(new THREE.SphereGeometry(0.1, 20, 14).scale(1.35, 0.95, 0.85), G, 0.02, -0.03).put(new THREE.SphereGeometry(0.072, 18, 12), G, -0.13, 0.08).cyl(0.03, 0.045, 0.1, 'x', G, -0.2, 0.06, 0, 12);
    for (const [x, z] of [[-0.09, 0.05], [-0.09, -0.05], [0.12, 0.055], [0.12, -0.055]]) k.cyl(0.032, 0.026, 0.12, 'y', G, x, -0.1, z, 10); k.tube([[0.14, 0.02, 0], [0.2, 0.08, 0], [0.17, 0.15, 0]], 0.018, G, 8); for (const z of [-0.03, 0.03]) k.tube([[-0.12, 0.13, z], [-0.08, 0.18, z * 1.3], [-0.03, 0.17, z * 1.4]], 0.011, G, 6);
  } else if (/coil/.test(id)) for (let i = 0; i < 5; i++) k.put(new THREE.TorusGeometry(0.17, 0.018, 8, 28), gl(0xb8642c, { rough: 0.25, metal: 0.9 }), (i % 2) * 0.012, -0.15 + i * 0.033, 0, Math.PI / 2);
  else if (/plate|badge/.test(id)) { if (id.includes('plate')) k.rbox(0.44, 0.14, 0.012, 0.005, gl(0x1f56b0), 0, 0, 0, -0.5).box(0.38, 0.07, 0.004, gl(0xf2f2f2), 0, 0.003, 0.006, -0.5); else k.lathe([[0, -0.01], [0.13, -0.01], [0.14, 0], [0.13, 0.012], [0.1, 0.008], [0, 0.02]], 'z', gl(0xc8962c, { rough: 0.3, metal: 0.8 }), 0, 0, 0, 30).put(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 5).rotateX(Math.PI / 2), gl(0xb02418), 0, 0, 0.012); }
  else if (/server|disk/.test(id)) { k.rbox(0.42, 0.1, 0.34, 0.01, gl(0x2c3036, { metal: 0.5 })).rbox(0.4, 0.08, 0.02, 0.005, gl(0x14171a), 0, 0, 0.175); for (let i = 0; i < 4; i++) k.box(0.08, 0.055, 0.01, gl(0x6b737a, { metal: 0.6 }), -0.14 + i * 0.093, 0, 0.187).box(0.008, 0.008, 0.004, gl(0x3cff7a, { glow: 2 }), -0.11 + i * 0.093, 0.018, 0.194); }
  else if (/valve/.test(id)) { const G = gl(0xb98a34, { rough: 0.3, metal: 0.85 }); k.put(new THREE.TorusGeometry(0.15, 0.018, 8, 26), gl(0xa52a1c), 0, 0.12, 0, Math.PI / 2).cyl(0.02, 0.02, 0.18, 'y', G, 0, 0.05, 0, 10).cyl(0.07, 0.07, 0.34, 'x', G, 0, -0.08, 0, 18); for (const x of [-0.17, 0.17]) k.cyl(0.11, 0.11, 0.03, 'x', G, x, -0.08, 0, 20); for (let i = 0; i < 3; i++) { const a = (i * Math.PI) / 3; k.bar(new THREE.Vector3(Math.cos(a) * 0.15, 0.12, Math.sin(a) * 0.15), new THREE.Vector3(-Math.cos(a) * 0.15, 0.12, -Math.sin(a) * 0.15), 0.01, gl(0xa52a1c)); } }
  else if (/probe|sensor/.test(id)) { k.rbox(0.2, 0.26, 0.12, 0.015, gl(0xc6cbc8), 0, 0.02).rbox(0.13, 0.08, 0.01, 0.004, gl(0x18362a, { emissive: 0x1a8f5a, glow: 0.8 }), 0, 0.08, 0.062).cyl(0.018, 0.018, 0.3, 'x', STEEL, 0.22, -0.05, 0, 12).cyl(0.03, 0.03, 0.06, 'x', BLACK, 0.38, -0.05, 0, 14).tube([[-0.06, -0.11, 0], [-0.08, -0.17, 0.05], [0.05, -0.17, 0.12]], 0.01, BLACK, 6); }
  else { // 收音机
    k.rbox(0.38, 0.24, 0.13, 0.03, gl(0x9a5f2c, { tex: 'wood', scale: 3 }), 0, -0.05).rbox(0.2, 0.17, 0.015, 0.006, gl(0xcdb98c, { rough: 0.9 }), -0.06, -0.05, 0.064); for (let i = 0; i < 6; i++) k.box(0.18, 0.006, 0.006, BLACK, -0.06, -0.11 + i * 0.024, 0.074); for (const y of [0.01, -0.07]) k.cyl(0.026, 0.026, 0.03, 'z', gl(0xe8e2d0), 0.12, y, 0.075, 16); k.cyl(0.004, 0.003, 0.36, 'y', CHROME, 0.15, 0.24, 0, 6).tube([[-0.14, 0.07, 0], [-0.12, 0.13, 0], [0.1, 0.13, 0], [0.12, 0.07, 0]], 0.009, BLACK, 6);
  }
  return k.done();
}
