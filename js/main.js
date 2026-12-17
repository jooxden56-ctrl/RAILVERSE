import { ROUTES } from './routes.js';
import { Route } from './geo.js';
import { TrainLayer } from './train.js';

const maplibregl = window.maplibregl;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------- ตั้งค่า ----------
const MAP_STYLES = [
  'https://tiles.openfreemap.org/styles/liberty',
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
];
const SIM_SPEEDS = [1, 10, 60, 300];
const CAMERAS = {
  chase: { label: 'ตามหลัง', zoom: 17.6, pitch: 72, ahead: 45 },
  high: { label: 'มุมสูง', zoom: 15.2, pitch: 55, ahead: 250 },
  top: { label: 'มองจากบน', zoom: 13, pitch: 0, ahead: 0 },
};
const CAMERA_ORDER = ['chase', 'high', 'top'];
const ACCEL = 0.45; // ความเร่ง/หน่วง (ม./วินาที²)
const DWELL_S = 40; // เวลาจอดที่สถานี (วินาที เวลาจำลอง)
const OFF_ROUTE_M = 1500; // ห่างจากรางเกินนี้ถือว่าอยู่นอกเส้นทาง

// ---------- สถานะ ----------
const route = new Route(ROUTES[0]);
const state = {
  mode: 'sim', // 'sim' | 'gps'
  distance: (parseFloat(params.get('km')) || 0) * 1000,
  dir: params.get('dir') === '-1' ? -1 : 1,
  speed: 0, // ม./วินาที
  simIndex: Math.max(0, SIM_SPEEDS.indexOf(parseInt(params.get('x'), 10) || 10)),
  dwell: 0,
  atStation: null, // สถานีที่กำลังจอดอยู่ (โหมดจำลอง)
  camera: CAMERAS[params.get('cam')] ? params.get('cam') : 'chase',
  follow: true,
  camBearing: null,
  gps: null, // { d, t, speed, off }
  watchId: null,
  wakeLock: null,
};
state.distance = Math.min(route.length, Math.max(0, state.distance));

// ---------- แผนที่ ----------
let styleIndex = 0;
const map = new maplibregl.Map({
  container: 'map',
  style: MAP_STYLES[styleIndex],
  center: [route.pointAt(state.distance).lng, route.pointAt(state.distance).lat],
  zoom: 15,
  pitch: 60,
  maxPitch: 80,
  attributionControl: { compact: true },
  fadeDuration: 0,
});

map.on('error', (e) => {
  // ถ้าโหลดสไตล์แผนที่หลักไม่ได้ ให้ลองสำรอง
  if (!map.isStyleLoaded() && styleIndex < MAP_STYLES.length - 1 && /style/i.test(String(e?.error?.message || ''))) {
    styleIndex++;
    map.setStyle(MAP_STYLES[styleIndex]);
  }
});

const trainLayer = new TrainLayer(route);

map.on('style.load', () => {
  if (map.getSource('route')) return;
  map.addSource('route', { type: 'geojson', data: route.toGeoJSON() });
  map.addSource('stations', { type: 'geojson', data: route.stationsGeoJSON() });

  map.addLayer({
    id: 'route-bed',
    type: 'line',
    source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#6b6257',
      'line-width': ['interpolate', ['exponential', 2], ['zoom'], 10, 3, 16, 10, 20, 80],
      'line-opacity': 0.9,
    },
  });
  map.addLayer({
    id: 'route-line',
    type: 'line',
    source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': route.def.color,
      'line-width': ['interpolate', ['exponential', 2], ['zoom'], 10, 1.5, 16, 3, 20, 10],
    },
  });
  map.addLayer({
    id: 'station-dot',
    type: 'circle',
    source: 'stations',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 9],
      'circle-color': '#ffffff',
      'circle-stroke-color': route.def.color,
      'circle-stroke-width': 3,
    },
  });
  // ชื่อสถานีบนแผนที่ใช้ภาษาอังกฤษ เพราะฟอนต์ของแผนที่ฟรีส่วนใหญ่ไม่มีตัวอักษรไทย
  map.addLayer({
    id: 'station-label',
    type: 'symbol',
    source: 'stations',
    layout: {
      'text-field': ['get', 'en'],
      'text-size': 13,
      'text-offset': [0, 1.3],
      'text-anchor': 'top',
      'text-font': ['Noto Sans Bold'],
    },
    paint: { 'text-color': '#1b2433', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  });

  map.addLayer(trainLayer);
  window.railverseLoaded = true;
  setTimeout(() => $('loading').classList.add('done'), 300);
});

// ถ้าผู้ใช้ลากแผนที่เอง ให้หยุดติดตามรถไฟชั่วคราว
for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) {
  map.on(ev, (e) => {
    if (e.originalEvent) setFollow(false);
  });
}

function setFollow(on) {
  state.follow = on;
  $('btnFollow').classList.toggle('hidden', on);
  if (on) state.camBearing = null;
}

