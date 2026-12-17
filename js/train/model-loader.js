// TrainModelLoader — โหลดโมเดล GLB/GLTF หรือสร้างโมเดลสำรอง (procedural)
// ทุกโมเดลถูกปรับให้อยู่ในระบบพิกัดเดียวกัน:
//   x = ขวา, y = หน้า (หัวรถ), z = ขึ้น, หน่วยเมตร, ล้อแตะพื้นที่ z = 0, กึ่งกลางตู้อยู่ที่ x = y = 0

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------- วัสดุ (ใช้ร่วมกันทุกตู้ เพื่อลดจำนวน shader / draw call) ----------
const M = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, ...extra });
const MAT = {
  body: M(0xf3ead7),
  stripe: M(0xc0392b),
  loco: M(0x1f4e8c),
  locoAccent: M(0xf5b400),
  window: M(0x1b2433, { roughness: 0.2, metalness: 0.4 }),
  roof: M(0xd9dde2),
  under: M(0x2a2a2a),
  wheel: M(0x444444, { metalness: 0.6 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xfff6cc, emissive: 0xfff2a8, emissiveIntensity: 2 }),
};

function box(g, w, l, h, mat, x = 0, y = 0, z = 0) {
  const geo = new THREE.BoxGeometry(w, l, h);
  geo.translate(x, y, z);
  g.push([geo, mat]);
}

function bogie(g, y) {
  box(g, 2.4, 3.2, 0.5, MAT.under, 0, y, 0.75);
  for (const wy of [-1.1, 1.1]) {
    for (const wx of [-0.75, 0.75]) {
      const geo = new THREE.CylinderGeometry(0.45, 0.45, 0.25, 12);
      geo.rotateZ(Math.PI / 2);
      geo.translate(wx, y + wy, 0.45); // ล้อรัศมี 0.45 ม. → ขอบล่างแตะ z = 0 พอดี
      g.push([geo, MAT.wheel]);
    }
  }
}

function coachParts(length) {
  const g = [], half = length / 2;
  box(g, 2.9, length, 2.8, MAT.body, 0, 0, 2.6);
  box(g, 2.95, length, 0.35, MAT.stripe, 0, 0, 1.6);
  box(g, 2.7, length - 0.4, 0.35, MAT.roof, 0, 0, 4.15);
  const n = Math.floor((length - 3) / 1.9);
  for (let i = 0; i < n; i++) {
    const y = -half + 2 + i * 1.9;
    box(g, 0.06, 1.3, 0.9, MAT.window, 1.47, y, 3.0);
    box(g, 0.06, 1.3, 0.9, MAT.window, -1.47, y, 3.0);
  }
  box(g, 2.6, length - 1, 0.4, MAT.under, 0, 0, 1.15);
  bogie(g, -half + 3.2);
  bogie(g, half - 3.2);
  return g;
}

function locoParts(length) {
  const g = [], half = length / 2;
  box(g, 2.9, length - 2.5, 2.9, MAT.loco, 0, -1.2, 2.65);
  box(g, 2.9, 2.5, 3.1, MAT.loco, 0, half - 1.25, 2.75);
  box(g, 2.6, 0.08, 1.0, MAT.window, 0, half + 0.02, 3.6);
  box(g, 2.95, length, 0.4, MAT.locoAccent, 0, 0, 1.6);
  box(g, 2.4, length - 4, 0.5, MAT.roof, 0, -1.5, 4.3);
  box(g, 0.4, 0.1, 0.25, MAT.lamp, -0.9, half + 0.05, 2.0);
  box(g, 0.4, 0.1, 0.25, MAT.lamp, 0.9, half + 0.05, 2.0);
  box(g, 2.6, length - 1, 0.4, MAT.under, 0, 0, 1.15);
  bogie(g, -half + 3);
  bogie(g, half - 3);
  return g;
}

// รวม geometry ที่ใช้วัสดุเดียวกันเป็นก้อนเดียว → ตู้ละประมาณ 6–8 draw call แทนที่จะเป็น 40+
function mergeByMaterial(parts) {
  const byMat = new Map();
  for (const [geo, mat] of parts) {
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat).push(geo);
  }
  const group = new THREE.Group();
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    group.add(new THREE.Mesh(merged, mat));
  }
  return group;
}

// ปรับโมเดล GLB ให้เข้าระบบพิกัดของเรา (หันหน้า +y, ขึ้น +z, ยาวตามที่กำหนด, ล้อแตะพื้น)
function normalizeGltf(scene, { length, forward = '+z' }) {
  // glTF ใช้แกน Y ขึ้น → หมุนรอบแกน X ให้ Z ขึ้น (หลังหมุน: +z เดิม → -y)
  const yUp = new THREE.Group();
  yUp.rotation.x = Math.PI / 2;
  yUp.add(scene);
  // หมุนรอบแกนตั้งให้หัวรถหันไปทาง +y
  const oriented = new THREE.Group();
  oriented.rotation.z = { '+z': Math.PI, '-z': 0, '+x': Math.PI / 2, '-x': -Math.PI / 2 }[forward] ?? Math.PI;
  oriented.add(yUp);
  const holder = new THREE.Group();
  holder.add(oriented);
  holder.updateMatrixWorld(true);

  const bb = new THREE.Box3().setFromObject(holder);
  const size = bb.getSize(new THREE.Vector3());
  const center = bb.getCenter(new THREE.Vector3());
  // เลื่อนให้กึ่งกลางตู้อยู่ที่ 0,0 และจุดต่ำสุด (ล้อ) อยู่ที่ z = 0
  oriented.position.set(-center.x, -center.y, -bb.min.z);
  // ย่อ/ขยายให้ยาวตามความยาวจริงของตู้
  holder.scale.setScalar(length / Math.max(size.y, 1e-6));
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
    const loco = mergeByMaterial(locoParts(def.loco?.length ?? 16));
    const coach = mergeByMaterial(coachParts(def.coach?.length ?? 20));
    return { loco, coach, def, kind: 'procedural' };
  }

  static dispose(object) {
    object.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && !Object.values(MAT).includes(o.material)) {
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      }
    });
  }
}
