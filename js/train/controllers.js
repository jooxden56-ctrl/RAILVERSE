// ตัวควบคุมการวาง หมุน และเคลื่อนไหวของรถไฟ
//
// TrainPositionController  — แปลง "ระยะตามราง" ของแต่ละตู้เป็นพิกัดแผนที่
// TrainRotationController  — หันหัวรถตามแนวราง + เอียงตัว (bank) ตอนเข้าโค้ง
// TrainAnimationController — ทำให้การเคลื่อนที่นุ่มนวล ไม่กระตุกเมื่อค่าเป้าหมายกระโดด (เช่น GPS)

const toRad = (d) => (d * Math.PI) / 180;
const wrap180 = (a) => ((a + 540) % 360) - 180;

export class TrainPositionController {
  constructor(route, layout) {
    this.route = route;
    this.layout = layout; // [{ center, len }] ระยะจากหัวขบวนถึงกึ่งกลางตู้ (เมตร, รวมการขยายแล้ว)
  }

  // คืนค่าตำแหน่งของแต่ละตู้: จุดกึ่งกลาง + จุดโบกี้หน้า/หลัง (ใช้หาทิศของตัวตู้บนโค้ง)
  compute(headDistance, dir) {
    return this.layout.map(({ center, len }) => {
      const d = headDistance - dir * center;
      const half = len * 0.35; // ระยะโบกี้จากกึ่งกลางตู้
      return {
        d,
        mid: this.route.pointAt(d),
        front: this.route.pointAt(d + dir * half),
        rear: this.route.pointAt(d - dir * half),
        bogieSpan: half * 2,
      };
    });
  }
}

export class TrainRotationController {
  constructor({ maxBankDeg = 5 } = {}) {
    this.maxBank = maxBankDeg;
    this.banks = [];
  }

  // heading: องศาตามเข็มนาฬิกาจากทิศเหนือ (คำนวณจากโบกี้หลัง → โบกี้หน้า เพื่อให้ตัวตู้วางบนโค้งพอดี)
  // bank: เอียงเข้าด้านในโค้งตามความเร็ว (เหมือนรางยกระดับ superelevation)
  compute(cars, speed, dt) {
    return cars.map((car, i) => {
      const heading = bearingBetween(car.rear, car.front);
      // ความโค้ง = มุมที่เปลี่ยน / ระยะทาง
      const turn = wrap180(car.front.bearing - car.rear.bearing);
      const curvature = toRad(turn) / Math.max(car.bogieSpan, 1);
      const target = Math.max(-this.maxBank, Math.min(this.maxBank, (speed * speed * curvature * 180) / Math.PI / 9.81 * 0.6));
      const prev = this.banks[i] ?? 0;
      const k = 1 - Math.exp(-dt * 3);
      this.banks[i] = prev + (target - prev) * k;
      return { heading, bank: this.banks[i] };
    });
  }
}

function bearingBetween(a, b) {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return a.bearing;
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// สปริงหน่วงวิกฤต (critically damped) — ตามเป้าหมายได้นุ่มนวล ไม่แกว่งเกิน
export class TrainAnimationController {
  constructor({ stiffness = 2.2 } = {}) {
    this.omega = stiffness;
    this.value = null;
    this.velocity = 0;
    this.paused = false;
  }

  snap(v) {
    this.value = v;
    this.velocity = 0;
  }

  // target: ระยะเป้าหมาย, targetVelocity: ความเร็วของเป้าหมาย (ม./วินาที ตามทิศระยะ)
  update(target, targetVelocity, dt) {
    if (this.value === null || Math.abs(target - this.value) > 5000) {
      this.snap(target);
      return this.value;
    }
    if (this.paused) return this.value;
    const w = this.omega;
    const x = this.value - target;
    const v = this.velocity - targetVelocity;
    const exp = Math.exp(-w * dt);
    const temp = (v + w * x) * dt;
    const nx = (x + temp) * exp;
    const nv = (v - w * temp) * exp;
    this.value = target + nx;
    this.velocity = targetVelocity + nv;
    return this.value;
  }
}
