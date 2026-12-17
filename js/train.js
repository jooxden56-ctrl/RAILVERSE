// โมเดลรถไฟ 3D (Three.js) ที่วาดลงบนแผนที่ MapLibre ผ่าน custom layer
// ระบบพิกัดภายในโมเดล: x = ตะวันออก, y = เหนือ, z = ขึ้น (หน่วยเมตร) และหัวรถหันไปทาง +y

import * as THREE from 'three';

const maplibregl = window.maplibregl;

const COLORS = {
  body: 0xf3ead7, // ครีม
  stripe: 0xc0392b, // แดง
  loco: 0x1f4e8c, // น้ำเงิน
  locoAccent: 0xf5b400,
  window: 0x1b2433,
  roof: 0xd9dde2,
  under: 0x2a2a2a,
};

function mat(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide, ...extra });
}

function box(w, l, h, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, l, h), material);
  m.position.set(x, y, z);
  return m;
}

function bogie(y) {
  const g = new THREE.Group();
  g.add(box(2.4, 3.2, 0.5, mat(COLORS.under), 0, y, 0.75));
  const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.25, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const wy of [-1.1, 1.1]) {
    for (const wx of [-0.75, 0.75]) {
      const w = new THREE.Mesh(wheelGeo, mat(0x444444, { metalness: 0.6 }));
      w.position.set(wx, y + wy, 0.45);
      g.add(w);
    }
  }
  return g;
}

function makeCoach(length = 20) {
  const g = new THREE.Group();
  const half = length / 2;
  g.add(box(2.9, length, 2.8, mat(COLORS.body), 0, 0, 2.6));
  g.add(box(2.95, length, 0.35, mat(COLORS.stripe), 0, 0, 1.6)); // แถบล่าง
  g.add(box(2.7, length - 0.4, 0.35, mat(COLORS.roof), 0, 0, 4.15)); // หลังคา
  // หน้าต่างทั้งสองข้าง
  const winMat = mat(COLORS.window, { roughness: 0.2, metalness: 0.4 });
  const n = Math.floor((length - 3) / 1.9);
  for (let i = 0; i < n; i++) {
    const y = -half + 2 + i * 1.9;
    g.add(box(0.06, 1.3, 0.9, winMat, 1.47, y, 3.0));
    g.add(box(0.06, 1.3, 0.9, winMat, -1.47, y, 3.0));
  }
  g.add(box(2.6, length - 1, 0.4, mat(COLORS.under), 0, 0, 1.15)); // ใต้ท้อง
  g.add(bogie(-half + 3.2));
  g.add(bogie(half - 3.2));
  return g;
}

function makeLoco(length = 16) {
  const g = new THREE.Group();
  const half = length / 2;
  g.add(box(2.9, length - 2.5, 2.9, mat(COLORS.loco), 0, -1.2, 2.65));
  // ห้องคนขับด้านหน้า
  g.add(box(2.9, 2.5, 3.1, mat(COLORS.loco), 0, half - 1.25, 2.75));
  g.add(box(2.6, 0.08, 1.0, mat(COLORS.window, { roughness: 0.15, metalness: 0.5 }), 0, half + 0.02, 3.6));
  g.add(box(2.95, length, 0.4, mat(COLORS.locoAccent), 0, 0, 1.6)); // แถบเหลือง
  g.add(box(2.4, length - 4, 0.5, mat(COLORS.roof), 0, -1.5, 4.3)); // หลังคา/พัดลม
  // ไฟหน้า
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6cc, emissive: 0xfff2a8, emissiveIntensity: 2 });
  g.add(box(0.4, 0.1, 0.25, lamp, -0.9, half + 0.05, 2.0));
  g.add(box(0.4, 0.1, 0.25, lamp, 0.9, half + 0.05, 2.0));
  g.add(box(2.6, length - 1, 0.4, mat(COLORS.under), 0, 0, 1.15));
  g.add(bogie(-half + 3));
  g.add(bogie(half - 3));
  return g;
}

// ขยายโมเดลให้ใหญ่กว่าของจริง เพื่อให้มองเห็นชัดบนแผนที่ (แบบเกม)
export const MODEL_SCALE = 3;

export class TrainLayer {
  constructor(route, { coaches = 4 } = {}) {
    this.id = 'train-3d';
    this.type = 'custom';
    this.renderingMode = '3d';
    this.route = route;
    this.distance = 0; // ระยะของหัวรถจากต้นทาง (เมตร)
    this.dir = 1; // +1 ไปปลายทาง, -1 กลับต้นทาง
    // ความยาวแต่ละคัน และระยะกึ่งกลางของแต่ละคันนับจากหัวขบวน
    this.layout = [];
    let offset = 0;
    const lengths = [16, ...Array(coaches).fill(20)];
    for (const len of lengths) {
      this.layout.push({ len, center: (offset + len / 2) * MODEL_SCALE });
      offset += len + 1;
    }
    offset *= MODEL_SCALE;
    this.trainLength = offset;
  }

  setPosition(distance, dir) {
    this.distance = distance;
    this.dir = dir;
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-60, -90, 140);
    this.scene.add(sun);

    this.cars = this.layout.map((c, i) => {
      const car = i === 0 ? makeLoco(c.len) : makeCoach(c.len);
      car.scale.setScalar(MODEL_SCALE);
      this.scene.add(car);
      return car;
    });

    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
  }

  render(gl, matrix) {
    const head = this.route.pointAt(this.distance);
    const origin = maplibregl.MercatorCoordinate.fromLngLat([head.lng, head.lat], 0);
    const s = origin.meterInMercatorCoordinateUnits();

    this.cars.forEach((car, i) => {
      const d = this.distance - this.dir * this.layout[i].center;
      const p = this.route.pointAt(d);
      const mc = maplibregl.MercatorCoordinate.fromLngLat([p.lng, p.lat], 0);
      car.position.set((mc.x - origin.x) / s, -(mc.y - origin.y) / s, 0);
      const heading = p.bearing + (this.dir < 0 ? 180 : 0);
      car.rotation.z = (-heading * Math.PI) / 180;
    });

    const m = new THREE.Matrix4().fromArray(matrix);
    const l = new THREE.Matrix4()
      .makeTranslation(origin.x, origin.y, origin.z)
      .scale(new THREE.Vector3(s, -s, s));
    this.camera.projectionMatrix = m.multiply(l);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
