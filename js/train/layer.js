// TrainLayer — MapLibre custom 3D layer ที่วาดรถไฟด้วย Three.js
// ใช้ WebGL context เดียวกับแผนที่ → โมเดลอยู่ในระบบพิกัดเดียวกับแผนที่ ซูม/หมุน/เอียงแล้วตรงกันเสมอ
//
// ระบบพิกัด: จุดอ้างอิง (origin) = ตำแหน่งหัวรถในแต่ละเฟรม (ลดปัญหาความแม่นยำของ float32)
//   x = ตะวันออก, y = เหนือ, z = ขึ้น (เมตร) — แปลงเป็น Mercator ด้วย scale(s, -s, s)

import * as THREE from 'three';
import { TrainModelLoader } from './model-loader.js?v=0.3.0';
import { TrainPositionController, TrainRotationController } from './controllers.js?v=0.3.0';
import { TRAIN_MODELS, DEFAULT_MODEL, MODEL_SCALE } from './models.js?v=0.3.0';

const maplibregl = window.maplibregl;

export class TrainLayer {
  constructor(route, { modelId = DEFAULT_MODEL } = {}) {
    this.id = 'train-3d';
    this.type = 'custom';
    this.renderingMode = '3d';
    this.route = route;
    this.modelDef = TRAIN_MODELS[modelId] || TRAIN_MODELS[DEFAULT_MODEL];
    this.distance = 0;
    this.dir = 1;
    this.speed = 0;
    this.lastRender = performance.now();

    // ผังขบวน: หัวรถจักร + ตู้โดยสาร (ระยะเป็นเมตร รวมการขยายโมเดลแล้ว)
    const lengths = [this.modelDef.loco.length, ...Array(this.modelDef.coaches).fill(this.modelDef.coach.length)];
    const gap = 1;
    let offset = 0;
    this.layout = lengths.map((len) => {
      const item = { len: len * MODEL_SCALE, center: (offset + len / 2) * MODEL_SCALE };
      offset += len + gap;
      return item;
    });
    this.trainLength = offset * MODEL_SCALE;

    this.position = new TrainPositionController(route, this.layout);
    this.rotation = new TrainRotationController();
    this.cars = [];
    this.ready = false;
  }

  setState(distance, dir, speed) {
    this.distance = distance;
    this.dir = dir;
    this.speed = speed;
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-60, -90, 140);
    this.scene.add(sun);

    // สร้าง renderer ครั้งเดียว ใช้ canvas/context ของแผนที่
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;

    new TrainModelLoader().load(this.modelDef).then(({ loco, coach, kind }) => {
      if (!this.scene) return; // layer ถูกถอดไปแล้ว
      this.modelKind = kind;
      this.cars = this.layout.map((_, i) => {
        const car = (i === 0 ? loco : coach).clone();
        car.scale.multiplyScalar(MODEL_SCALE);
        car.rotation.order = 'ZYX'; // หมุนตามทิศก่อน แล้วค่อยเอียง
        this.scene.add(car);
        return car;
      });
      this.ready = true;
      map.triggerRepaint();
    });
  }

  onRemove() {
    for (const car of this.cars) TrainModelLoader.dispose(car);
    this.scene = null;
    this.cars = [];
    this.renderer?.dispose();
  }

  render(gl, matrix) {
    if (!this.ready) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastRender) / 1000);
    this.lastRender = now;

    const head = this.route.pointAt(this.distance);
    const origin = maplibregl.MercatorCoordinate.fromLngLat([head.lng, head.lat], 0);
    const s = origin.meterInMercatorCoordinateUnits();

    const placed = this.position.compute(this.distance, this.dir);
    const rot = this.rotation.compute(placed, this.speed, dt);

    placed.forEach((p, i) => {
      const car = this.cars[i];
      const mc = maplibregl.MercatorCoordinate.fromLngLat([p.mid.lng, p.mid.lat], 0);
      car.position.set((mc.x - origin.x) / s, -(mc.y - origin.y) / s, 0);
      car.rotation.z = (-rot[i].heading * Math.PI) / 180;
      car.rotation.y = (rot[i].bank * Math.PI) / 180;
    });

    const m = new THREE.Matrix4().fromArray(matrix);
    const l = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z).scale(new THREE.Vector3(s, -s, s));
    this.camera.projectionMatrix = m.multiply(l);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
