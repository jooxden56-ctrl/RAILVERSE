// ฟีเจอร์ระหว่างเดินทาง:
//   DestinationAlert   เตือนก่อนถึงสถานีที่จะลง (เสียง สั่น พูด แจ้งเตือน)
//   Timetable          ตารางเดินรถจริง → ช้า/เร็วกว่าตารางกี่นาที และเวลาคาดว่าจะถึง
//   PoiGuide           ป้ายจุดน่าสนใจข้างทาง
//   ElevationProfile   กราฟความสูงของเส้นทาง (จากข้อมูลความสูง AWS Terrain Tiles)
//   TripLog            บันทึกทริป + ทำรูปสรุปไว้แชร์
//   OfflinePack        ดาวน์โหลดภาพดาวเทียมทั้งสายไว้ใช้ตอนไม่มีสัญญาณ

import { TIMETABLES } from './data/timetables.js?v=0.14.2';
import { POIS } from './data/pois.js?v=0.14.2';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* เต็ม/โหมดส่วนตัว */ } },
};
const pad2 = (n) => String(n).padStart(2, '0');
export const hhmm = (min) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`; };
export const fmtKm = (m) => (m >= 10000 ? `${Math.round(m / 1000)} กม.` : m >= 1000 ? `${(m / 1000).toFixed(1)} กม.` : `${Math.round(m)} ม.`);
export const fmtDur = (sec) => {
  if (!Number.isFinite(sec)) return '—';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h} ชม. ${m} นาที` : `${Math.max(m, 0)} นาที`;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- ป้ายแจ้ง (toast) ----------
let toastTimer = 0;
export function toast(html, ms = 7000) {
  const el = $('toast');
  if (!el) return;
  el.innerHTML = html;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------- เสียง ----------
let audioCtx = null;
export function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* ไม่มีเสียง */ }
}
function chime() {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  [[880, 0], [1175, 0.18], [1568, 0.36]].forEach(([f, dt]) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t0 + dt);
    g.gain.linearRampToValueAtTime(0.35, t0 + dt + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dt + 0.9);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + dt); o.stop(t0 + dt + 1);
  });
}
function speak(text) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'th-TH'; u.rate = 0.95;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch { /* ไม่มีเสียงพูด */ }
}
async function notify(title, body) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'railverse-dest', renotify: true, vibrate: [300, 150, 300] });
    else new Notification(title, { body, icon: 'icons/icon-192.png' });
  } catch { /* ไม่รองรับ */ }
}

// ---------- เตือนก่อนถึงสถานี ----------
export class DestinationAlert {
  constructor(route) {
    this.route = route;
    this.key = `railverse.dest.${route.def.id}`;
    this.dest = route.stations.find((s) => s.en === store.get(this.key)) || null;
    this.warned = false;
    this.arrived = false;
    this.leadSec = 300; // เตือนล่วงหน้า 5 นาที
  }

