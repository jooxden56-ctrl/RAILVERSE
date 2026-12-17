// ทะเบียนโมเดลรถไฟ — เพิ่มรุ่นใหม่ได้ที่นี่ (รองรับหลายรุ่นในอนาคต)
//
// type: 'procedural' = โมเดลสำรองที่สร้างด้วยโค้ด (ใช้เมื่อยังไม่มีไฟล์ GLB)
// type: 'gltf'       = โหลดไฟล์ .glb / .gltf
//
// วิธีใส่โมเดลจริง:
//   1) วางไฟล์ไว้ในโฟลเดอร์ models/ เช่น models/srt-loco.glb และ models/srt-coach.glb
//   2) เพิ่มรายการแบบ 'example_glb' ด้านล่าง แล้วเปิดเว็บด้วย ?model=<id>
//      หรือเปลี่ยน DEFAULT_MODEL
//
// ค่าที่ใช้ปรับโมเดล GLB ให้เข้ากับแผนที่:
//   forward: แกนที่หัวรถหันไปในไฟล์โมเดล ('+z' ตามมาตรฐาน glTF, หรือ '-z', '+x', '-x')
//   length:  ความยาวจริงของตู้ (เมตร) — ระบบจะย่อ/ขยายโมเดลให้ยาวเท่านี้อัตโนมัติ
//   Model จะถูกวางให้ล้อแตะพื้น (z = 0) อัตโนมัติ จึงไม่ลอยและไม่จมในแผนที่

export const TRAIN_MODELS = {
  placeholder: {
    name: 'ด่วนพิเศษ CNR',
    short: 'CNR',
    type: 'procedural',
    style: 'cnr',
    loco: { length: 16 },
    coach: { length: 20 },
    coaches: 4,
  },
  classic: {
    name: 'รถเร็ว สีครีม-แดง (รุ่นเก่า)',
    short: 'ครีมแดง',
    type: 'procedural',
    style: 'classic',
    loco: { length: 16 },
    coach: { length: 20 },
    coaches: 4,
  },
  sleeper: {
    name: 'รถนอน สีน้ำเงิน',
    short: 'รถนอน',
    type: 'procedural',
    style: 'sleeper',
    loco: { length: 16 },
    coach: { length: 20 },
    coaches: 4,
  },
  // example_glb: {
  //   name: 'SRT Diesel + Coaches',
  //   type: 'gltf',
  //   loco: { url: 'models/srt-loco.glb', length: 16, forward: '+z' },
  //   coach: { url: 'models/srt-coach.glb', length: 20, forward: '+z' },
  //   coaches: 4,
  // },
};

export const DEFAULT_MODEL = 'placeholder';

// ขยายโมเดลให้ใหญ่กว่าของจริง เพื่อให้มองเห็นชัดบนจอมือถือ
export const MODEL_SCALE = 3;
