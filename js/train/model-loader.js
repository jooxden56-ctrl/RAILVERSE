// TrainModelLoader — โหลดโมเดล GLB/GLTF หรือสร้างโมเดลสำรองแบบละเอียด (procedural)
// ทุกโมเดลถูกปรับให้อยู่ในระบบพิกัดเดียวกัน:
//   x = ขวา, y = หน้า (หัวรถ), z = ขึ้น, หน่วยเมตร, ล้อแตะพื้นที่ z = 0, กึ่งกลางตู้อยู่ที่ x = y = 0
//
// โมเดลสำรอง: ตัวรถโค้งมน (extrude + bevel), ลายรถวาดด้วย canvas (หน้าต่าง ประตู แถบสี รอยต่อแผ่นเหล็ก),
// วัสดุ PBR สะท้อนท้องฟ้า, หลังคาและแอร์, โบกี้/ล้อ/สปริง, อุปกรณ์ใต้ท้อง, ทางเชื่อมระหว่างตู้, ไฟหน้า
// และไฟในห้องโดยสารตอนกลางคืน

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const FLOOR = 1.15; // ความสูงพื้นตัวรถจากหัวราง (ม.)
const WIDTH = 2.9;

// ---------- วัสดุ (ใช้ร่วมกันทุกตู้) ----------
const std = (o) => new THREE.MeshStandardMaterial(o);
export const MAT = {
  coachBody: std({ color: 0xe6e9ed, roughness: 0.55, metalness: 0.05, envMapIntensity: 0.5 }),
  locoBody: std({ color: 0x173a78, roughness: 0.45, metalness: 0.15, envMapIntensity: 0.6 }),
  roof: std({ color: 0xb9bec4, roughness: 0.45, metalness: 0.6 }),
  roofDark: std({ color: 0x5b6168, roughness: 0.55, metalness: 0.5 }),
  glass: std({ color: 0x1a2430, roughness: 0.05, metalness: 0.3, envMapIntensity: 1.6 }),
  rubber: std({ color: 0x1b1b1d, roughness: 0.9, metalness: 0 }),
  under: std({ color: 0x2b2d31, roughness: 0.75, metalness: 0.3 }),
  bogie: std({ color: 0x1f2124, roughness: 0.6, metalness: 0.45 }),
  steel: std({ color: 0x9aa0a6, roughness: 0.3, metalness: 0.9 }),
  yellow: std({ color: 0xf2b705, roughness: 0.35, metalness: 0.1 }),
  headlamp: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 2.5, roughness: 0.1 }),
  marker: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2a1a, emissiveIntensity: 1.5, roughness: 0.2 }),
};

// ---------- ลายข้างรถ (วาดด้วย canvas) ----------
const PX = 100; // พิกเซลต่อเมตร

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function glass(g, x, y, w, h, r) {
  const grad = g.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, '#9db4c8');
  grad.addColorStop(0.35, '#3d4f63');
  grad.addColorStop(1, '#141c26');
  g.fillStyle = grad;
  roundRect(g, x, y, w, h, r);
  g.fill();
  g.strokeStyle = 'rgba(210,215,222,0.9)';
  g.lineWidth = 3;
  g.stroke();
}

function makeTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ลายตู้โดยสาร: ตัวรถขาว, แถบหน้าต่างน้ำเงิน, เส้นแดง, ประตูทั้งสองปลาย, รอยต่อแผ่นเหล็ก
// คืนค่า { map, emissiveMap } — emissiveMap = แสงไฟในห้องโดยสาร (ใช้ตอนกลางคืน)
function coachSideTextures(len, h) {
  const W = Math.round(len * PX), H = Math.round(h * PX);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const e = document.createElement('canvas'); e.width = W; e.height = H;
  const g = c.getContext('2d'), ge = e.getContext('2d');
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);

  const body = g.createLinearGradient(0, 0, 0, H);
  body.addColorStop(0, '#f7f9fb'); body.addColorStop(1, '#d9dde2');
  g.fillStyle = body; g.fillRect(0, 0, W, H);

  const z = (m) => H - m * PX; // ความสูงจากขอบล่างของแผ่นลาย (ม.) → y ในภาพ
  // แถบล่าง
  g.fillStyle = '#1f3f86'; g.fillRect(0, z(0.42), W, 0.16 * PX);
  g.fillStyle = '#c8202f'; g.fillRect(0, z(0.6), W, 0.06 * PX);
  // แถบหน้าต่าง
  g.fillStyle = '#20345f'; g.fillRect(0, z(2.05), W, 1.05 * PX);
  g.fillStyle = '#c8202f'; g.fillRect(0, z(0.95), W, 0.05 * PX);

  // ประตูทั้งสองปลาย
  const doorW = 0.95 * PX;
  for (const x of [0.45 * PX, W - 0.45 * PX - doorW]) {
    g.fillStyle = '#e8ebef'; g.fillRect(x, z(2.25), doorW, 2.2 * PX);
    g.strokeStyle = '#8b939c'; g.lineWidth = 3; g.strokeRect(x, z(2.25), doorW, 2.2 * PX);
    glass(g, x + 0.2 * PX, z(2.0), doorW - 0.4 * PX, 0.75 * PX, 10);
    ge.fillStyle = '#5a4a30'; roundRect(ge, x + 0.2 * PX, z(2.0), doorW - 0.4 * PX, 0.75 * PX, 10); ge.fill();
  }
  // หน้าต่างผู้โดยสาร
  const start = 1.75, end = len - 1.75, winW = 1.05, gap = 0.32;
  const n = Math.floor((end - start + gap) / (winW + gap));
  const off = (end - start - (n * winW + (n - 1) * gap)) / 2;
  for (let i = 0; i < n; i++) {
    const x = (start + off + i * (winW + gap)) * PX;
    glass(g, x, z(1.98), winW * PX, 0.88 * PX, 14);
    const warm = ge.createLinearGradient(0, z(1.98), 0, z(1.1));
    warm.addColorStop(0, '#ffe6b0'); warm.addColorStop(1, '#c8963c');
    ge.fillStyle = warm; roundRect(ge, x, z(1.98), winW * PX, 0.88 * PX, 14); ge.fill();
  }
  // รอยต่อแผ่นเหล็ก
  g.strokeStyle = 'rgba(120,130,140,0.25)'; g.lineWidth = 2;
  for (let m = 1.5; m < len - 1; m += 2.1) {
    g.beginPath(); g.moveTo(m * PX, 0); g.lineTo(m * PX, z(2.1)); g.stroke();
  }
  // ขอบบนเงาเข้ม (ให้ดูโค้งรับหลังคา)
  const top = g.createLinearGradient(0, 0, 0, 0.25 * PX);
  top.addColorStop(0, 'rgba(0,0,0,0.25)'); top.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = top; g.fillRect(0, 0, W, 0.25 * PX);
  return { map: makeTexture(c), emissiveMap: makeTexture(e) };
}

// ลายหัวรถจักร: น้ำเงิน, แถบเหลือง/ขาว, ตะแกรงระบายอากาศ, ประตูและหน้าต่างห้องคนขับ
function locoSideTextures(len, h, cab) {
  const W = Math.round(len * PX), H = Math.round(h * PX);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const e = document.createElement('canvas'); e.width = W; e.height = H;
  const g = c.getContext('2d'), ge = e.getContext('2d');
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  const z = (m) => H - m * PX;

  const body = g.createLinearGradient(0, 0, 0, H);
  body.addColorStop(0, '#24519c'); body.addColorStop(1, '#13306a');
  g.fillStyle = body; g.fillRect(0, 0, W, H);
  g.fillStyle = '#f2b705'; g.fillRect(0, z(0.55), W, 0.3 * PX);
  g.fillStyle = '#ffffff'; g.fillRect(0, z(0.7), W, 0.08 * PX);
  g.fillStyle = '#ffffff'; g.fillRect(0, z(1.42), W, 0.05 * PX);

  // ตะแกรงระบายอากาศช่วงกลาง
  for (const [a, b] of [[cab + 1.0, len / 2 - 0.6], [len / 2 + 0.6, len - cab - 1.0]]) {
    g.fillStyle = '#0d2350'; g.fillRect(a * PX, z(1.32), (b - a) * PX, 0.5 * PX);
    g.strokeStyle = 'rgba(160,180,210,0.55)'; g.lineWidth = 2;
    for (let y = z(1.28); y < z(0.86); y += 7) { g.beginPath(); g.moveTo(a * PX + 4, y); g.lineTo(b * PX - 4, y); g.stroke(); }
  }
  // ห้องคนขับทั้งสองปลาย: ประตู + หน้าต่าง + ราวจับ
  for (const end of [0, 1]) {
    const x0 = end ? (len - cab) * PX : 0;
    const dx = end ? cab * PX - 0.9 * PX : 0.25 * PX;
    g.strokeStyle = '#0b1c3e'; g.lineWidth = 3;
    g.strokeRect(x0 + dx, z(1.4), 0.65 * PX, 1.32 * PX); // ประตู
    const wx = end ? x0 + 0.15 * PX : x0 + 1.05 * PX;
    glass(g, wx, z(1.38), 0.75 * PX, 0.5 * PX, 8);
    ge.fillStyle = '#4a3a20'; roundRect(ge, wx, z(1.38), 0.75 * PX, 0.5 * PX, 8); ge.fill();
    g.strokeStyle = '#d0d4d8'; g.lineWidth = 4;
    const hx = end ? x0 + dx - 0.1 * PX : x0 + dx + 0.75 * PX;
    g.beginPath(); g.moveTo(hx, z(1.25)); g.lineTo(hx, z(0.3)); g.stroke();
  }
  return { map: makeTexture(c), emissiveMap: makeTexture(e) };
}