  toggle(en) {
    const s = this.route.stations.find((x) => x.en === en);
    this.dest = !s || s === this.dest ? null : s;
    this.warned = this.arrived = false;
    store.set(this.key, this.dest?.en ?? null);
    unlockAudio(); // ต้องปลดล็อกเสียงจากการแตะของผู้ใช้
    if (this.dest && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    if (this.dest) toast(`🔔 จะเตือนก่อนถึง <b>${esc(this.dest.th)}</b> ประมาณ 5 นาที`, 4000);
    else toast('ยกเลิกการเตือนแล้ว', 2500);
  }

  // rate = ความเร็วจริงตามเวลาจริง (ม./วินาที) — โหมดจำลองคูณความเร่งเวลาแล้ว
  update(d, dir, rate) {
    if (!this.dest) return null;
    const ahead = (this.dest.d - d) * dir;
    const eta = rate > 1 ? ahead / rate : Infinity;
    // อยู่ไกลออกไปมากแล้ว (กลับทิศ/ย้อนกลับมา) → เตือนใหม่ได้
    if (ahead > Math.max(12000, rate * this.leadSec * 1.5)) this.warned = this.arrived = false;
    if (!this.warned && ahead > 150 && (eta <= this.leadSec || ahead <= 2500)) {
      this.warned = true;
      const mins = Number.isFinite(eta) ? Math.max(1, Math.round(eta / 60)) : null;
      this.fire(`ใกล้ถึงสถานี${this.dest.th}แล้ว${mins ? ` อีกประมาณ ${mins} นาที` : ''} เตรียมตัวลงได้เลย`, `ใกล้ถึง ${this.dest.th}`);
    }
    if (!this.arrived && ahead <= 150 && ahead > -300) {
      this.arrived = this.warned = true;
      this.fire(`ถึงสถานี${this.dest.th}แล้ว`, `ถึง ${this.dest.th} แล้ว`);
    }
    return { station: this.dest, ahead, eta };
  }

  fire(text, title) {
    toast(`🔔 <b>${esc(title)}</b><br>${esc(text)}`, 12000);
    chime();
    setTimeout(() => speak(text), 900);
    try { navigator.vibrate?.([400, 200, 400, 200, 400]); } catch { /* iPhone ไม่รองรับการสั่นจากเว็บ */ }
    notify(title, text);
  }
}

// ---------- ตารางเดินรถ ----------
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

export class Timetable {
  constructor(route) {
    this.route = route;
    this.trains = TIMETABLES.filter((t) => t.route === route.def.id);
    this.key = `railverse.train.${route.def.id}`;
    this.select(store.get(this.key));
  }

  select(id) {
    this.train = this.trains.find((t) => t.id === id) || null;
    store.set(this.key, this.train?.id ?? null);
    this.points = [];
    if (!this.train) return;
    // จุด (ระยะทาง, นาทีนับจากเที่ยงคืนวันออก) เรียงตามทิศรถ — ข้ามเที่ยงคืนบวก 24 ชม.
    const list = this.route.stations.filter((s) => this.train.times[s.en]);
    if (this.train.dir < 0) list.reverse();
    let prev = -Infinity, add = 0;
    for (const s of list) {
      let m = toMin(this.train.times[s.en]) + add;
      if (m < prev) { add += 1440; m += 1440; }
      prev = m;
      this.points.push({ d: s.d, m });
    }
  }

  // เวลาตามตาราง (นาทีนับจากเที่ยงคืนวันออก) ที่ระยะ d
  scheduledAt(d) {
    const P = this.points;
    if (P.length < 2) return null;
    const sgn = Math.sign(P[P.length - 1].d - P[0].d) || 1;
    const x = d * sgn;
    if (x <= P[0].d * sgn) return P[0].m;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i];
      if (x <= b.d * sgn) return a.m + ((x - a.d * sgn) / ((b.d - a.d) * sgn || 1)) * (b.m - a.m);
    }
    return P[P.length - 1].m;
  }

  // ช้ากว่าตาราง (+) / เร็วกว่า (-) เป็นนาที
  delay(d, now) {
    const s = this.scheduledAt(d);
    if (s == null) return null;
    const n = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    let diff = (n - s) % 1440;
    if (diff > 720) diff -= 1440;
    if (diff < -720) diff += 1440;
    return diff;
  }
}

// ---------- จุดน่าสนใจ ----------
export class PoiGuide {
  constructor(route) {
    this.route = route;
    this.items = (POIS[route.def.id] || [])
      .map((p) => ({ ...p, ...route.project(p.c) }))
      .filter((p) => p.off < 2500)
      .sort((a, b) => a.d - b.d);
    this.shown = new Set();
  }

  geojson() {
    return { type: 'FeatureCollection', features: this.items.map((p) => ({ type: 'Feature', properties: { label: `${p.icon} ${p.th}` }, geometry: { type: 'Point', coordinates: p.c } })) };
  }

