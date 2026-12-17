// CameraController — โหมดกล้อง 4 แบบ พร้อมการเปลี่ยนมุมแบบนุ่มนวล
//
//   follow    ติดตามจากด้านหลัง  (ลาก 1 นิ้ว = หมุนรอบรถ/ก้มเงย, จีบ 2 นิ้ว = ซูม)
//   cinematic ติดตามแบบภาพยนตร์ กล้องโคจรช้าๆ รอบรถ
//   top       มองจากด้านบน
//   free      ผู้ใช้เลื่อน/หมุน/ซูมแผนที่ได้อิสระ ไม่ติดตามรถ

export const CAMERA_MODES = {
  follow: { label: 'ตามหลัง', icon: '🎥', zoom: 16.9, pitch: 68, pad: 0.32 },
  cinematic: { label: 'ภาพยนตร์', icon: '🎬', zoom: 17.4, pitch: 74, pad: 0.22 },
  top: { label: 'บนฟ้า', icon: '🛰', zoom: 14, pitch: 0, pad: 0 },
  free: { label: 'อิสระ', icon: '🗺', zoom: null, pitch: null, pad: 0 },
};
export const CAMERA_ORDER = ['follow', 'cinematic', 'top', 'free'];

const ZOOM_MIN = 9, ZOOM_MAX = 19.5, PITCH_MAX = 80;
const HANDLERS = ['dragPan', 'dragRotate', 'scrollZoom', 'doubleClickZoom'];

const lerp = (a, b, k) => a + (b - a) * k;
const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;

export class CameraController {
  constructor(map, mode = 'follow') {
    this.map = map;
    this.mode = CAMERA_MODES[mode] ? mode : 'follow';
    this.heading = null; // ทิศรถไฟที่ทำให้นุ่มแล้ว
    this.time = 0;
    this.pointers = new Map();
    this.pinching = false;
    // ค่าที่ผู้ใช้ปรับเอง (target) และค่าที่แสดงอยู่ (cur) — cur ค่อยๆ ไล่ตาม target
    const m = CAMERA_MODES[this.mode];
    this.target = { zoom: m.zoom ?? 15, pitch: m.pitch ?? 60, yaw: 0, pad: m.pad };
    this.cur = { ...this.target };
    this.bindGestures();
    this.applyHandlers();
  }

  setMode(mode) {
    if (!CAMERA_MODES[mode] || mode === this.mode) return;
    const wasFree = this.mode === 'free';
    this.mode = mode;
    this.applyHandlers();
    if (wasFree) this.syncFromMap(true); // เริ่มเปลี่ยนมุมจากตำแหน่งที่ผู้ใช้เลื่อนไว้
    const m = CAMERA_MODES[mode];
    if (mode !== 'free') this.target = { zoom: m.zoom, pitch: m.pitch, yaw: 0, pad: m.pad };
  }

  next() {
    this.setMode(CAMERA_ORDER[(CAMERA_ORDER.indexOf(this.mode) + 1) % CAMERA_ORDER.length]);
    return this.mode;
  }

  applyHandlers() {
    const free = this.mode === 'free';
    for (const h of HANDLERS) free ? this.map[h].enable() : this.map[h].disable();
  }

  // อ่านค่าจากแผนที่ (หลังผู้ใช้จีบนิ้ว หรือออกจากโหมดอิสระ)
  syncFromMap(alsoCur = false) {
    const z = this.map.getZoom(), p = this.map.getPitch();
    const yaw = angleDiff(this.heading ?? this.map.getBearing(), this.map.getBearing());
    Object.assign(this.target, { zoom: z, pitch: p, yaw });
    if (alsoCur) Object.assign(this.cur, { zoom: z, pitch: p, yaw, pad: 0 });
  }

  bindGestures() {
    const el = this.map.getCanvasContainer();
    el.addEventListener('pointerdown', (e) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size >= 2) this.pinching = true;
    });
    el.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.mode === 'free' || this.pinching || this.pointers.size !== 1) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      this.target.yaw -= dx * 0.3;
      this.target.pitch = Math.max(0, Math.min(PITCH_MAX, this.target.pitch + dy * 0.25));
      // ลากนิ้วแล้วให้กล้องตอบสนองทันที
      this.cur.yaw = this.target.yaw;
      this.cur.pitch = this.target.pitch;
    });
    const end = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pinching && this.pointers.size === 0) {
        setTimeout(() => {
          if (this.pointers.size === 0 && this.pinching) {
            this.syncFromMap(true);
            this.cur.pad = this.target.pad;
            this.pinching = false;
          }
        }, 250);
      }
    };
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, end);
    el.addEventListener(
      'wheel',
      (e) => {
        if (this.mode === 'free') return;
        e.preventDefault();
        this.target.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.target.zoom - e.deltaY * 0.003));
      },
      { passive: false },
    );
  }

  // focus: จุดที่กล้องมอง (กลางขบวน), trainHeading: ทิศรถไฟ (องศา)
  update(focus, trainHeading, dt) {
    this.time += dt;
    const smooth = this.mode === 'cinematic' ? 0.7 : 2;
    this.heading = this.heading == null ? trainHeading : (this.heading + angleDiff(this.heading, trainHeading) * (1 - Math.exp(-dt * smooth)) + 360) % 360;
    if (this.mode === 'free' || this.pinching) return;

    const k = 1 - Math.exp(-dt * 2.5); // ความเร็วในการเปลี่ยนมุมกล้อง
    let yawTarget = this.target.yaw;
    let zoomTarget = this.target.zoom;
    if (this.mode === 'cinematic') {
      // โคจรช้าๆ ไปมา + ซูมเข้าออกเบาๆ
      yawTarget += 40 * Math.sin(this.time * 0.07);
      zoomTarget += 0.35 * Math.sin(this.time * 0.05);
    }
    this.cur.zoom = lerp(this.cur.zoom, zoomTarget, k);
    this.cur.pitch = lerp(this.cur.pitch, this.target.pitch, k);
    this.cur.yaw += angleDiff(this.cur.yaw, yawTarget) * k;
    this.cur.pad = lerp(this.cur.pad, this.target.pad, k);

    const h = this.map.getContainer().clientHeight;
    this.map.jumpTo({
      center: [focus.lng, focus.lat],
      zoom: this.cur.zoom,
      pitch: this.cur.pitch,
      bearing: this.heading + this.cur.yaw,
      padding: { top: h * this.cur.pad, bottom: 0, left: 0, right: 0 },
    });
  }
}
