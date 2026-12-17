// TrainModelLoader — โหลดโมเดล GLB/GLTF หรือสร้างโมเดลสำรองแบบละเอียด (procedural)
// ทุกโมเดลถูกปรับให้อยู่ในระบบพิกัดเดียวกัน:
//   x = ขวา, y = หน้า (หัวรถ), z = ขึ้น, หน่วยเมตร, ล้อแตะพื้นที่ z = 0, กึ่งกลางตู้อยู่ที่ x = y = 0
//
// โมเดลสำรอง:
//   - ตัวรถโค้งมน (extrude รูปด้านข้าง + bevel) และ "วาดลายลงบนผิวด้านข้างของตัวรถโดยตรง"
//     (ไม่ใช้แผ่นลายซ้อนบนผิว เพราะบนมือถือความแม่นยำของ depth ไม่พอ ผิวด้านหลังจะทับลายจนมองไม่เห็น)
//   - ลายข้าง 3 ชั้นจาก canvas: สี (map), ไฟในห้องโดยสาร (emissiveMap), ความเงา (roughnessMap → กระจกสะท้อนแสงจริง)
//   - หลังคามีลอนเหล็ก, แอร์มีตะแกรงพัดลม, โบกี้/ล้อ/สปริง, อุปกรณ์ใต้ท้อง, ทางเชื่อมระหว่างตู้, ไฟหน้า/ท้าย, ราวจับ

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const FLOOR = 1.15; // ความสูงพื้นตัวรถจากหัวราง (ม.)
const WIDTH = 2.9;
const PX = 100; // พิกเซลต่อเมตรของลายข้าง

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w));
  c.height = Math.max(2, Math.round(h));
  return c;
}
function texture(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// ---------- ผืนลายข้างรถ ----------
// ใช้พิกัดของตัวรถ: y = เมตรจากท้ายตู้ (0..len), h = เมตรเหนือพื้นตัวรถ
// ผืนลายครอบคลุมผิวด้านข้างของตัวรถพอดี (หักขอบมน bevel ออก)
class Livery {
  constructor(len, height, bevel) {
    this.len = len; this.height = height; this.b = bevel;
    const w = (len - 2 * bevel) * PX, hh = (height - 2 * bevel) * PX;
    this.color = canvas(w, hh); this.glow = canvas(w, hh); this.rough = canvas(w, hh);
    this.g = this.color.getContext('2d'); this.ge = this.glow.getContext('2d'); this.gr = this.rough.getContext('2d');
    this.ge.fillStyle = '#000'; this.ge.fillRect(0, 0, w, hh);
    this.gr.fillStyle = 'rgb(140,140,140)'; this.gr.fillRect(0, 0, w, hh); // ผิวสีรถ: กึ่งด้าน
  }
  X(y) { return (y - this.b) * PX; }
  Y(h) { return this.color.height - (h - this.b) * PX; }
  rect(y0, y1, h0, h1, fill, g = this.g) {
    g.fillStyle = fill;
    g.fillRect(this.X(y0), this.Y(h1), (y1 - y0) * PX, (h1 - h0) * PX);
  }
  grad(h0, h1, stops) {
    const gr = this.g.createLinearGradient(0, this.Y(h1), 0, this.Y(h0));
    stops.forEach(([t, c]) => gr.addColorStop(t, c));
    return gr;
  }
  line(y0, h0, y1, h1, color, width = 2) {
    const g = this.g;
    g.strokeStyle = color; g.lineWidth = width;
    g.beginPath(); g.moveTo(this.X(y0), this.Y(h0)); g.lineTo(this.X(y1), this.Y(h1)); g.stroke();
  }
  outline(y0, y1, h0, h1, color, width = 3, r = 6) {
    const g = this.g;
    g.strokeStyle = color; g.lineWidth = width;
    roundRect(g, this.X(y0), this.Y(h1), (y1 - y0) * PX, (h1 - h0) * PX, r);
    g.stroke();
  }
  // หน้าต่าง: กระจกสะท้อนฟ้า (สี) + ไฟในห้องโดยสาร (เรืองแสงกลางคืน) + ผิวเงา (roughness ต่ำ)
  window(y0, y1, h0, h1, r = 12, lit = true) {
    const x = this.X(y0), y = this.Y(h1), w = (y1 - y0) * PX, h = (h1 - h0) * PX;
    const g = this.g;
    g.fillStyle = '#c9ced4'; roundRect(g, x - 4, y - 4, w + 8, h + 8, r + 3); g.fill(); // ขอบยางรอบกระจก
    const sky = g.createLinearGradient(0, y, 0, y + h);
    sky.addColorStop(0, '#a9c2d8'); sky.addColorStop(0.32, '#4b6077'); sky.addColorStop(0.55, '#1d2836'); sky.addColorStop(1, '#0e141c');
    g.fillStyle = sky; roundRect(g, x, y, w, h, r); g.fill();
    // แสงสะท้อนเฉียงบนกระจก
    g.save(); roundRect(g, x, y, w, h, r); g.clip();
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath(); g.moveTo(x + w * 0.15, y); g.lineTo(x + w * 0.42, y); g.lineTo(x + w * 0.12, y + h); g.lineTo(x - w * 0.15, y + h); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, y + h * 0.62, w, 3); // ขอบล่างของม่าน/ราว
    g.restore();
    this.gr.fillStyle = 'rgb(18,18,18)'; roundRect(this.gr, x, y, w, h, r); this.gr.fill();
    if (lit) {
      const warm = this.ge.createLinearGradient(0, y, 0, y + h);
      warm.addColorStop(0, '#fff0c8'); warm.addColorStop(1, '#d9a04a');
      this.ge.fillStyle = warm; roundRect(this.ge, x, y, w, h, r); this.ge.fill();
    }
  }
  // ตะแกรงระบายอากาศ
  louver(y0, y1, h0, h1) {
    this.rect(y0, y1, h0, h1, '#0c1d42');
    const g = this.g;
    for (let h = h0 + 0.05; h < h1 - 0.02; h += 0.065) {
      g.fillStyle = 'rgba(170,190,220,0.5)'; g.fillRect(this.X(y0) + 4, this.Y(h), (y1 - y0) * PX - 8, 2);
      g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(this.X(y0) + 4, this.Y(h) + 2, (y1 - y0) * PX - 8, 2);
    }
    this.outline(y0, y1, h0, h1, 'rgba(160,180,210,0.6)', 2, 3);
    this.gr.fillStyle = 'rgb(200,200,200)'; this.gr.fillRect(this.X(y0), this.Y(h1), (y1 - y0) * PX, (h1 - h0) * PX);
  }
  text(str, y, h, size, color) {
    const g = this.g;
    g.fillStyle = color; g.font = `700 ${size * PX}px -apple-system, system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(str, this.X(y), this.Y(h));
  }
  // วัสดุของผิวด้านข้าง: ตั้ง uv ให้ตรงกับพิกัดรูปด้านข้าง (y, z) ของ ExtrudeGeometry
  material(yMin, zMin) {
    const lenC = this.len - 2 * this.b, hC = this.height - 2 * this.b;
    const maps = [texture(this.color), texture(this.glow), texture(this.rough, false)];
    for (const t of maps) {
      t.repeat.set(1 / lenC, 1 / hC);
      t.offset.set(-yMin / lenC, -zMin / hC);
    }
    return new THREE.MeshStandardMaterial({
      map: maps[0], emissiveMap: maps[1], emissive: 0xffffff, emissiveIntensity: 0,
      roughnessMap: maps[2], roughness: 1, metalness: 0.08, envMapIntensity: 0.9,
    });
  }
}

function coachLivery(len, height, b, S) {
  const L = new Livery(len, height, b);
  const c = S.coach;
  L.rect(0, len, 0, height, L.grad(0, height, [[0, c.body[0]], [0.7, c.body[1]], [1, c.body[2]]]));
  if (c.lower) L.rect(0, len, 0, c.lower[1], c.lower[0]); // ครึ่งล่างสีทึบ (ลายรุ่นเก่า)
  L.rect(0, len, 0, 0.22, c.skirt); // ขอบล่าง
  L.rect(0, len, 0.3, 0.48, c.stripe); // แถบล่าง
  L.rect(0, len, 0.55, 0.6, c.line); // เส้นเล็ก
  L.rect(0, len, 0.92, 1.98, c.band); // แถบหน้าต่าง
  L.rect(0, len, 2.04, 2.08, c.line);
  // รอยต่อแผ่นเหล็ก
  for (let y = 2.4; y < len - 2; y += 2.1) L.line(y, 0.24, y, 0.9, 'rgba(110,120,130,0.35)', 2);
  for (let y = 2.4; y < len - 2; y += 2.1) L.line(y, 2.1, y, height - 0.3, 'rgba(110,120,130,0.3)', 2);
  // ประตูทั้งสองปลาย + บันได + ราวจับ
  for (const [d0, d1] of [[0.5, 1.45], [len - 1.45, len - 0.5]]) {
    L.rect(d0, d1, 0.06, 2.25, L.grad(0.06, 2.25, [[0, c.door[0]], [1, c.door[1]]]));
    L.outline(d0, d1, 0.06, 2.25, '#7c858f', 3, 4);
    L.line((d0 + d1) / 2, 0.06, (d0 + d1) / 2, 2.25, 'rgba(90,100,110,0.6)', 2);
    L.window(d0 + 0.14, (d0 + d1) / 2 - 0.06, 1.25, 1.9, 6, false);
    L.window((d0 + d1) / 2 + 0.06, d1 - 0.14, 1.25, 1.9, 6, false);
    L.rect(d0 - 0.02, d1 + 0.02, -0.02, 0.06, '#3a3f45');
    for (const hy of [d0 - 0.1, d1 + 0.1]) L.line(hy, 0.5, hy, 1.7, '#b8bfc6', 4);
  }
  // หน้าต่างผู้โดยสาร
  const start = 2.0, end = len - 2.0, winW = 1.05, gap = 0.32;
  const n = Math.floor((end - start + gap) / (winW + gap));
  const off = (end - start - (n * winW + (n - 1) * gap)) / 2;
  for (let i = 0; i < n; i++) {
    const y = start + off + i * (winW + gap);
    L.window(y, y + winW, 1.0, 1.9, 12);
  }
  // เงาขอบบนรับหลังคา + เงาขอบล่าง
  L.rect(0, len, height - 0.35, height, L.grad(height - 0.35, height, [[0, 'rgba(0,0,0,0.25)'], [1, 'rgba(0,0,0,0)']]));
  L.rect(0, len, 0, 0.3, L.grad(0, 0.3, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.25)']]));
  return L;
}

function locoLivery(len, height, b, cab, S) {
  const L = new Livery(len, height, b);
  const c = S.loco;
  L.rect(0, len, 0, height, L.grad(0, height, [[0, c.body[0]], [0.55, c.body[1]], [1, c.body[2]]]));
  if (c.upper) L.rect(0, len, c.upper[1], height, c.upper[0]); // ครึ่งบนสีครีม (ลายรุ่นเก่า)
  L.rect(0, len, 0, 0.2, c.skirt);
  L.rect(0, len, 0.25, 0.55, c.stripe); // แถบหลัก
  L.rect(0, len, 0.62, 0.68, c.line);
  L.rect(0, len, 2.42, 2.47, c.line);
  // ตะแกรงระบายอากาศช่วงกลาง
  L.louver(cab + 1.0, len / 2 - 0.35, 0.95, 1.95);
  L.louver(len / 2 + 0.35, len - cab - 1.0, 0.95, 1.95);
  // ห้องคนขับทั้งสองปลาย: ประตู, หน้าต่างข้าง, ราวจับ, เลขรถ
  for (const end of [0, 1]) {
    const dy0 = end ? len - cab + 0.05 : cab - 0.75;
    L.outline(dy0, dy0 + 0.7, 0.1, 2.3, c.skirt, 3, 6);
    L.window(dy0 + 0.12, dy0 + 0.58, 1.6, 2.15, 6, false);
    const wy = end ? len - 1.55 : 0.75;
    L.window(wy, wy + 0.8, 1.75, 2.32, 8);
    for (const hy of [dy0 - 0.08, dy0 + 0.78]) L.line(hy, 0.3, hy, 1.9, '#d0d4d8', 4);
    L.rect(end ? len - 1.6 : 0.7, end ? len - 0.7 : 1.6, 1.25, 1.5, '#ffffff');
    L.text(S.number, end ? len - 1.15 : 1.15, 1.375, 0.2, c.skirt);
  }
  L.rect(0, len, height - 0.3, height, L.grad(height - 0.3, height, [[0, 'rgba(0,0,0,0.22)'], [1, 'rgba(0,0,0,0)']]));
  return L;
}

// หลังคาลอนเหล็ก (มองจากด้านบนบ่อยที่สุด)
function roofTexture() {
  const c = canvas(128, 512), g = c.getContext('2d');
  const across = g.createLinearGradient(0, 0, 128, 0);
  across.addColorStop(0, '#7e858c'); across.addColorStop(0.5, '#c6cbd0'); across.addColorStop(1, '#7e858c');
  g.fillStyle = across; g.fillRect(0, 0, 128, 512);
  for (let y = 0; y < 512; y += 9) {
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, y, 128, 2);
    g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(0, y + 2, 128, 2);
  }
  g.fillStyle = 'rgba(40,44,50,0.35)'; g.fillRect(56, 0, 16, 512); // ทางเดินกลางหลังคา
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// เครื่องปรับอากาศบนหลังคา: ตะแกรง + ใบพัดสองตัว
function acTexture() {
  const c = canvas(128, 208), g = c.getContext('2d');
  g.fillStyle = '#5d646c'; g.fillRect(0, 0, 128, 208);
  for (const cy of [56, 152]) {
    g.fillStyle = '#23272c'; g.beginPath(); g.arc(64, cy, 40, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#8a9198'; g.lineWidth = 2;
    for (let r = 10; r <= 40; r += 7) { g.beginPath(); g.arc(64, cy, r, 0, Math.PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(24, cy); g.lineTo(104, cy); g.moveTo(64, cy - 40); g.lineTo(64, cy + 40); g.stroke();
  }
  g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 4; g.strokeRect(2, 2, 124, 204);
  return texture(c);
}

// ---------- วัสดุ (ใช้ร่วมกันทุกตู้) ----------
const std = (o) => new THREE.MeshStandardMaterial(o);
export const MAT = {
  coachBody: std({ color: 0xe6e9ed, roughness: 0.5, metalness: 0.08, envMapIntensity: 0.6 }),
  locoBody: std({ color: 0x1d4690, roughness: 0.42, metalness: 0.12, envMapIntensity: 0.7 }),
  roof: std({ color: 0xffffff, roughness: 0.5, metalness: 0.55 }),
  ac: std({ color: 0xffffff, roughness: 0.6, metalness: 0.4 }),
  roofDark: std({ color: 0x5b6168, roughness: 0.55, metalness: 0.5 }),
  glass: std({ color: 0x1a2430, roughness: 0.04, metalness: 0.4, envMapIntensity: 1.8 }),
  rubber: std({ color: 0x1b1b1d, roughness: 0.9, metalness: 0 }),
  under: std({ color: 0x2b2d31, roughness: 0.75, metalness: 0.3 }),
  bogie: std({ color: 0x1f2124, roughness: 0.6, metalness: 0.45 }),
  steel: std({ color: 0xa4aab0, roughness: 0.28, metalness: 0.9 }),
  yellow: std({ color: 0xf2b705, roughness: 0.35, metalness: 0.1 }),
  headlamp: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 2.5, roughness: 0.1 }),
  marker: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2a1a, emissiveIntensity: 1.5, roughness: 0.2 }),
};
// ลายสีของแต่ละรุ่น (ใช้กับโมเดลที่สร้างด้วยโค้ด)
export const LIVERIES = {
  cnr: {
    number: '4521',
    coach: { body: ['#f4f6f8', '#e3e7eb', '#cdd3d9'], skirt: '#8d949c', stripe: '#1f3f86', line: '#c8202f', band: '#1b2a50', door: ['#eceff2', '#d4d9de'] },
    loco: { body: ['#2f62b4', '#1f4a95', '#13306a'], skirt: '#0c1b3d', stripe: '#f2b705', line: '#ffffff' },
    coachBody: 0xe6e9ed, locoBody: 0x1d4690,
  },
  classic: {
    number: '4103',
    coach: { body: ['#f1e6c8', '#e7d9b4', '#d6c597'], lower: ['#9b1f24', 0.9], skirt: '#4a1214', stripe: '#b8282d', line: '#f1e6c8', band: '#3a2a1c', door: ['#efe3c3', '#d9c9a0'] },
    loco: { body: ['#d8452b', '#c23a24', '#9e2c1b'], upper: ['#efe3c3', 2.45], skirt: '#3b1610', stripe: '#f2b705', line: '#efe3c3' },
    coachBody: 0xe2d4ad, locoBody: 0xb8371f,
  },
  sleeper: {
    number: '5201',
    coach: { body: ['#203c7a', '#1a3268', '#132650'], skirt: '#0c1734', stripe: '#f0e6cc', line: '#f2b705', band: '#e9e2cf', door: ['#2a4688', '#1c3470'] },
    loco: { body: ['#f0a12a', '#e08a1c', '#b86a12'], upper: ['#f5efe0', 2.45], skirt: '#3a2408', stripe: '#1f3f86', line: '#ffffff' },
    coachBody: 0x1b3168, locoBody: 0xd9861d,
  },
};
const styleCache = new Map();
function liveryStyle(id) {
  const key = LIVERIES[id] ? id : 'cnr';
  if (!styleCache.has(key)) {
    const L = LIVERIES[key];
    styleCache.set(key, {
      ...L,
      coachMat: key === 'cnr' ? MAT.coachBody : std({ color: L.coachBody, roughness: 0.5, metalness: 0.08, envMapIntensity: 0.6 }),
      locoMat: key === 'cnr' ? MAT.locoBody : std({ color: L.locoBody, roughness: 0.42, metalness: 0.12, envMapIntensity: 0.7 }),
    });
  }
  return styleCache.get(key);
}
let texturesReady = false;
function ensureTextures() {
  if (texturesReady) return;
  texturesReady = true;
  MAT.roof.map = roofTexture();
  MAT.ac.map = acTexture();
}

// ---------- เรขาคณิต ----------
// แปลงรูปร่างด้านข้าง (y, z) เป็นตัวรถ 3 มิติ: extrude ไปตามความกว้าง (แกน x) พร้อม bevel ให้ขอบมน
// กลุ่ม 0 ของ ExtrudeGeometry = ผิวด้านข้าง (ใช้วัสดุลาย), กลุ่ม 1 = ขอบมน/หลังคา/ปลายตู้ (ใช้วัสดุสีรถ)
const PERMUTE = new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1); // (sx,sy,sz) → (x=sz, y=sx, z=sy)

function bodyFromProfile(points, width, bevel) {
  const cy = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cz = points.reduce((s, p) => s + p[1], 0) / points.length;
  const inset = points.map(([y, z]) => [y - Math.sign(y - cy) * bevel, z - Math.sign(z - cz) * bevel]);
  const shape = new THREE.Shape(inset.map(([y, z]) => new THREE.Vector2(y, z)));
  const depth = width - 2 * bevel;
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments: 6 });
  geo.applyMatrix4(PERMUTE);
  geo.translate(-depth / 2, 0, 0);
  // ผิวด้านซ้าย (x < 0) กลับด้าน uv เพื่อให้ลาย/ตัวเลขอ่านจากซ้ายไปขวาได้ทั้งสองฝั่ง
  const lid = geo.groups.find((g) => g.materialIndex === 0);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  if (lid) for (let i = lid.start; i < lid.start + lid.count; i++) if (pos.getX(i) < 0) uv.setX(i, -uv.getX(i));
  return geo;
}

// สี่เหลี่ยมระนาบจาก 4 จุด (ทวนเข็มเมื่อมองจากด้านหน้า) พร้อม uv
function quad(a, b, c, d) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
  g.computeVertexNormals();
  return g;
}

const box = (w, l, h, x, y, z) => new THREE.BoxGeometry(w, l, h).translate(x, y, z);
const rbox = (w, l, h, r, x, y, z) => new RoundedBoxGeometry(w, l, h, 2, r).translate(x, y, z);
function cyl(r, h, axis, x, y, z, seg = 14) {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return g.translate(x, y, z);
}

function bogie(parts, y) {
  const P = (geo, mat) => parts.push([geo, mat]);
  for (const sx of [-1, 1]) {
    P(rbox(0.14, 2.7, 0.42, 0.05, sx * 0.86, y, 0.72), MAT.bogie); // โครงข้าง
    for (const wy of [-1.2, 1.2]) P(box(0.22, 0.34, 0.3, sx * 0.88, y + wy, 0.48), MAT.bogie); // กล่องเพลา
    for (const sy of [-0.45, 0.45]) P(cyl(0.11, 0.32, 'z', sx * 0.9, y + sy, 0.98, 10), MAT.steel); // สปริง
    P(cyl(0.07, 0.5, 'y', sx * 0.95, y, 0.62, 8), MAT.yellow); // โช้คอัพ
  }
  P(box(1.6, 0.5, 0.3, 0, y, 0.85), MAT.bogie); // คานกลาง
  for (const wy of [-1.2, 1.2]) {
    for (const sx of [-1, 1]) {
      P(cyl(0.46, 0.12, 'x', sx * 0.72, y + wy, 0.46, 18), MAT.steel); // ล้อ (ขอบล่างแตะ z = 0)
      P(cyl(0.5, 0.03, 'x', sx * 0.66, y + wy, 0.5, 18), MAT.steel); // บังใบล้อ
      P(cyl(0.2, 0.13, 'x', sx * 0.73, y + wy, 0.46, 10), MAT.bogie); // ดุมล้อ
    }
    P(cyl(0.08, 1.5, 'x', 0, y + wy, 0.46, 8), MAT.bogie); // เพลา
  }
}

function coachParts(len, S) {
  const parts = [], half = len / 2, top = 4.05, b = 0.26;
  const P = (geo, mat) => parts.push([geo, mat]);
  const livery = coachLivery(len, top - FLOOR, b, S);
  // ตัวรถ: [ผิวด้านข้างมีลาย, ส่วนที่เหลือสีรถ]
  P(bodyFromProfile([[-half, FLOOR], [half, FLOOR], [half, top], [-half, top]], WIDTH, b), [livery.material(-half + b, FLOOR + b), S.coachMat]);
  // หลังคาลอน + เครื่องปรับอากาศ + ช่องระบาย
  P(rbox(2.45, len - 1.0, 0.12, 0.05, 0, 0, top + 0.02), MAT.roof);
  for (const ay of [-half + 3.2, half - 3.2]) P(rbox(1.6, 2.6, 0.4, 0.12, 0, ay, top + 0.24), MAT.ac);
  for (const vy of [-2.5, 0, 2.5]) P(rbox(0.5, 0.7, 0.14, 0.05, 0, vy, top + 0.12), MAT.roofDark);
  // ปลายตู้: ประตูทางเชื่อม + ทางเชื่อมยาง (มีลอนพับ) + ข้อต่อพ่วง + ไฟท้ายเล็ก
  for (const s of [-1, 1]) {
    const ye = s * (half + 0.003);
    P(quad([s * 0.45, ye, FLOOR + 0.1], [-s * 0.45, ye, FLOOR + 0.1], [-s * 0.45, ye, FLOOR + 2.2], [s * 0.45, ye, FLOOR + 2.2]), MAT.roofDark);
    for (let k = 0; k < 3; k++) P(rbox(1.55 - k * 0.04, 0.16, 2.4 - k * 0.04, 0.06, 0, s * (half + 0.08 + k * 0.17), FLOOR + 1.25), MAT.rubber);
    P(box(0.35, 0.6, 0.3, 0, s * (half + 0.15), 0.95), MAT.steel);
  }
  // ใต้ท้อง: คาน + กล่องอุปกรณ์ + ถังลม
  P(box(2.5, len - 1, 0.35, 0, 0, FLOOR - 0.1), MAT.under);
  for (const [w, l, y] of [[1.6, 2.4, -2.2], [1.2, 1.6, 0.6], [1.8, 2.0, 3.0]]) P(rbox(w, l, 0.55, 0.06, 0, y, FLOOR - 0.5), MAT.under);
  P(cyl(0.22, 2.2, 'y', 0.9, -4.6, FLOOR - 0.45, 12), MAT.bogie);
  bogie(parts, -half + 3.2);
  bogie(parts, half - 3.2);
  return parts;
}

function locoParts(len, S) {
  const parts = [], half = len / 2, top = 4.1, cab = 2.4, b = 0.22;
  const P = (geo, mat) => parts.push([geo, mat]);
  const livery = locoLivery(len, top - FLOOR, b, cab, S);
  // ตัวรถ: ห้องคนขับทั้งสองปลาย หน้าลาด
  const nose = [
    [-half + 0.25, FLOOR], [half - 0.25, FLOOR], [half, FLOOR + 0.5], [half, 2.75], [half - 0.75, top],
    [-half + 0.75, top], [-half, 2.75], [-half, FLOOR + 0.5],
  ];
  P(bodyFromProfile(nose, WIDTH, b), [livery.material(-half + b, FLOOR + b), S.locoMat]);
  for (const s of [-1, 1]) {
    // กระจกหน้าเอียงตามความลาดของหัวรถ (แบ่งสองบาน มีเสากลาง)
    const yb = s * (half + 0.012), yt = s * (half - 0.75 + 0.012);
    for (const [xa, xb] of [[1.12, 0.05], [-0.05, -1.12]]) {
      P(quad([s * xa, yb - s * 0.04, 2.85], [s * xb, yb - s * 0.04, 2.85], [s * xb * 0.9, yt + s * 0.08, top - 0.12], [s * xa * 0.9, yt + s * 0.08, top - 0.12]), MAT.glass);
    }
    // แผงเหลืองหน้ารถ + ป้ายเลข + กระจังลม
    P(quad([s * 1.3, yb, FLOOR + 0.55], [-s * 1.3, yb, FLOOR + 0.55], [-s * 1.3, yb, FLOOR + 1.35], [s * 1.3, yb, FLOOR + 1.35]), MAT.yellow);
    P(quad([s * 0.5, yb + s * 0.003, FLOOR + 0.62], [-s * 0.5, yb + s * 0.003, FLOOR + 0.62], [-s * 0.5, yb + s * 0.003, FLOOR + 0.92], [s * 0.5, yb + s * 0.003, FLOOR + 0.92]), MAT.roofDark);
    // ไฟ: ด้านหน้า = ไฟหน้าขาว, ด้านหลัง = ไฟท้ายแดง
    const lamp = s > 0 ? MAT.headlamp : MAT.marker;
    for (const lx of [-0.85, 0.85]) {
      P(cyl(0.16, 0.05, 'y', lx, s * (half + 0.02), FLOOR + 1.6, 16), MAT.steel);
      P(cyl(0.12, 0.06, 'y', lx, s * (half + 0.04), FLOOR + 1.6, 16), lamp);
    }
    P(cyl(0.11, 0.06, 'y', 0, s * (half - 0.72), top - 0.02), lamp);
    // ที่ปัดน้ำฝน
    P(new THREE.BoxGeometry(0.04, 0.03, 0.6).rotateY(0.3).translate(s * 0.55, s * (half - 0.38), 3.25), MAT.rubber);
    // กันชนหน้า (pilot) + ข้อต่อพ่วง + บันไดข้าง
    P(quad([s * 1.35, s * (half + 0.15), 0.35], [-s * 1.35, s * (half + 0.15), 0.35], [-s * 1.4, s * (half + 0.02), FLOOR], [s * 1.4, s * (half + 0.02), FLOOR]), MAT.under);
    P(box(0.35, 0.6, 0.3, 0, s * (half + 0.15), 0.95), MAT.steel);
    for (const sx of [-1, 1]) P(box(0.5, 0.08, 0.5, sx * 1.2, s * (half - 1.6), FLOOR - 0.25), MAT.steel);
  }
  // ราวจับยาวด้านข้าง
  for (const sx of [-1, 1]) {
    P(cyl(0.025, len - 5.4, 'y', sx * (WIDTH / 2 + 0.07), 0, FLOOR + 1.25, 6), MAT.steel);
    for (let y = -half + 2.8; y <= half - 2.8; y += 2.6) P(cyl(0.02, 0.12, 'x', sx * (WIDTH / 2 + 0.02), y, FLOOR + 1.25, 6), MAT.steel);
  }
  // หลังคา: แผงหลังคา + พัดลมระบายความร้อน + ท่อไอเสีย + เสาอากาศ
  P(rbox(2.2, len - 2.2, 0.16, 0.06, 0, 0, top + 0.06), MAT.roof);
  for (const fy of [-2.4, -0.4, 1.6]) {
    P(cyl(0.6, 0.1, 'z', 0, fy, top + 0.17, 24), MAT.roofDark);
    P(cyl(0.5, 0.11, 'z', 0, fy, top + 0.18, 24), MAT.ac);
  }
  P(rbox(0.5, 0.9, 0.3, 0.08, 0.55, -4.0, top + 0.2), MAT.roofDark);
  P(cyl(0.12, 0.35, 'z', 0.55, -4.0, top + 0.5, 10), MAT.rubber);
  P(cyl(0.02, 0.5, 'z', -0.6, half - 1.5, top + 0.3, 6), MAT.steel);
  // ใต้ท้อง: คาน + ถังน้ำมัน (มีแถบรัด)
  P(box(2.5, len - 1.2, 0.35, 0, 0, FLOOR - 0.1), MAT.under);
  P(rbox(2.2, len - 6.8, 0.8, 0.25, 0, 0, FLOOR - 0.62), MAT.under);
  for (const y of [-2, 0, 2]) P(box(2.24, 0.06, 0.82, 0, y, FLOOR - 0.62), MAT.bogie);
  bogie(parts, -half + 3.0);
  bogie(parts, half - 3.0);
  return parts;
}

// รวม geometry ที่ใช้วัสดุเดียวกันเป็นก้อนเดียว (ตู้ละประมาณ 10 draw call)
// ชิ้นที่มีหลายวัสดุ (ตัวรถ) เก็บเป็น mesh แยกพร้อมกลุ่มวัสดุเดิม
function build(parts) {
  const byMat = new Map();
  const group = new THREE.Group();
  for (const [geo, mat] of parts) {
    if (Array.isArray(mat)) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      group.add(mesh);
      group.userData.sideMaterial = mat[0];
      continue;
    }
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat).push(g);
  }
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
}

// ปรับโมเดล GLB ให้เข้าระบบพิกัดของเรา (หันหน้า +y, ขึ้น +z, ยาวตามที่กำหนด, ล้อแตะพื้น)
function normalizeGltf(scene, { length, forward = '+z' }) {
  const yUp = new THREE.Group();
  yUp.rotation.x = Math.PI / 2; // glTF ใช้แกน Y ขึ้น → หมุนให้ Z ขึ้น (+z เดิม → -y)
  yUp.add(scene);
  const oriented = new THREE.Group();
  oriented.rotation.z = { '+z': Math.PI, '-z': 0, '+x': Math.PI / 2, '-x': -Math.PI / 2 }[forward] ?? Math.PI;
  oriented.add(yUp);
  const holder = new THREE.Group();
  holder.add(oriented);
  holder.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(holder);
  const size = bb.getSize(new THREE.Vector3());
  const center = bb.getCenter(new THREE.Vector3());
  oriented.position.set(-center.x, -center.y, -bb.min.z); // กึ่งกลางที่ 0,0 และล้อแตะ z = 0
  holder.scale.setScalar(length / Math.max(size.y, 1e-6));
  holder.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return holder;
}

export class TrainModelLoader {
  constructor() {
    this.cache = new Map();
  }

  // คืนค่า { loco, coach, def } — loco/coach เป็นแม่แบบ ใช้ .clone() เพื่อสร้างตู้
  async load(def) {
    if (def.type === 'gltf') {
      try {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        const get = async (part) => {
          if (!this.cache.has(part.url)) this.cache.set(part.url, loader.loadAsync(part.url));
          const gltf = await this.cache.get(part.url);
          return normalizeGltf(gltf.scene.clone(true), part);
        };
        const [loco, coach] = await Promise.all([get(def.loco), get(def.coach)]);
        return { loco, coach, def, kind: 'gltf' };
      } catch (err) {
        console.warn('โหลดโมเดล GLB ไม่สำเร็จ ใช้โมเดลสำรองแทน', err);
      }
    }
    ensureTextures();
    const S = liveryStyle(def.style);
    const loco = build(locoParts(def.loco?.length ?? 16, S));
    const coach = build(coachParts(def.coach?.length ?? 20, S));
    return { loco, coach, def, kind: 'procedural' };
  }

  static dispose(object) {
    const shared = new Set([...Object.values(MAT), ...[...styleCache.values()].flatMap((v) => [v.coachMat, v.locoMat])]);
    object.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      for (const m of [].concat(o.material || [])) {
        if (shared.has(m)) continue;
        m.map?.dispose(); m.emissiveMap?.dispose(); m.roughnessMap?.dispose();
        m.dispose();
      }
    });
  }
}