// ---------- โหมดจำลอง ----------
function simStep(dt) {
  if (state.dwell > 0) {
    state.dwell -= dt;
    state.speed = 0;
    if (state.dwell <= 0) state.atStation = null;
    return;
  }

  const next = route.nextStation(state.distance, state.dir, 0.5);
  const toStop = Math.abs(next.d - state.distance);

  const cruise = route.def.cruiseKmh / 3.6;
  const brakeLimit = Math.sqrt(2 * ACCEL * Math.max(0, toStop - 2));
  const target = Math.min(cruise, brakeLimit);
  if (state.speed < target) state.speed = Math.min(target, state.speed + ACCEL * dt);
  else state.speed = Math.max(target, state.speed - ACCEL * 2 * dt);

  const move = Math.min(state.speed * dt, toStop);
  state.distance += state.dir * move;

  if (toStop - move < 3 && state.speed < 1.5) {
    state.distance = next.d;
    state.speed = 0;
    state.atStation = next;
    const atEnd = next.d <= 0 || next.d >= route.length;
    if (atEnd) state.dir *= -1; // ถึงปลายทางแล้วกลับรถ
    state.dwell = DWELL_S;
  }
}

// ---------- โหมด GPS ----------
function startGps() {
  if (!('geolocation' in navigator)) {
    showWarn('อุปกรณ์นี้ไม่รองรับ GPS');
    return;
  }
  if (!window.isSecureContext) {
    showWarn('GPS ใช้ได้เฉพาะเว็บที่เปิดผ่าน https:// เท่านั้น');
    return;
  }
  state.mode = 'gps';
  state.gps = null;
  state.speed = 0;
  updateModeUi();
  showWarn('กำลังหาตำแหน่ง GPS…');
  state.watchId = navigator.geolocation.watchPosition(onFix, onGpsError, {
    enableHighAccuracy: true,
    maximumAge: 2000,
    timeout: 20000,
  });
  requestWakeLock();
}

function stopGps() {
  if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
  state.mode = 'sim';
  state.dwell = 0;
  releaseWakeLock();
  showWarn('');
  updateModeUi();
}

function onFix(pos) {
  const { longitude, latitude, speed, accuracy } = pos.coords;
  const p = route.project([longitude, latitude]);
  const t = pos.timestamp || Date.now();
  const prev = state.gps;

  let v = Number.isFinite(speed) && speed !== null ? speed : null;
  if (prev) {
    const dd = p.d - prev.d;
    const dtS = (t - prev.t) / 1000;
    if (dtS > 0) {
      if (v === null) v = Math.abs(dd) / dtS;
      // เปลี่ยนทิศเมื่อเคลื่อนที่ชัดเจนพอ (กันค่า GPS แกว่ง)
      if (Math.abs(dd) > Math.max(15, accuracy || 0)) state.dir = Math.sign(dd);
    }
  }
  state.gps = { d: p.d, t, speed: v ?? 0, off: p.off };
  if (!prev) state.distance = p.d;

  if (p.off > OFF_ROUTE_M) {
    showWarn(`ตำแหน่งของคุณห่างจากเส้นทางนี้ ${(p.off / 1000).toFixed(1)} กม. — แสดงจุดบนรางที่ใกล้ที่สุดแทน`);
  } else {
    showWarn(accuracy > 100 ? `สัญญาณ GPS อ่อน (คลาดเคลื่อน ~${Math.round(accuracy)} ม.)` : '');
  }
}

function onGpsError(err) {
  const msg = {
    1: 'ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง — เปิดสิทธิ์ตำแหน่งให้เว็บนี้ในการตั้งค่าเบราว์เซอร์',
    2: 'หาตำแหน่งไม่ได้ในตอนนี้ (อาจอยู่ในอุโมงค์หรือสัญญาณอ่อน) กำลังลองต่อ…',
    3: 'รอสัญญาณ GPS นานเกินไป กำลังลองต่อ…',
  }[err.code] || 'GPS ผิดพลาด';
  showWarn(msg);
  if (err.code === 1) stopGps();
}

function gpsStep(dt) {
  const g = state.gps;
  if (!g) return;
  // คาดการณ์ตำแหน่งระหว่างรอค่า GPS ครั้งถัดไป (สูงสุด 15 วินาที)
  const since = Math.min(15, (Date.now() - g.t) / 1000);
  const predicted = g.d + state.dir * g.speed * since;
  // เลื่อนรถเข้าหาตำแหน่งที่คาดการณ์อย่างนุ่มนวล
  const k = 1 - Math.exp(-dt * 1.5);
  state.distance += (predicted - state.distance) * k;
  state.distance = Math.max(0, Math.min(route.length, state.distance));
  state.speed += (g.speed - state.speed) * k;
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) state.wakeLock = await navigator.wakeLock.request('screen');
  } catch { /* บางเบราว์เซอร์ไม่รองรับ */ }
}
function releaseWakeLock() {
  state.wakeLock?.release?.();
  state.wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.mode === 'gps') requestWakeLock();
});