// ---------- เรขาคณิต ----------
// แปลงรูปร่างด้านข้าง (y, z) เป็นตัวรถ 3 มิติ: extrude ไปตามความกว้าง (แกน x) พร้อม bevel ให้ขอบมน
const PERMUTE = new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1); // (sx,sy,sz) → (x=sz, y=sx, z=sy)

function bodyFromProfile(points, width, bevel) {
  // points = รูปร่างด้านนอกจริง; หดเข้าเท่ากับ bevel เพราะ bevel จะขยายกลับออกมา
  const cy = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cz = points.reduce((s, p) => s + p[1], 0) / points.length;
  const inset = points.map(([y, z]) => [y - Math.sign(y - cy) * bevel, z - Math.sign(z - cz) * bevel]);
  const shape = new THREE.Shape(inset.map(([y, z]) => new THREE.Vector2(y, z)));
  const depth = width - 2 * bevel;
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 6 });
  geo.applyMatrix4(PERMUTE);
  geo.translate(-depth / 2, 0, 0);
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

// แผ่นลายด้านข้างทั้งสองฝั่ง
function sidePanels(y0, y1, z0, z1) {
  const x = WIDTH / 2 + 0.006;
  return [
    quad([x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]),
    quad([-x, y1, z0], [-x, y0, z0], [-x, y0, z1], [-x, y1, z1]),
  ];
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
  }
  P(box(1.6, 0.5, 0.3, 0, y, 0.85), MAT.bogie); // คานกลาง
  for (const wy of [-1.2, 1.2]) {
    for (const sx of [-1, 1]) {
      P(cyl(0.46, 0.12, 'x', sx * 0.72, y + wy, 0.46), MAT.steel); // ล้อ (ขอบล่างแตะ z = 0)
      P(cyl(0.5, 0.03, 'x', sx * 0.66, y + wy, 0.5), MAT.steel); // บังใบล้อ
    }
    P(cyl(0.08, 1.5, 'x', 0, y + wy, 0.46, 8), MAT.bogie); // เพลา
  }
}

function coachParts(len) {
  const parts = [], half = len / 2, top = 4.05;
  const P = (geo, mat) => parts.push([geo, mat]);
  P(bodyFromProfile([[-half, FLOOR], [half, FLOOR], [half, top], [-half, top]], WIDTH, 0.28), MAT.coachBody);
  // หลังคา + เครื่องปรับอากาศ
  P(rbox(2.5, len - 1.2, 0.12, 0.05, 0, 0, top + 0.02), MAT.roof);
  for (const ay of [-half + 3.2, half - 3.2]) P(rbox(1.6, 2.6, 0.38, 0.12, 0, ay, top + 0.22), MAT.roofDark);
  // ลายด้านข้าง
  const z0 = FLOOR + 0.12, z1 = top - 0.33;
  const tex = coachSideTextures(len - 0.6, z1 - z0);
  for (const g of sidePanels(-half + 0.3, half - 0.3, z0, z1)) P(g, 'side');
  // ปลายตู้: ประตูทางเชื่อม + ทางเชื่อมยาง + ข้อต่อพ่วง
  for (const s of [-1, 1]) {
    const ye = s * (half + 0.003);
    P(quad([s * 0.45, ye, FLOOR + 0.1], [-s * 0.45, ye, FLOOR + 0.1], [-s * 0.45, ye, FLOOR + 2.2], [s * 0.45, ye, FLOOR + 2.2]), MAT.roofDark);
    P(rbox(1.5, 0.55, 2.35, 0.12, 0, s * (half + 0.22), FLOOR + 1.25), MAT.rubber);
    P(box(0.35, 0.6, 0.3, 0, s * (half + 0.15), 0.95), MAT.steel);
  }
  // ใต้ท้อง: คาน + กล่องอุปกรณ์
  P(box(2.5, len - 1, 0.35, 0, 0, FLOOR - 0.1), MAT.under);
  for (const [w, l, y] of [[1.6, 2.4, -2.2], [1.2, 1.6, 0.6], [1.8, 2.0, 3.0]]) P(rbox(w, l, 0.55, 0.06, 0, y, FLOOR - 0.5), MAT.under);
  bogie(parts, -half + 3.2);
  bogie(parts, half - 3.2);
  return { parts, tex };
}

