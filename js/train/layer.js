// TrainLayer — MapLibre custom 3D layer ที่วาดรถไฟด้วย Three.js
// ใช้ WebGL context เดียวกับแผนที่ → โมเดลอยู่ในระบบพิกัดเดียวกับแผนที่ ซูม/หมุน/เอียงแล้วตรงกันเสมอ
//
// ระบบพิกัด: จุดอ้างอิง (origin) = ตำแหน่งหัวรถในแต่ละเฟรม (ลดปัญหาความแม่นยำของ float32)
//   ภายในกลุ่ม world: x = ตะวันออก, y = เหนือ, z = ขึ้น (เมตร)
//   การพลิกแกน y ให้ตรงกับ Mercator (y ชี้ใต้) ทำใน projection matrix (scale s, -s, s)
//   ร่วมกับ matrix ของ MapLibre (ซึ่งพลิกแกนอยู่แล้ว) ผลรวมจึงไม่พลิกด้าน → ผิวด้านนอกหันหากล้องถูกต้อง
//   (ถ้าพลิกที่ world แทน Three.js จะกลับด้านการคัดหน้าผิด ทำให้เห็นทะลุตัวรถ)
//
// แสง: ดวงอาทิตย์ (ทิศและสีตามเวลาจริง) + เงาของรถไฟบนพื้น + แสงท้องฟ้า + เงาสะท้อนท้องฟ้าบนตัวรถ

import * as THREE from 'three';
import { TrainModelLoader } from './model-loader.js?v=0.14.1';
import { TrainPositionController, TrainRotationController } from './controllers.js?v=0.14.1';
import { TRAIN_MODELS, DEFAULT_MODEL, MODEL_SCALE } from './models.js?v=0.14.1';

const maplibregl = window.maplibregl;
const PROFILE_STEP = 40; // ระยะห่างจุดอ่านความสูงตามราง (ม.)
const PROFILE_WINDOW = 320; // ความยาวช่วงเฉลี่ยให้รางเรียบ (ม.)

