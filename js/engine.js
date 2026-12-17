// ระบบเคลื่อนที่ของรถไฟ
//   SimulationEngine — จำลองการวิ่ง: เร่ง, วิ่งคงที่, เบรกเข้าจอดทุกสถานี, หยุด/เล่นต่อ, เร่งเวลา
//   GpsTracker       — อ่าน GPS, กรองค่าผิดปกติ, จับคู่กับแนวราง (map matching), ตรวจจับสัญญาณหาย

const ACCEL = 0.45; // ความเร่ง/หน่วง (ม./วินาที²)
const DWELL_S = 40; // เวลาจอดที่สถานี (วินาที เวลาจำลอง)

export class SimulationEngine {
  constructor(route, { distance = 0, dir = 1 } = {}) {
    this.route = route;
    this.distance = distance;
    this.dir = dir;
    this.speed = 0; // ม./วินาที
    this.dwell = 0;
    this.atStation = null;
    this.paused = false;
    this.multiplier = 10;
  }

  reverse() {
    this.dir *= -1;
    this.dwell = 0;
    this.atStation = null;
    this.speed = 0;
  }

  // ย้ายรถไปที่ตำแหน่งใดๆ (เช่น ต่อจากตำแหน่ง GPS ล่าสุด)
  placeAt(distance, dir) {
    this.distance = Math.max(0, Math.min(this.route.length, distance));
    if (dir) this.dir = dir;
    this.speed = 0;
    this.dwell = 0;
    this.atStation = null;
  }

  update(realDt) {
    if (this.paused) return;
    let simDt = realDt * this.multiplier;
    while (simDt > 0) {
      const step = Math.min(simDt, 0.5); // แบ่งเป็นช่วงย่อยเพื่อให้เบรกเข้าสถานีแม่นยำ
      this.step(step);
      simDt -= step;
    }
  }

  step(dt) {
    if (this.dwell > 0) {
      this.dwell -= dt;
      this.speed = 0;
      if (this.dwell <= 0) this.atStation = null;
      return;
    }
    const r = this.route;
    const next = r.nextStation(this.distance, this.dir, 0.5);
    const toStop = Math.abs(next.d - this.distance);
    const cruise = r.def.cruiseKmh / 3.6;
    const brakeLimit = Math.sqrt(2 * ACCEL * Math.max(0, toStop - 2));
    const target = Math.min(cruise, brakeLimit);
    if (this.speed < target) this.speed = Math.min(target, this.speed + ACCEL * dt);
    else this.speed = Math.max(target, this.speed - ACCEL * 2 * dt);

    const move = Math.min(this.speed * dt, toStop);
    this.distance += this.dir * move;

    if (toStop - move < 3 && this.speed < 1.5) {
      this.distance = next.d;
      this.speed = 0;
      this.atStation = next;
      if (next.d <= 0 || next.d >= r.length) this.dir *= -1; // ถึงปลายทาง → กลับรถ
      this.dwell = DWELL_S;
    }
  }
}

// ---------- GPS ----------
export const GPS = { OFF: 'off', SEARCHING: 'searching', CONNECTED: 'connected', LOST: 'lost' };
export const MATCH = { NONE: 'none', MATCHED: 'matched', UNMATCHED: 'unmatched' };

const MAX_ACCURACY_M = 150; // ค่าที่คลาดเคลื่อนเกินนี้ ไม่ใช้จับคู่กับราง
const MATCH_BASE_M = 80; // ห่างรางได้ไม่เกิน (80 ม. + ค่าความคลาดเคลื่อน)
const MAX_TRAIN_SPEED = 70; // ม./วินาที (~250 กม./ชม.) เร็วกว่านี้ถือว่าเป็นค่าผิดปกติ
const LOST_AFTER_S = 12; // ไม่มีค่าใหม่เกินนี้ = สัญญาณหาย
const PREDICT_MAX_S = 30; // คาดการณ์ตำแหน่งต่อได้นานสุดเท่านี้หลังสัญญาณหาย

export class GpsTracker {
  constructor(route, { onChange } = {}) {
    this.route = route;
    this.onChange = onChange || (() => {});
    this.status = GPS.OFF;
    this.match = MATCH.NONE;
    this.watchId = null;
    this.last = null; // ค่าล่าสุดที่จับคู่สำเร็จ { d, t, speed }
    this.dir = 1;
    this.lastFixAt = 0;
    this.accuracy = null;
    this.offTrack = null; // ระยะห่างจากราง (ม.) ของค่าล่าสุด
    this.pending = null; // ค่าจับคู่ใหม่ที่รอยืนยัน (หลังกระโดดไกล)
    this.message = '';
  }

  get active() {
    return this.status !== GPS.OFF;
  }

  start() {
    if (!('geolocation' in navigator)) return this.fail('อุปกรณ์นี้ไม่รองรับ GPS');
    if (!window.isSecureContext) return this.fail('GPS ใช้ได้เฉพาะเว็บที่เปิดผ่าน https:// เท่านั้น');
    this.status = GPS.SEARCHING;
    this.match = MATCH.NONE;
    this.last = null;
    this.pending = null;
    this.lastFixAt = Date.now();
    this.message = 'กำลังค้นหาสัญญาณ GPS…';
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.onFix(p),
      (e) => this.onError(e),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    this.onChange();
  }

  stop() {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.status = GPS.OFF;
    this.match = MATCH.NONE;
    this.message = '';
    this.onChange();
  }

  fail(msg) {
    this.message = msg;
    this.onChange();
  }