// ---------- กล้อง ----------
function angleLerp(a, b, k) {
  const diff = ((b - a + 540) % 360) - 180;
  return (a + diff * k + 360) % 360;
}

function updateCamera(dt) {
  if (!state.follow) return;
  const cam = CAMERAS[state.camera];
  const head = route.pointAt(state.distance);
  const heading = (head.bearing + (state.dir < 0 ? 180 : 0)) % 360;
  state.camBearing = state.camBearing == null ? heading : angleLerp(state.camBearing, heading, 1 - Math.exp(-dt * 2));
  const look = route.pointAt(state.distance + state.dir * cam.ahead);
  map.jumpTo({
    center: [look.lng, look.lat],
    zoom: cam.zoom,
    pitch: cam.pitch,
    bearing: state.camBearing,
  });
}

// ---------- หน้าจอข้อมูล ----------
function showWarn(text) {
  $('warn').textContent = text;
  $('warn').classList.toggle('hidden', !text);
}

function fmtKm(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} กม.` : `${Math.round(m)} ม.`;
}
function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '—';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h} ชม. ${m} นาที` : `${m} นาที`;
}

function updateHud() {
  const s = route.stations;
  const from = state.dir > 0 ? s[0] : s[s.length - 1];
  const to = state.dir > 0 ? s[s.length - 1] : s[0];
  const next = route.nextStation(state.distance, state.dir);
  const toNext = Math.abs(next.d - state.distance);
  const progress = state.dir > 0 ? state.distance / route.length : 1 - state.distance / route.length;
  const v = Math.max(state.speed, 0);
  const etaSpeed = v > 3 ? v : route.def.cruiseKmh / 3.6;

  $('speed').textContent = Math.round(v * 3.6);
  const dwelling = state.mode === 'sim' && state.dwell > 0 && state.atStation;
  $('nextStation').textContent = dwelling ? `จอดที่ ${state.atStation.th}` : next.th;
  $('nextInfo').textContent = dwelling
    ? `ออกเดินทางในอีก ${Math.ceil(state.dwell)} วินาที`
    : `อีก ${fmtKm(toNext)} · ~${fmtTime(toNext / etaSpeed)}`;
  $('fromName').textContent = from.th;
  $('toName').textContent = to.th;
  $('progressText').textContent = `${Math.round(progress * 100)}%`;
  $('progressFill').style.width = `${(progress * 100).toFixed(1)}%`;
  $('routeName').textContent = `สายเหนือ ${from.th} → ${to.th}`;
}

function updateModeUi() {
  const live = state.mode === 'gps';
  $('status').classList.toggle('live', live);
  $('status').querySelector('span').textContent = live ? 'GPS สด' : 'โหมดจำลอง';
  $('btnMode').textContent = live ? '🎮 กลับโหมดจำลอง' : '📍 ใช้ GPS จริง';
  $('btnMode').classList.toggle('on', live);
  $('btnSpeed').classList.toggle('hidden', live);
  $('btnDir').classList.toggle('hidden', live);
}

// ---------- ปุ่ม ----------
$('btnMode').onclick = () => (state.mode === 'gps' ? stopGps() : startGps());
$('btnCam').onclick = () => {
  const i = (CAMERA_ORDER.indexOf(state.camera) + 1) % CAMERA_ORDER.length;
  state.camera = CAMERA_ORDER[i];
  $('btnCam').textContent = `🎥 มุมกล้อง: ${CAMERAS[state.camera].label}`;
  setFollow(true);
};
$('btnSpeed').onclick = () => {
  state.simIndex = (state.simIndex + 1) % SIM_SPEEDS.length;
  $('btnSpeed').textContent = `⏩ x${SIM_SPEEDS[state.simIndex]}`;
};
$('btnDir').onclick = () => {
  state.dir *= -1;
  state.dwell = 0;
  state.atStation = null;
  state.speed = 0;
};
$('btnFollow').onclick = () => setFollow(true);

$('btnCam').textContent = `🎥 มุมกล้อง: ${CAMERAS[state.camera].label}`;
$('btnSpeed').textContent = `⏩ x${SIM_SPEEDS[state.simIndex]}`;
updateModeUi();
if (params.get('mode') === 'gps') startGps();

// ---------- ลูปหลัก ----------
let last = performance.now();
let hudTimer = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  if (state.mode === 'sim') {
    // แบ่งเป็นช่วงย่อยเมื่อเร่งเวลา เพื่อให้การเบรกเข้าสถานีแม่นยำ
    let simDt = dt * SIM_SPEEDS[state.simIndex];
    while (simDt > 0) {
      const step = Math.min(simDt, 0.5);
      simStep(step);
      simDt -= step;
    }
  } else {
    gpsStep(dt);
  }

  trainLayer.setPosition(state.distance, state.dir);
  updateCamera(dt);
  map.triggerRepaint();

  hudTimer += dt;
  if (hudTimer > 0.25) {
    hudTimer = 0;
    updateHud();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// สำหรับทดสอบผ่านคอนโซล
window.railverse = { state, route, map };
