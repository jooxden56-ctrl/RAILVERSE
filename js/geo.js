// เครื่องมือคำนวณทางภูมิศาสตร์: ระยะทาง, ทิศ, หาจุดบนเส้นทาง, จับตำแหน่ง GPS ให้แนบราง
//
// Route รองรับข้อมูล 2 แบบ:
//   - def.track (แนวรางจริงจาก OpenStreetMap, เข้ารหัสเป็น polyline) → kind = 'osm'
//   - ไม่มี def.track → ใช้จุดใน def.points ลากเส้นแล้วทำโค้งมน → kind = 'demo' (เส้นทางจำลอง)
// แต่ละช่วงระหว่างสถานีมีป้าย src: 'osm' | 'estimated' | 'demo' เพื่อแยกรางจริงกับเส้นประมาณ

import { decodePolyline } from './polyline.js?v=0.13.0';

const R = 6371008.8; // รัศมีโลก (เมตร)
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

export function haversine(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function bearing(a, b) {
  const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
  const x =
    Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) -
    Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// ทำให้มุมหักของเส้นโค้งมนขึ้น (Chaikin) เพื่อให้รถไฟเลี้ยวนุ่มนวล
function chaikin(coords, iterations = 5) {
  let pts = coords;
  for (let k = 0; k < iterations; k++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]]);
      out.push([0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

// เติมจุดให้ถี่ขึ้น (ทุก ~stepM เมตร) เพื่อให้การคำนวณทิศและการแนบรางแม่นขึ้น
function densify(coords, stepM = 250) {
  const out = [coords[0]];
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i], b = coords[i + 1];
    const n = Math.max(1, Math.ceil(haversine(a, b) / stepM));
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export class Route {
  constructor(def) {
    this.def = def;
    const stationDefs = def.points.filter((p) => p.th);
    if (def.track) {
      this.kind = 'osm';
      this.coords = decodePolyline(def.track.line);
      stationDefs.forEach((s, i) => { if (def.track.stations[i]) s = Object.assign(s, { c: def.track.stations[i] }); });
    } else {
      this.kind = 'demo';
      this.coords = densify(chaikin(def.points.map((p) => p.c)));
    }
    // ตัดจุดซ้ำ/ชิดกันเกินไป (ทำให้ทิศคำนวณผิด)
    this.coords = this.coords.filter((c, i, arr) => i === 0 || haversine(arr[i - 1], c) > 0.5);
    this.cum = [0];
    for (let i = 1; i < this.coords.length; i++) {
      this.cum.push(this.cum[i - 1] + haversine(this.coords[i - 1], this.coords[i]));
    }
    this.length = this.cum[this.cum.length - 1];
    // ตำแหน่งสถานีบนเส้นทาง (หาจุดที่ใกล้ที่สุดบนเส้นที่ทำให้โค้งแล้ว)
    this.stations = stationDefs.map((p) => ({ th: p.th, en: p.en, c: p.c, d: this.project(p.c).d }));
    this.stations[0].d = 0;
    this.stations[this.stations.length - 1].d = this.length;
    // ป้ายแหล่งข้อมูลของแต่ละช่วงระหว่างสถานี
    this.segments = this.stations.slice(0, -1).map((s, i) => ({
      from: s,
      to: this.stations[i + 1],
      src: this.kind === 'osm' ? def.track.segments?.[i] || 'osm' : 'demo',
    }));
  }

  // ป้ายแหล่งข้อมูลของรางที่ระยะ d
  sourceAt(d) {
    const seg = this.segments.find((g) => d <= g.to.d) || this.segments[this.segments.length - 1];
    return seg.src;
  }

  // ดัชนีจุดที่ระยะ d (ค้นหาแบบ binary search)
  indexAt(d) {
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid; else hi = mid;
    }
    return lo;
  }

  // พิกัดของรางระหว่างระยะ d0 ถึง d1
  coordsBetween(d0, d1) {
    const a = this.pointAt(d0), b = this.pointAt(d1);
    const out = [[a.lng, a.lat]];
    for (let i = this.indexAt(d0) + 1; i < this.cum.length && this.cum[i] < d1; i++) out.push(this.coords[i]);
    out.push([b.lng, b.lat]);
    return out;
  }

  // หาจุด + ทิศ ที่ระยะ d (เมตร) จากต้นทาง
  pointAt(d) {
    d = Math.max(0, Math.min(this.length, d));
    let lo = this.indexAt(d), hi = Math.min(lo + 1, this.cum.length - 1);
    if (hi === lo) lo = Math.max(0, hi - 1);
    const a = this.coords[lo], b = this.coords[hi];
    const seg = this.cum[hi] - this.cum[lo] || 1;
    const t = (d - this.cum[lo]) / seg;
    return {
      lng: a[0] + (b[0] - a[0]) * t,
      lat: a[1] + (b[1] - a[1]) * t,
      bearing: bearing(a, b),
    };
  }

  // จับพิกัดใด ๆ ให้แนบกับเส้นทาง: คืนค่าระยะตามเส้นทาง (d) และระยะห่างจากราง (off)
  // near = { d, window } → ค้นหาเฉพาะช่วงรอบตำแหน่งเดิม (ป้องกันการกระโดดไปรางคู่ขนาน/ส่วนอื่นของเส้นทาง)
  project(c, near = null) {
    const cosLat = Math.cos(toRad(c[1]));
    const mPerDeg = (Math.PI / 180) * R;
    let best = { d: 0, off: Infinity };
    let i0 = 0, i1 = this.coords.length - 1;
    if (near) {
      i0 = Math.max(0, this.indexAt(near.d - near.window));
      i1 = Math.min(this.coords.length - 1, this.indexAt(near.d + near.window) + 1);
    }
    for (let i = i0; i < i1; i++) {
      const a = this.coords[i], b = this.coords[i + 1];
      const ax = (a[0] - c[0]) * cosLat * mPerDeg, ay = (a[1] - c[1]) * mPerDeg;
      const bx = (b[0] - c[0]) * cosLat * mPerDeg, by = (b[1] - c[1]) * mPerDeg;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const px = ax + dx * t, py = ay + dy * t;
      const off = Math.hypot(px, py);
      if (off < best.off) best = { d: this.cum[i] + (this.cum[i + 1] - this.cum[i]) * t, off };
    }
    return best;
  }

  // สถานีถัดไปตามทิศการเดินทาง (dir = +1 ไปปลายทาง, -1 กลับต้นทาง)
  nextStation(d, dir, margin = 30) {
    if (dir > 0) return this.stations.find((s) => s.d > d + margin) || this.stations[this.stations.length - 1];
    for (let i = this.stations.length - 1; i >= 0; i--) if (this.stations[i].d < d - margin) return this.stations[i];
    return this.stations[0];
  }

  toGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: this.segments.map((g) => ({
        type: 'Feature',
        properties: { src: g.src },
        geometry: { type: 'LineString', coordinates: this.coordsBetween(g.from.d, g.to.d) },
      })),
    };
  }

  stationsGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: this.stations.map((s) => {
        const p = this.pointAt(s.d);
        return {
          type: 'Feature',
          properties: { th: s.th, en: s.en },
          geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        };
      }),
    };
  }
}