  addLayers(map) {
    if (!this.items.length || map.getSource('pois')) return;
    map.addSource('pois', { type: 'geojson', data: this.geojson() });
    map.addLayer({
      id: 'poi-labels', type: 'symbol', source: 'pois', minzoom: 11,
      layout: { 'text-field': ['get', 'label'], 'text-size': 13, 'text-offset': [0, -1.2], 'text-anchor': 'bottom', 'text-max-width': 12 },
      paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(40,20,80,0.85)', 'text-halo-width': 1.6 },
    });
    map.addLayer({
      id: 'poi-dots', type: 'circle', source: 'pois', minzoom: 11,
      paint: { 'circle-radius': 5, 'circle-color': '#ffd166', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
    });
  }

  // แจ้งเมื่ออยู่ข้างหน้าไม่เกิน 1.2 กม.
  update(d, dir) {
    for (const p of this.items) {
      const ahead = (p.d - d) * dir;
      if (ahead > 4000 || ahead < -2000) this.shown.delete(p);
      else if (!this.shown.has(p) && ahead <= 1200 && ahead >= -300) {
        this.shown.add(p);
        toast(`<span class="t-icon">${p.icon}</span><b>${esc(p.th)}</b><br>${esc(p.text)}`, 9000);
      }
    }
  }

  nextAhead(d, dir) {
    return this.items.filter((p) => (p.d - d) * dir > 0).sort((a, b) => (a.d - d) * dir - (b.d - d) * dir)[0] || null;
  }
}

// ---------- กราฟความสูง ----------
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export class ElevationProfile {
  constructor(route) {
    this.route = route;
    this.step = Math.max(500, Math.ceil(route.length / 900));
    this.key = `railverse.elev.${route.def.id}.${Math.round(route.length)}.${this.step}`;
    this.data = store.get(this.key);
    this.loading = null;
  }

  async load() {
    if (this.data || this.loading) return this.loading;
    this.loading = (async () => {
      const Z = 11, n = 2 ** Z, out = [];
      const tiles = new Map(); // key → [{i, px, py}]
      for (let d = 0, i = 0; d <= this.route.length; d += this.step, i++) {
        const p = this.route.pointAt(d), r = (p.lat * Math.PI) / 180;
        const fx = ((p.lng + 180) / 360) * n, fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
        const x = Math.floor(fx), y = Math.floor(fy);
        const k = `${x}/${y}`;
        if (!tiles.has(k)) tiles.set(k, []);
        tiles.get(k).push({ i, px: Math.min(255, Math.floor((fx - x) * 256)), py: Math.min(255, Math.floor((fy - y) * 256)) });
        out[i] = null;
      }
      const cv = document.createElement('canvas'); cv.width = cv.height = 256;
      const g = cv.getContext('2d', { willReadFrequently: true });
      await Promise.all([...tiles].map(async ([k, pts]) => {
        const [x, y] = k.split('/');
        const res = await fetch(DEM.replace('{z}', Z).replace('{x}', x).replace('{y}', y), { mode: 'cors' });
        const bmp = await createImageBitmap(await res.blob());
        // ใช้ canvas เดียวกันทีละไฟล์ (คำสั่งวาดกับอ่านอยู่ติดกัน ไม่สลับกันระหว่าง await)
        g.drawImage(bmp, 0, 0);
        const px = g.getImageData(0, 0, 256, 256).data;
        for (const { i, px: u, py: v } of pts) {
          const o = (v * 256 + u) * 4;
          out[i] = px[o] * 256 + px[o + 1] + px[o + 2] / 256 - 32768;
        }
      }));
      // เกลี่ยให้เรียบเล็กน้อย (ข้อมูลความสูงมีสัญญาณรบกวนจากต้นไม้/ตึก)
      const sm = out.map((_, i) => {
        let s = 0, c = 0;
        for (let j = i - 2; j <= i + 2; j++) if (out[j] != null) { s += out[j]; c++; }
        return c ? Math.round(s / c) : 0;
      });
      this.data = sm;
      store.set(this.key, sm);
    })().catch((e) => { console.warn('elevation', e); this.loading = null; });
    return this.loading;
  }

  altitudeAt(d) {
    if (!this.data) return null;
    const i = Math.max(0, Math.min(this.data.length - 1, d / this.step));
    const a = this.data[Math.floor(i)], b = this.data[Math.ceil(i)];
    return a + (b - a) * (i - Math.floor(i));
  }

  // วาดเป็น SVG ในกล่อง el; dir < 0 กลับด้านให้ทิศเดินทางไปทางขวาเสมอ
  render(el, d, dir, stations) {
    if (!el) return;
    if (!this.data) {
      el.innerHTML = '<div class="elev-msg">กำลังโหลดกราฟความสูง…</div>';
      this.load().then(() => this.data && this.render(el, d, dir, stations));
      return;
    }
    const W = 320, H = 64, n = this.data.length;
    const min = Math.min(...this.data), max = Math.max(...this.data, min + 50);
    const X = (i) => (dir > 0 ? i / (n - 1) : 1 - i / (n - 1)) * W;
    const Y = (h) => H - 6 - ((h - min) / (max - min)) * (H - 16);
    let path = `M0,${H}`;
    for (let i = 0; i < n; i++) path += `L${X(i).toFixed(1)},${Y(this.data[i]).toFixed(1)}`;
    path += `L${W},${H}Z`;
    const ci = d / this.step, cx = X(ci), alt = this.altitudeAt(d);
    // ช่วงที่ผ่านมาแล้ว / ข้างหน้า: ไล่สีต่างกัน
    const ticks = stations.map((s) => `<line x1="${X(s.d / this.step).toFixed(1)}" x2="${X(s.d / this.step).toFixed(1)}" y1="${H - 4}" y2="${H}" />`).join('');
    const ahead = this.altitudeAt(d + dir * 5000);
    const trend = ahead == null || alt == null ? '' : ahead - alt > 15 ? ' · กำลังขึ้นเขา ↗' : alt - ahead > 15 ? ' · กำลังลงเขา ↘' : ' · ทางราบ';
    el.innerHTML = `
      <div class="elev-head"><span>ความสูง <b>${Math.round(alt ?? 0)} ม.</b>${trend}</span><span>${Math.round(min)}–${Math.round(max)} ม.</span></div>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="กราฟความสูงของเส้นทาง">
        <defs><linearGradient id="elevFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffb26b" stop-opacity="0.9"/><stop offset="1" stop-color="#d23d8e" stop-opacity="0.25"/></linearGradient>
        <clipPath id="elevDone"><rect x="${dir > 0 ? 0 : cx}" y="0" width="${dir > 0 ? cx : W - cx}" height="${H}"/></clipPath></defs>
        <path d="${path}" fill="url(#elevFill)" opacity="0.45"/>
        <path d="${path}" fill="url(#elevFill)" clip-path="url(#elevDone)"/>
        <g class="elev-ticks">${ticks}</g>
        <line x1="${cx}" x2="${cx}" y1="0" y2="${H}" class="elev-now"/>
        <circle cx="${cx}" cy="${Y(alt ?? min)}" r="3.5" class="elev-dot"/>
      </svg>`;
  }
}

// ---------- บันทึกทริป ----------
const TRIPS_KEY = 'railverse.trips';
export class TripLog {
  constructor(route) {
    this.route = route;
    this.trip = null;
    this.lastSave = 0;
  }

