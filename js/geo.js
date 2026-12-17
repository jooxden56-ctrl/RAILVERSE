// เครื่องมือคำนวณทางภูมิศาสตร์: ระยะทาง, ทิศ, หาจุดบนเส้นทาง, จับตำแหน่ง GPS ให้แนบราง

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
function chaikin(coords, iterations = 3) {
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
    const raw = def.points.map((p) => p.c);
    this.coords = densify(chaikin(raw));
    this.cum = [0];
    for (let i = 1; i < this.coords.length; i++) {
      this.cum.push(this.cum[i - 1] + haversine(this.coords[i - 1], this.coords[i]));
    }
    this.length = this.cum[this.cum.length - 1];
    // ตำแหน่งสถานีบนเส้นทาง (หาจุดที่ใกล้ที่สุดบนเส้นที่ทำให้โค้งแล้ว)
    this.stations = def.points
      .filter((p) => p.th)
      .map((p) => ({ th: p.th, en: p.en, c: p.c, d: this.project(p.c).d }));
    this.stations[0].d = 0;
    this.stations[this.stations.length - 1].d = this.length;
  }

  // หาจุด + ทิศ ที่ระยะ d (เมตร) จากต้นทาง
  pointAt(d) {
    d = Math.max(0, Math.min(this.length, d));
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid; else hi = mid;
    }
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
  project(c) {
    const cosLat = Math.cos(toRad(c[1]));
    const mPerDeg = (Math.PI / 180) * R;
    let best = { d: 0, off: Infinity };
    for (let i = 0; i < this.coords.length - 1; i++) {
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
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.coords } };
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
