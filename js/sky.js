// ดวงอาทิตย์และท้องฟ้าตามเวลาจริง
//   sunPosition(): ตำแหน่งดวงอาทิตย์จากวันเวลาและพิกัด (สูตรเดียวกับ SunCalc)
//   skyPalette():  สีท้องฟ้า/แสง/เงา ตามมุมสูงของดวงอาทิตย์ (กลางวัน → เย็น → ค่ำ → กลางคืน)

const rad = Math.PI / 180;
const dayMs = 86400000, J1970 = 2440588, J2000 = 2451545;
const e = rad * 23.4397; // ความเอียงของแกนโลก

const toDays = (date) => date.valueOf() / dayMs - 0.5 + J1970 - J2000;
const rightAscension = (l, b) => Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
const solarMeanAnomaly = (d) => rad * (357.5291 + 0.98560028 * d);
function eclipticLongitude(M) {
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  return M + C + rad * 102.9372 + Math.PI;
}

// คืนค่า { bearing: องศาตามเข็มนาฬิกาจากทิศเหนือ, altitude: องศาเหนือขอบฟ้า }
export function sunPosition(date, lat, lng) {
  const lw = rad * -lng, phi = rad * lat, d = toDays(date);
  const M = solarMeanAnomaly(d), L = eclipticLongitude(M);
  const dec = declination(L, 0), ra = rightAscension(L, 0);
  const H = rad * (280.16 + 360.9856235 * d) - lw - ra;
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  return { bearing: (az / rad + 180 + 360) % 360, altitude: alt / rad };
}

// ---------- จานสี ----------
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
const lerp = (a, b, t) => a + (b - a) * t;

// จุดอ้างอิงตามมุมสูงของดวงอาทิตย์ (องศา)
const KEYS = [
  { alt: -12, sky: '#0b1430', horizon: '#1d2a4a', sun: '#000000', sunI: 0, amb: '#3b4a78', ambI: 0.55, night: 1 },
  { alt: -4, sky: '#1f2d5c', horizon: '#c26a4a', sun: '#ff7a3c', sunI: 0.2, amb: '#6a6a96', ambI: 0.75, night: 0.75 },
  { alt: 2, sky: '#4a6fb0', horizon: '#ffb070', sun: '#ff9a50', sunI: 1.4, amb: '#b09aa0', ambI: 1.0, night: 0.25 },
  { alt: 10, sky: '#5d9ee8', horizon: '#ffe0b8', sun: '#ffd2a0', sunI: 2.4, amb: '#c8d4e8', ambI: 1.25, night: 0 },
  { alt: 30, sky: '#3f8fe8', horizon: '#d8ecff', sun: '#fff4e2', sunI: 3.0, amb: '#d8e4f4', ambI: 1.4, night: 0 },
];

export function skyPalette(altitude) {
  let i = 0;
  while (i < KEYS.length - 2 && altitude > KEYS[i + 1].alt) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (altitude - a.alt) / (b.alt - a.alt)));
  return {
    sky: mix(a.sky, b.sky, t),
    horizon: mix(a.horizon, b.horizon, t),
    sunColor: mix(a.sun, b.sun, t),
    sunIntensity: lerp(a.sunI, b.sunI, t),
    ambient: mix(a.amb, b.amb, t),
    ambientIntensity: lerp(a.ambI, b.ambI, t),
    night: lerp(a.night, b.night, t),
  };
}

// เวลาที่ใช้: ?time=17:45 (ทดสอบแสงเย็น) หรือเวลาจริงของเครื่อง
export function makeClock(param) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(param || '');
  if (!m) return () => new Date();
  const offset = (() => {
    const t = new Date();
    t.setHours(+m[1], +m[2], 0, 0);
    return t - Date.now();
  })();
  return () => new Date(Date.now() + offset);
}