  onError(err) {
    if (err.code === 1) {
      this.stop();
      this.fail('ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง — เปิดสิทธิ์ตำแหน่งให้เว็บนี้ในการตั้งค่าเบราว์เซอร์');
      return;
    }
    // code 2/3: หาตำแหน่งไม่ได้ชั่วคราว (อุโมงค์/สัญญาณอ่อน) — เบราว์เซอร์จะลองต่อเอง
    this.message = 'หาตำแหน่งไม่ได้ชั่วคราว กำลังลองต่อ…';
    this.onChange();
  }

  onFix(pos) {
    const { longitude, latitude, accuracy, speed } = pos.coords;
    const t = pos.timestamp || Date.now();
    this.lastFixAt = Date.now();
    this.accuracy = accuracy;
    this.lastCoord = [longitude, latitude]; // ใช้ตรวจว่าอยู่บนเส้นทางอื่นหรือไม่
    this.status = GPS.CONNECTED;

    if (accuracy > MAX_ACCURACY_M) {
      this.message = `สัญญาณ GPS อ่อน (คลาดเคลื่อน ~${Math.round(accuracy)} ม.) — ยังไม่ใช้ค่านี้`;
      this.onChange();
      return;
    }

    const c = [longitude, latitude];
    const limit = matchLimit(accuracy);
    let p = null;
    if (this.last) {
      // ค้นหาใกล้ตำแหน่งเดิมก่อน (กันกระโดดไปรางคู่ขนานหรือช่วงอื่นของเส้นทาง)
      const elapsed = Math.max(1, (t - this.last.t) / 1000);
      const window = Math.min(50000, MAX_TRAIN_SPEED * elapsed + 1000);
      const near = this.route.project(c, { d: this.last.d, window });
      if (near.off <= limit) p = near;
    }
    const global = p || this.route.project(c);
    this.offTrack = global.off;

    if (global.off > limit) {
      this.match = MATCH.UNMATCHED;
      this.message = `ตำแหน่งห่างจากราง ${fmtDist(global.off)} — ยังไม่ขยับรถไฟ (ROUTE UNMATCHED)`;
      this.onChange();
      return;
    }

    if (!p && this.last) {
      // ตำแหน่งใหม่อยู่ไกลจากเดิม: ต้องได้ 2 ค่าติดกันที่สอดคล้องกันก่อนจึงยอมย้าย (กรองค่ากระโดด)
      const dtS = Math.max(1, (t - this.last.t) / 1000);
      const implied = Math.abs(global.d - this.last.d) / dtS;
      if (implied > MAX_TRAIN_SPEED) {
        const ok = this.pending && Math.abs(global.d - this.pending.d) < 2000;
        this.pending = { d: global.d, t };
        if (!ok) {
          this.message = 'พบตำแหน่งกระโดดผิดปกติ กำลังตรวจสอบ…';
          this.onChange();
          return;
        }
      }
    }
    this.pending = null;
    p = global;

    // ความเร็วและทิศทาง
    let v = Number.isFinite(speed) && speed !== null && speed >= 0 ? speed : null;
    if (this.last) {
      const dd = p.d - this.last.d;
      const dtS = (t - this.last.t) / 1000;
      if (dtS > 0) {
        if (v === null) v = Math.min(MAX_TRAIN_SPEED, Math.abs(dd) / dtS);
        if (Math.abs(dd) > Math.max(15, accuracy)) this.dir = Math.sign(dd);
      }
    }
    if (v !== null && v < 0.8) v = 0; // ยืนนิ่ง — กัน GPS แกว่ง
    this.last = { d: p.d, t, speed: v ?? 0 };
    this.match = MATCH.MATCHED;
    this.message = '';
    this.onChange();
  }

  // ตรวจสถานะทุกเฟรม: สัญญาณหาย?
  tick() {
    if (this.status === GPS.OFF) return;
    const gap = (Date.now() - this.lastFixAt) / 1000;
    if (gap > LOST_AFTER_S && this.status !== GPS.LOST) {
      this.status = this.last ? GPS.LOST : GPS.SEARCHING;
      this.message = this.last ? 'สัญญาณ GPS หาย — คาดการณ์ตำแหน่งจากความเร็วล่าสุด' : 'กำลังค้นหาสัญญาณ GPS…';
      this.onChange();
    }
  }

  // ตำแหน่งที่คาดการณ์ ณ ตอนนี้ (สำหรับให้รถวิ่งลื่นระหว่างรอค่าใหม่) และความเร็วที่ใช้
  estimate() {
    if (!this.last || this.match !== MATCH.MATCHED) return null;
    const since = (Date.now() - this.last.t) / 1000;
    // หลังสัญญาณหายนาน ค่อยๆ ลดความเร็วคาดการณ์ลง (ไม่ให้รถวิ่งไปไกลเกินจริง)
    const span = PREDICT_MAX_S - LOST_AFTER_S;
    const fade = since <= LOST_AFTER_S ? 1 : Math.max(0, 1 - (since - LOST_AFTER_S) / span);
    // เวลาที่ใช้คาดการณ์ = เต็มที่ช่วงแรก + ช่วงที่ความเร็วค่อยๆ ลดลงเป็นเส้นตรง (อินทิกรัล) → ไม่ถอยหลัง
    const x = Math.max(0, Math.min(since, PREDICT_MAX_S) - LOST_AFTER_S);
    const t = Math.min(since, LOST_AFTER_S) + x - (x * x) / (2 * span);
    const d = this.last.d + this.dir * this.last.speed * t;
    return {
      d: Math.max(0, Math.min(this.route.length, d)),
      speed: this.last.speed * fade,
    };
  }
}

export const matchLimit = (accuracy) => MATCH_BASE_M + accuracy;

function fmtDist(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} กม.` : `${Math.round(m)} ม.`;
}
