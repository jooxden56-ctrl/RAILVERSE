// Google Encoded Polyline (ความละเอียด 1e-5 องศา ≈ 1 เมตร) ใช้เก็บแนวรางให้ไฟล์เล็ก
// พิกัดเป็น [lng, lat]

export function encodePolyline(coords, precision = 5) {
  const f = 10 ** precision;
  let out = '', pLat = 0, pLng = 0;
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const la = Math.round(lat * f), ln = Math.round(lng * f);
    out += enc(la - pLat) + enc(ln - pLng);
    pLat = la; pLng = ln;
  }
  return out;
}

export function decodePolyline(str, precision = 5) {
  const f = 10 ** precision;
  const coords = [];
  let i = 0, lat = 0, lng = 0;
  const dec = () => {
    let r = 0, s = 0, b;
    do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < str.length) {
    lat += dec();
    lng += dec();
    coords.push([lng / f, lat / f]);
  }
  return coords;
}