  static list() { return store.get(TRIPS_KEY, []); }
  static remove(id) { store.set(TRIPS_KEY, TripLog.list().filter((t) => t.id !== id)); }

  update(d, dir, speed, mode, now) {
    const t = this.trip;
    if (!t || t.mode !== mode || t.dir !== dir) {
      this.finish();
      this.trip = { id: Date.now().toString(36), route: this.route.def.id, mode, dir, start: now, end: now, d0: d, d1: d, maxKmh: 0 };
      return;
    }
    t.end = now;
    t.d1 = d;
    t.maxKmh = Math.max(t.maxKmh, Math.round(speed * 3.6));
    if (now - this.lastSave > 20000) this.save();
  }

  save() {
    const t = this.trip;
    if (!t || Math.abs(t.d1 - t.d0) < 1000) return; // สั้นเกินไป ไม่เก็บ
    this.lastSave = t.end;
    const near = (d) => this.route.stations.reduce((a, b) => (Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a));
    const entry = { ...t, from: near(t.d0).th, to: near(t.d1).th, km: Math.abs(t.d1 - t.d0) / 1000, name: this.route.def.short };
    const list = TripLog.list().filter((x) => x.id !== t.id);
    list.unshift(entry);
    store.set(TRIPS_KEY, list.slice(0, 30));
  }