function locoParts(len) {
  const parts = [], half = len / 2, top = 4.1, cab = 2.4;
  const P = (geo, mat) => parts.push([geo, mat]);
  // ตัวรถ: ห้องคนขับทั้งสองปลาย หน้าลาด + กระจกหน้าเอียง
  const nose = [
    [-half + 0.25, FLOOR], [half - 0.25, FLOOR], [half, FLOOR + 0.5], [half, 2.75], [half - 0.75, top],
    [-half + 0.75, top], [-half, 2.75], [-half, FLOOR + 0.5],
  ];
  P(bodyFromProfile(nose, WIDTH, 0.22), MAT.locoBody);
  for (const s of [-1, 1]) {
    // กระจกหน้าเอียงตามความลาดของหัวรถ
    const yb = s * (half + 0.012), yt = s * (half - 0.75 + 0.012);
    P(quad([s * 1.12, yb - s * 0.04, 2.85], [-s * 1.12, yb - s * 0.04, 2.85], [-s * 1.0, yt + s * 0.08, top - 0.12], [s * 1.0, yt + s * 0.08, top - 0.12]), MAT.glass);
    // แผงเหลืองหน้ารถ
    P(quad([s * 1.3, yb, FLOOR + 0.55], [-s * 1.3, yb, FLOOR + 0.55], [-s * 1.3, yb, FLOOR + 1.35], [s * 1.3, yb, FLOOR + 1.35]), MAT.yellow);
    // ไฟ: ด้านหน้า = ไฟหน้าขาว, ด้านหลัง = ไฟท้ายแดง
    const lamp = s > 0 ? MAT.headlamp : MAT.marker;
    for (const lx of [-0.85, 0.85]) P(cyl(0.13, 0.06, 'y', lx, s * (half + 0.03), FLOOR + 1.6), lamp);
    P(cyl(0.11, 0.06, 'y', 0, s * (half - 0.72), top - 0.02), lamp);
    // กันชนหน้า (pilot) + ข้อต่อพ่วง
    P(quad([s * 1.35, s * (half + 0.15), 0.35], [-s * 1.35, s * (half + 0.15), 0.35], [-s * 1.4, s * (half + 0.02), FLOOR], [s * 1.4, s * (half + 0.02), FLOOR]), MAT.under);
    P(box(0.35, 0.6, 0.3, 0, s * (half + 0.15), 0.95), MAT.steel);
  }
  // ลายด้านข้าง (ช่วงผนังตรงใต้ความลาดของหัวรถ)
  const z0 = FLOOR + 0.1, z1 = 2.75;
  const tex = locoSideTextures(len - 0.7, z1 - z0, cab);
  for (const g of sidePanels(-half + 0.35, half - 0.35, z0, z1)) P(g, 'side');
  // หลังคา: พัดลมระบายความร้อน + ท่อไอเสีย
  P(rbox(2.2, len - 2.2, 0.16, 0.06, 0, 0, top + 0.06), MAT.roof);
  for (const fy of [-2.2, 0, 2.2]) P(cyl(0.55, 0.12, 'z', 0, fy, top + 0.18, 20), MAT.roofDark);
  P(cyl(0.15, 0.4, 'z', 0.5, -3.6, top + 0.3, 10), MAT.rubber);
  // ใต้ท้อง: คาน + ถังน้ำมัน
  P(box(2.5, len - 1.2, 0.35, 0, 0, FLOOR - 0.1), MAT.under);
  P(rbox(2.2, len - 6.8, 0.8, 0.25, 0, 0, FLOOR - 0.62), MAT.under);
  bogie(parts, -half + 3.0);
  bogie(parts, half - 3.0);
  return { parts, tex };
}

// รวม geometry ที่ใช้วัสดุเดียวกันเป็นก้อนเดียว → ตู้ละประมาณ 10 draw call
function build({ parts, tex }) {
  const side = new THREE.MeshStandardMaterial({
    map: tex.map, emissiveMap: tex.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0,
    roughness: 0.6, metalness: 0, envMapIntensity: 0.45,
  });
  const byMat = new Map();
  for (const [geo, matKey] of parts) {
    const mat = matKey === 'side' ? side : matKey;
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat).push(g);
  }
  const group = new THREE.Group();
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    group.add(mesh);
  }
  group.userData.sideMaterial = side;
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
    const loco = build(locoParts(def.loco?.length ?? 16));
    const coach = build(coachParts(def.coach?.length ?? 20));
    return { loco, coach, def, kind: 'procedural' };
  }

  static dispose(object) {
    const shared = new Set(Object.values(MAT));
    object.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && !shared.has(o.material)) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          m.map?.dispose();
          m.emissiveMap?.dispose();
          m.dispose();
        }
      }
    });
  }
}