// ท้องฟ้าจำลองสำหรับสร้างเงาสะท้อน (environment map)
function skyEnvScene(sky, horizon) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { top: { value: new THREE.Color(sky) }, hor: { value: new THREE.Color(horizon) }, ground: { value: new THREE.Color(0x6d6a63) } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 ground; varying vec3 vDir;
      void main(){ float h = vDir.z; vec3 c = h > 0.0 ? mix(hor, top, pow(h, 0.6)) : mix(hor, ground, pow(-h, 0.4)); gl_FragColor = vec4(c, 1.0); }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat));
  return scene;
}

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
    this.lighting = null;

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
    this.elev = []; // ความสูงของแต่ละตู้ (ทำให้นุ่มตามเวลาแล้ว)
    this.pitch = [];
    this.profile = new Map(); // ความสูงพื้นตามแนวราง: ดัชนีจุด (ทุก PROFILE_STEP ม.) → { e, t }
  }

  // ความสูงพื้นจริง ณ จุดเดียว (เมตร รวมการขยายความสูงแล้ว) — null = ข้อมูลยังไม่โหลด
  sampleTerrain(d) {
    const p = this.route.pointAt(d);
    return this.map.queryTerrainElevation([p.lng, p.lat]);
  }

  // "ระดับราง" ที่ระยะ d: เฉลี่ยความสูงพื้นตามแนวรางในช่วง ±PROFILE_WINDOW ม. (ถ่วงน้ำหนักแบบสามเหลี่ยม)
  // รางจริงไม่ขึ้นลงตามหลุม/เนิน/ตึก/ต้นไม้ที่ปนในข้อมูลความสูง จึงต้องทำให้เรียบ
  // ทุกตู้ใช้โปรไฟล์เดียวกัน → ตู้ต่อกันพอดี ไม่เหลื่อมเป็นขั้นบันได
  railLevel(d) {
    if (!this.map.getTerrain?.()) return 0;
    const STEP = PROFILE_STEP, W = PROFILE_WINDOW, now = performance.now();
    const i0 = Math.floor((d - W) / STEP), i1 = Math.ceil((d + W) / STEP);
    let sum = 0, wsum = 0;
    for (let i = i0; i <= i1; i++) {
      const di = Math.max(0, Math.min(this.route.length, i * STEP));
      let s = this.profile.get(i);
      // อ่านใหม่ถ้ายังไม่มี หรือค่าเก่าเกิน 4 วินาที (ข้อมูลความสูงละเอียดขึ้นเมื่อโหลดเพิ่ม)
      if (!s || now - s.t > 4000) {
        const e = this.sampleTerrain(di);
        if (e != null) { s = { e, t: now }; this.profile.set(i, s); }
      }
      if (!s) continue;
      const w = 1 - Math.abs(di - d) / (W + STEP);
      sum += s.e * w; wsum += w;
    }
    if (this.profile.size > 4000) this.profile.clear(); // กันหน่วยความจำโต (ระหว่างเดินทางไกล)
    return wsum > 0 ? sum / wsum : null;
  }

  setState(distance, dir, speed) {
    this.distance = distance;
    this.dir = dir;
    this.speed = speed;
  }

  // palette จาก sky.js + ทิศดวงอาทิตย์ (องศา) → ปรับแสง เงา เงาสะท้อน และไฟในห้องโดยสาร
  setLighting(palette, sunBearing, sunAltitude) {
    this.lighting = { palette, sunBearing, sunAltitude };
    if (!this.scene) return;
    const p = palette;
    const b = (sunBearing * Math.PI) / 180;
    const a = (Math.max(sunAltitude, 3) * Math.PI) / 180; // ต่ำกว่านี้เงาจะยาวเกินไป
    this.sunDir.set(Math.sin(b) * Math.cos(a), Math.cos(b) * Math.cos(a), Math.sin(a));
    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    this.sun.castShadow = this.shadowsAllowed !== false && p.sunIntensity > 0.15;
    this.hemi.color.set(p.ambient);
    this.hemi.intensity = p.ambientIntensity;
    this.shadowPlane.material.opacity = 0.32 * Math.min(1, p.sunIntensity / 1.5);
    for (const car of this.cars) {
      const side = car.userData.sideMaterial;
      if (side) side.emissiveIntensity = p.night * 1.4; // ไฟในห้องโดยสารตอนค่ำ
    }
    // สร้างเงาสะท้อนท้องฟ้าใหม่เมื่อสีท้องฟ้าเปลี่ยน
    const key = p.sky + p.horizon;
    if (key !== this.envKey && this.renderer) {
      this.envKey = key;
      const env = this.pmrem.fromScene(skyEnvScene(p.sky, p.horizon), 0.02).texture;
      this.scene.environment?.dispose();
      this.scene.environment = env;
      this.scene.environmentIntensity = 0.35 + 0.65 * (1 - p.night);
      this.renderer.resetState();
    }
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.hemi = new THREE.HemisphereLight(0xdde6f4, 0x5a554c, 1.2);
    this.hemi.position.set(0, 0, 1);
    this.world.add(this.hemi);
    this.sunDir = new THREE.Vector3(0.4, -0.5, 0.75);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    const r = this.trainLength * 0.6 + 30;
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 2000 });
    this.world.add(this.sun, this.sun.target);

    // พื้นรับเงา (โปร่งใส มีแต่เงา)
    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(this.trainLength * 2 + 200, this.trainLength * 2 + 200),
      new THREE.ShadowMaterial({ opacity: 0.32, depthWrite: false }),
    );
    this.shadowPlane.receiveShadow = true;
    this.shadowPlane.position.z = 0.05;
    this.world.add(this.shadowPlane);

    // สร้าง renderer ครั้งเดียว ใช้ canvas/context ของแผนที่
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    this.loadModel();
  }

  // เปลี่ยนรุ่นรถไฟขณะใช้งาน (ความยาวตู้เท่าเดิม จึงไม่ต้องคำนวณตำแหน่งใหม่)
  setModel(id) {
    const def = TRAIN_MODELS[id];
    if (!def || def === this.modelDef) return;
    this.modelDef = def;
    if (this.renderer) this.loadModel();
  }

  loadModel() {
    const map = this.map;
    const token = (this._loadToken = (this._loadToken || 0) + 1);
    new TrainModelLoader().load(this.modelDef).then(({ loco, coach, kind }) => {
      if (!this.scene || token !== this._loadToken) return; // layer ถูกถอดไปแล้ว / มีการเปลี่ยนรุ่นซ้อน
      for (const car of this.cars || []) { this.world.remove(car); TrainModelLoader.dispose(car); }
      this.modelKind = kind;
      this.cars = this.layout.map((_, i) => {
        const src = i === 0 ? loco : coach;
        const car = src.clone();
        car.userData.sideMaterial = src.userData.sideMaterial;
        car.scale.multiplyScalar(MODEL_SCALE);
        car.rotation.order = 'ZYX'; // หมุนตามทิศก่อน แล้วค่อยเอียงเข้าโค้ง
        this.world.add(car);
        return car;
      });
      this.ready = true;
      if (this.lighting) {
        this.envKey = null;
        this.setLighting(this.lighting.palette, this.lighting.sunBearing, this.lighting.sunAltitude);
      }
      map.triggerRepaint();
    });
  }

  // ระดับคุณภาพ: 0 = เต็ม, 1 = เงาละเอียดน้อยลง, 2 = ไม่มีเงา
  setQuality(level) {
    this.quality = level;
    if (!this.sun) return;
    const size = level === 0 ? 1024 : 512;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(size, size);
    }
    this.shadowsAllowed = level < 2;
    this.sun.castShadow = this.shadowsAllowed && this.sun.intensity > 0.15;
    this.shadowPlane.visible = this.shadowsAllowed;
  }

  onRemove() {
    for (const car of this.cars) TrainModelLoader.dispose(car);
    this.scene?.environment?.dispose();
    this.pmrem?.dispose();
    this.shadowPlane?.geometry.dispose();
    this.shadowPlane?.material.dispose();
    this.sun?.shadow.map?.dispose();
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
    let cx = 0, cy = 0, cz = 0;
    const k = 1 - Math.exp(-dt * 4); // ความนุ่มของการขึ้นลงตามพื้น (กันกระตุกเมื่อข้อมูลความสูงโหลดเพิ่ม)
    placed.forEach((p, i) => {
      const car = this.cars[i];
      const mc = maplibregl.MercatorCoordinate.fromLngLat([p.mid.lng, p.mid.lat], 0);
      const x = (mc.x - origin.x) / s, y = -(mc.y - origin.y) / s;
      // ระดับราง + ความลาด (จากโบกี้หน้า/หลัง) → รถไฟวางบนพื้นจริง ไม่ลอย ไม่จม
      const ez = this.railLevel(p.d);
      if (ez != null) this.elev[i] = this.elev[i] == null ? ez : this.elev[i] + (ez - this.elev[i]) * k;
      const half = (p.bogieSpan / 2) * this.dir;
      const ef = this.railLevel(p.d + half), er = this.railLevel(p.d - half);
      const pitch = ef != null && er != null ? Math.atan2(ef - er, p.bogieSpan) : 0;
      this.pitch[i] = (this.pitch[i] ?? 0) + (Math.max(-0.08, Math.min(0.08, pitch)) - (this.pitch[i] ?? 0)) * k;
      const z = this.elev[i] ?? 0;
      car.position.set(x, y, z);
      car.rotation.z = (-rot[i].heading * Math.PI) / 180;
      car.rotation.y = (rot[i].bank * Math.PI) / 180;
      car.rotation.x = this.pitch[i];
      cx += x; cy += y; cz += z;
    });
    // แสงอาทิตย์และพื้นรับเงาตามกลางขบวน
    cx /= placed.length; cy /= placed.length; cz /= placed.length;
    this.sun.target.position.set(cx, cy, cz);
    this.sun.position.set(cx + this.sunDir.x * 800, cy + this.sunDir.y * 800, cz + this.sunDir.z * 800);
    this.shadowPlane.position.set(cx, cy, cz + 0.3);

    // ใช้วัตถุเดิมซ้ำทุกเฟรม (ลดงานเก็บขยะของเบราว์เซอร์ = ลดอาการกระตุก)
    this._m = this._m || new THREE.Matrix4();
    this._l = this._l || new THREE.Matrix4();
    this._l.makeScale(s, -s, s).setPosition(origin.x, origin.y, origin.z);
    this.camera.projectionMatrix.fromArray(matrix).multiply(this._l);

    this.renderer.resetState();
    // ให้ขนาดพื้นที่วาดตรงกับแผนที่เสมอ (เช่น หลังหมุนจอ)
    this.renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    this.renderer.render(this.scene, this.camera);
    this.measureHorizon(gl);
  }

  // หาขอบบนของพื้นแผนที่บนจอ (แถวแรกจากบนที่ไม่โปร่งใส) — ใช้วางท้องฟ้า/ดวงอาทิตย์ให้ตรงขอบฟ้าที่เห็นจริง
  // อ่านพิกเซลแค่คอลัมน์เดียว ทุก ~1 วินาที
  measureHorizon(gl) {
    const now = performance.now();
    if (now - (this._lastEdge || 0) < 1000) return;
    this._lastEdge = now;
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    if (!this._px || this._px.length !== H * 4) this._px = new Uint8Array(H * 4);
    try {
      gl.readPixels(Math.floor(W / 2), 0, 1, H, gl.RGBA, gl.UNSIGNED_BYTE, this._px);
    } catch { return; }
    let row = H - 1; // แถวบนสุดของภาพ = index H-1 (WebGL นับจากล่าง)
    while (row > 0 && this._px[row * 4 + 3] < 8) row--;
    const cssH = this.map.getContainer().clientHeight;
    this.edgeY = ((H - 1 - row) / H) * cssH;
  }
}