  finish() { this.save(); this.trip = null; }
}

// รูปสรุปทริป 1080×1350 (สัดส่วนโพสต์โซเชียล)
export async function tripImage(trip, route) {
  const W = 1080, H = 1350, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#24125a'); bg.addColorStop(0.55, '#d23d8e'); bg.addColorStop(1, '#ffb26b');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // พระอาทิตย์ลายเส้น
  g.save(); g.beginPath(); g.arc(W / 2, 560, 230, Math.PI, 0); g.clip();
  const sun = g.createLinearGradient(0, 330, 0, 560); sun.addColorStop(0, '#fff3c4'); sun.addColorStop(1, '#ff6f91');
  g.fillStyle = sun; g.fillRect(W / 2 - 230, 330, 460, 230);
  g.fillStyle = 'rgba(210,61,142,0.9)';
  for (let k = 0; k < 6; k++) g.fillRect(W / 2 - 230, 470 + k * 16, 460, 4 + k * 1.5);
  g.restore();
  // เส้นทางที่นั่งจริง (ส่วนของรางจากต้นทางถึงปลายทาง) วาดย่อให้พอดีกรอบ
  const a = Math.min(trip.d0, trip.d1), b = Math.max(trip.d0, trip.d1);
  const pts = [];
  for (let d = a; d <= b; d += Math.max(200, (b - a) / 400)) pts.push(route.pointAt(d));
  pts.push(route.pointAt(b));
  const xs = pts.map((p) => p.lng), ys = pts.map((p) => p.lat);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const box = { x: 140, y: 600, w: 800, h: 360 };
  const k = Math.min(box.w / ((x1 - x0) * Math.cos((y0 * Math.PI) / 180) || 1e-9), box.h / (y1 - y0 || 1e-9));
  const P = (p) => [box.x + box.w / 2 + (p.lng - (x0 + x1) / 2) * Math.cos((y0 * Math.PI) / 180) * k, box.y + box.h / 2 - (p.lat - (y0 + y1) / 2) * k];
  g.lineCap = g.lineJoin = 'round';
  for (const [w, col] of [[22, 'rgba(36,18,90,0.55)'], [10, '#ffffff']]) {
    g.strokeStyle = col; g.lineWidth = w; g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(...P(p)) : g.moveTo(...P(p))));
    g.stroke();
  }
  for (const [p, col] of [[route.pointAt(trip.d0), '#3ddc97'], [route.pointAt(trip.d1), '#ff5e8a']]) {
    g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = 6;
    g.beginPath(); g.arc(...P(p), 18, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  const font = (w, s) => `${w} ${s}px "Sukhumvit Set", "Noto Sans Thai", "Thonburi", system-ui, sans-serif`;
  g.textAlign = 'center'; g.fillStyle = '#fff';
  g.font = font(800, 56); g.fillText('RAILVERSE', W / 2, 130);
  g.font = font(600, 34); g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillText(`${trip.name || ''} · ${new Date(trip.start).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })}`, W / 2, 190);
  g.fillStyle = '#fff'; g.font = font(800, 64);
  g.fillText(`${trip.from} → ${trip.to}`, W / 2, 300, W - 120);
  // ตัวเลขสรุป
  const stats = [[`${trip.km.toFixed(trip.km < 100 ? 1 : 0)}`, 'กิโลเมตร'], [fmtDur((trip.end - trip.start) / 1000), 'เวลาเดินทาง'], [`${trip.maxKmh}`, 'กม./ชม. สูงสุด']];
  stats.forEach(([v, l], i) => {
    const x = 200 + i * 340, y = 1110;
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.beginPath(); g.roundRect?.(x - 150, y - 90, 300, 170, 36); g.fill();
    g.fillStyle = '#fff'; g.font = font(800, v.length > 8 ? 40 : 60); g.fillText(v, x, y + 5);
    g.font = font(500, 28); g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillText(l, x, y + 55);
  });
  g.font = font(500, 26); g.fillStyle = 'rgba(36,18,90,0.75)';
  g.fillText(trip.mode === 'gps' ? 'บันทึกจาก GPS ระหว่างนั่งรถไฟจริง' : 'ทริปจำลอง', W / 2, 1290);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

export async function shareTrip(trip, route) {
  const blob = await tripImage(trip, route);
  const file = new File([blob], `railverse-${trip.id}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'ทริปรถไฟของฉัน', text: `${trip.from} → ${trip.to} · ${trip.km.toFixed(0)} กม. #RAILVERSE` }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = file.name; a.target = '_blank';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- ดาวน์โหลดแผนที่ทั้งสาย ----------
const SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false';
const tileXY = (lng, lat, z) => {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
};
export const OFFLINE_LEVELS = { light: { maxZ: 15, label: 'เบา' }, full: { maxZ: 16, label: 'ละเอียด' } };
const TILE_KB = 22; // ขนาดเฉลี่ยโดยประมาณของภาพดาวเทียมหนึ่งแผ่น

export class OfflinePack {
  constructor(route) {
    this.route = route;
    this.cacheName = `railverse-offline-${route.def.id}`;
    this.key = `railverse.offline.${route.def.id}`;
    this.info = store.get(this.key);
    this.running = false;
    this.abort = false;
  }

  urls(maxZ) {
    const set = new Set();
    for (let z = 11; z <= maxZ; z++) {
      const spread = z >= maxZ - 1 ? 1 : 0;
      const tileM = (40075016 / 2 ** z) * 0.96;
      for (let d = 0; d <= this.route.length; d += tileM / 2) {
        const p = this.route.pointAt(d);
        const [x, y] = tileXY(p.lng, p.lat, z);
        for (let dx = -spread; dx <= spread; dx++) for (let dy = -spread; dy <= spread; dy++) set.add(SAT.replace('{z}', z).replace('{y}', y + dy).replace('{x}', x + dx));
      }
    }
    return [...set];
  }

  estimate(level) {
    const n = this.urls(OFFLINE_LEVELS[level].maxZ).length;
    return { tiles: n, mb: Math.round((n * TILE_KB) / 1024) };
  }

  async download(level, onProgress) {
    if (this.running) return;
    this.running = true; this.abort = false;
    try { await navigator.storage?.persist?.(); } catch { /* ไม่บังคับ */ }
    const list = this.urls(OFFLINE_LEVELS[level].maxZ);
    const cache = await caches.open(this.cacheName);
    let done = 0, failed = 0, i = 0;
    const worker = async () => {
      while (i < list.length && !this.abort) {
        const url = list[i++];
        try {
          if (!(await cache.match(url))) {
            const res = await fetch(url, { mode: 'cors' });
            if (res.ok) await cache.put(url, res); else failed++;
          }
        } catch { failed++; }
        done++;
        if (done % 10 === 0 || done === list.length) onProgress?.(done, list.length, failed);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    this.running = false;
    if (!this.abort) {
      this.info = { level, tiles: list.length - failed, failed, date: Date.now() };
      store.set(this.key, this.info);
    }
    return { done, total: list.length, failed, aborted: this.abort };
  }

  cancel() { this.abort = true; }

  async remove() {
    this.cancel();
    await caches.delete(this.cacheName);
    this.info = null;
    store.set(this.key, null);
  }
}
