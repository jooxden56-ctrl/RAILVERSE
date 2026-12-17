// CameraController — โหมดกล้อง 4 แบบ พร้อมการเปลี่ยนมุมแบบนุ่มนวล
//
//   follow    ติดตามจากด้านหลัง  (ลาก 1 นิ้ว = หมุนรอบรถ/ก้มเงย, จีบ 2 นิ้ว = ซูม)
//   cinematic ติดตามแบบภาพยนตร์ กล้องโคจรช้าๆ รอบรถ
//   top       มองจากด้านบน
//   free      ผู้ใช้เลื่อน/หมุน/ซูมแผนที่ได้อิสระ ไม่ติดตามรถ

export const CAMERA_MODES = {
  // pad = ตำแหน่งรถในพื้นที่ที่มองเห็น (0 = ขอบบน, 1 = ขอบบนของการ์ด) — ไม่ให้รถจมใต้การ์ด
  follow: { label: 'ตามหลัง', icon: '🎥', zoom: 16.9, pitch: 68, pad: 0.8 },
  cinematic: { label: 'ภาพยนตร์', icon: '🎬', zoom: 17.2, pitch: 72, pad: 0.7 },
  top: { label: 'บนฟ้า', icon: '🛰', zoom: 14, pitch: 0, pad: 0.5 },
  cab: { label: 'ห้องคนขับ', icon: '🚂', zoom: 18, pitch: 83, pad: 0 },
  free: { label: 'อิสระ', icon: '🗺', zoom: null, pitch: null, pad: 0 },
};
export const CAMERA_ORDER = ['follow', 'cinematic', 'cab', 'top', 'free'];

// มุมมองห้องคนขับ: ความสูงตาเหนือราง (ม.) — โมเดลขยาย 3 เท่า จึงสูงกว่าของจริง
const CAB_EYE = 11;
const offset = (p, bearing, d) => {
  const b = (bearing * Math.PI) / 180;
  return { lng: p.lng + (d * Math.sin(b)) / (111320 * Math.cos((p.lat * Math.PI) / 180)), lat: p.lat + (d * Math.cos(b)) / 111320 };
};

const ZOOM_MIN = 9, ZOOM_MAX = 19.5, PITCH_MAX = 80, CAB_PITCH_MIN = 60, CAB_PITCH_MAX = 85;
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
      const pmax = this.mode === 'cab' ? CAB_PITCH_MAX : PITCH_MAX, pmin = this.mode === 'cab' ? CAB_PITCH_MIN : 0;
      this.target.pitch = Math.max(pmin, Math.min(pmax, this.target.pitch + dy * 0.25));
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
  // head: ตำแหน่งหัวรถ (ใช้กับมุมห้องคนขับ)
  update(focus, trainHeading, dt, head = focus) {
    this.time += dt;
    const smooth = this.mode === 'cinematic' ? 0.7 : this.mode === 'cab' ? 5 : 2;
    this.heading = this.heading == null ? trainHeading : (this.heading + angleDiff(this.heading, trainHeading) * (1 - Math.exp(-dt * smooth)) + 360) % 360;
    if (this.mode === 'free' || this.pinching) return;

    const k = 1 - Math.exp(-dt * 2.5); // ความเร็วในการเปลี่ยนมุมกล้อง
    let yawTarget = this.target.yaw;
    let zoomTarget = this.target.zoom;
    if (this.mode === 'cinematic') {
      // โคจรช้าๆ ไปมา + ซูมเข้าออกเบาๆ
      yawTarget += 35 * Math.sin(this.time * 0.07);
      zoomTarget += 0.25 * Math.sin(this.time * 0.05);
    }
    this.cur.zoom = lerp(this.cur.zoom, zoomTarget, k);
    this.cur.pitch = lerp(this.cur.pitch, this.target.pitch, k);
    this.cur.yaw += angleDiff(this.cur.yaw, yawTarget) * k;
    this.cur.pad = lerp(this.cur.pad, this.target.pad, k);

    const h = this.map.getContainer().clientHeight;
    // พื้นที่ที่มองเห็นจริง = ระหว่างแถบด้านบนกับการ์ดด้านล่าง
    const ins = this.insets(h);
    if (this.mode === 'cab') {
      // วางกล้องที่ระดับสายตาคนขับเหนือหัวรถ: แผนที่วางกล้องไว้หลังจุดกลางจอ
      // ระยะ D = 1.5 × ความสูงจอ (พิกเซล) → เลือกซูมให้กล้องสูง CAB_EYE ม. แล้วเลื่อนจุดกลางไปข้างหน้า
      const pitch = Math.min(CAB_PITCH_MAX, this.cur.pitch), pr = (pitch * Math.PI) / 180;
      const mPerPxAtZ0 = (40075016.7 * Math.cos((head.lat * Math.PI) / 180)) / 512;
      const dist = CAB_EYE / Math.cos(pr); // ระยะกล้อง–จุดกลาง (ม.)
      const zoom = Math.log2((1.5 * h * mPerPxAtZ0) / dist);
      const bearing = this.heading + this.cur.yaw;
      const eye = offset(head, this.heading, 4); // ยื่นหน้าหัวรถเล็กน้อย ไม่ให้เห็นตัวรถบังจอ
      const center = offset(eye, bearing, dist * Math.sin(pr));
      // ดันจุดกลางขึ้นเหนือการ์ด → เส้นขอบฟ้าสูงขึ้น เห็นรางข้างหน้ามากขึ้น ฟ้าน้อยลง
      this.map.jumpTo({ center: [center.lng, center.lat], zoom, pitch, bearing, padding: { top: 0, bottom: Math.min(ins.bottom, h * 0.35), left: 0, right: 0 } });
      return;
    }
    this.map.jumpTo({
      center: [focus.lng, focus.lat],
      zoom: this.cur.zoom,
      pitch: this.cur.pitch,
      bearing: this.heading + this.cur.yaw,
      padding: this.padFor(h, ins, this.cur.pad),
    });
  }

  // ระยะที่ถูกแถบด้านบนและการ์ดด้านล่างบัง (พิกเซล)
  insets(h) {
    const now = performance.now();
    if (this._ins && now - this._insT < 500) return this._ins;
    let top = 0, bottom = 0;
    const bar = document.querySelector('.top');
    const sheet = document.getElementById('hud');
    const r = (el) => el?.getBoundingClientRect?.();
    if (r(bar)) top = Math.max(0, r(bar).bottom);
    if (r(sheet) && !sheet.classList.contains('open')) bottom = Math.max(0, h - r(sheet).top);
    else if (r(sheet)) bottom = h * 0.3; // การ์ดขยายเต็ม ใช้ค่าคงที่ ไม่ให้กล้องกระโดด
    this._ins = { top: Math.min(top, h * 0.25), bottom: Math.min(bottom, h * 0.45) };
    this._insT = now;
    return this._ins;
  }

  // วางรถไว้ที่สัดส่วน f ของพื้นที่ที่มองเห็น
  padFor(h, ins, f) {
    const y = ins.top + (h - ins.top - ins.bottom) * f; // ตำแหน่งรถที่ต้องการ (พิกเซลจากบน)
    // จุดกลางของแผนที่ = (top + h - bottom) / 2
    let top = 2 * y - h, bottom = 0;
    if (top < 0) { bottom = -top; top = 0; }
    return { top, bottom, left: 0, right: 0 };
  }
}
