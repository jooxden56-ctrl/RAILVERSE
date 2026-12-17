import { ROUTES } from './routes.js?v=0.2.1';
import { Route } from './geo.js?v=0.2.1';
import { TrainLayer, MODEL_SCALE } from './train.js?v=0.2.1';

const maplibregl = window.maplibregl;
const $ = (id) => document.getElementById(id) || { classList: { add() {}, remove() {}, toggle() {} }, style: {}, querySelector: () => ({}) };
export const VERSION = '0.2.1';
const params = new URLSearchParams(location.search);

// ---------- ตั้งค่า ----------
const MAP_STYLES = [
  'https://tiles.openfreemap.org/styles/liberty',
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
];
const SIM_SPEEDS = [1, 10, 60, 300];
// pad = ดันจุดโฟกัส (ตัวรถ) ลงไปทางล่างจอ เป็นสัดส่วนของความสูงจอ
const CAMERAS = {
  chase: { label: 'ตามหลัง', zoom: 16.9, pitch: 68, pad: 0.32 },
  high: { label: 'มุมสูง', zoom: 15, pitch: 50, pad: 0.15 },
  top: { label: 'บนฟ้า', zoom: 13, pitch: 0, pad: 0 },
};
const ZOOM_MIN = 9, ZOOM_MAX = 19.5, PITCH_MAX = 80;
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
  free: false, // true = สำรวจแผนที่อิสระ (ไม่ติดตามรถ)
  camBearing: null,
  view: null, // { zoom, pitch, yaw } ที่ผู้ใช้ปรับเองได้
  pinching: false,
  gps: null, // { d, t, speed, off }
  watchId: null,
  wakeLock: null,
};
state.distance = Math.min(route.length, Math.max(0, state.distance));
function resetView() {
  const c = CAMERAS[state.camera];
  state.view = { zoom: c.zoom, pitch: c.pitch, yaw: 0 };
}
resetView();

// ---------- แผนที่ ----------
let styleIndex = 0;
const map = new maplibregl.Map({
  container: 'map',
  style: MAP_STYLES[styleIndex],
  center: [route.pointAt(state.distance).lng, route.pointAt(state.distance).lat],
  zoom: 15,
  pitch: 60,
  maxPitch: PITCH_MAX,
  attributionControl: { compact: true },
  fadeDuration: 0,
  // ตอนติดตามรถ เราควบคุมการลาก/ซูมเอง (หมุนรอบรถไฟ) จึงปิดของแผนที่ไว้ก่อน
  dragPan: false,
  dragRotate: false,
  scrollZoom: false,
  doubleClickZoom: false,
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

  // แผนที่ 3D ตึกสูงจะบังรถไฟ (รางตอนนี้ยังเป็นเส้นประมาณ อาจตัดผ่านตึก) จึงปิดตึก 3D ไว้
  for (const layer of map.getStyle().layers) {
    if (layer.type === 'fill-extrusion') map.setLayoutProperty(layer.id, 'visibility', 'none');
  }

  // ความกว้างเส้นเป็น "เมตรจริง" เมื่อซูมใกล้ (คูณขนาดโมเดลที่ขยายไว้)
  const meters = (m) => ['interpolate', ['exponential', 2], ['zoom'], 8, 1.5, 14, Math.max(1.5, m * 0.108), 20, m * 6.9];
  const gauge = 0.75 * MODEL_SCALE; // ครึ่งหนึ่งของความกว้างราง
  map.addLayer({
    id: 'route-bed',
    type: 'line',
    source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#8a8073', 'line-width': meters(3.6 * MODEL_SCALE), 'line-opacity': 0.85 },
  });
  for (const side of [-1, 1]) {
    map.addLayer({
      id: `rail-${side}`,
      type: 'line',
      source: 'route',
      minzoom: 14,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': '#4a4a4a',
        'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 0.5, 20, 0.18 * MODEL_SCALE * 6.9],
        'line-offset': ['interpolate', ['exponential', 2], ['zoom'], 14, side * gauge * 0.108, 20, side * gauge * 6.9],
      },
    });
  }
  map.addLayer({
    id: 'route-line',
    type: 'line',
    source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': route.def.color,
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 14, 3.5],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 15.5, 0],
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

// ---------- การควบคุมกล้องด้วยนิ้ว ----------
// ตอนติดตามรถ: ลาก 1 นิ้ว = หมุนกล้องรอบรถ/ก้มเงย, จีบ 2 นิ้ว = ซูม/หมุน/เอียง (ของแผนที่เอง)
// โหมดอิสระ: ลากแผนที่ไปดูที่อื่นได้เหมือนแผนที่ทั่วไป
const pointers = new Map();
const surface = map.getCanvasContainer();

function syncViewFromMap() {
  // หลังจีบนิ้วเสร็จ อ่านค่าซูม/มุมจากแผนที่มาเก็บไว้ เพื่อให้กล้องติดตามต่อจากมุมนั้น
  state.view.zoom = map.getZoom();
  state.view.pitch = map.getPitch();
  state.view.yaw = map.getBearing() - (state.camBearing ?? map.getBearing());
}

surface.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size >= 2) state.pinching = true;
});
surface.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (state.free || state.pinching || pointers.size !== 1) return;
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  state.view.yaw -= dx * 0.3;
  state.view.pitch = Math.max(0, Math.min(PITCH_MAX, state.view.pitch + dy * 0.25));
});
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (state.pinching && pointers.size === 0) {
    // รอให้แผนที่หยุดขยับจากแรงเหวี่ยงก่อน แล้วค่อยกลับมาติดตาม
    setTimeout(() => {
      if (pointers.size === 0 && state.pinching) {
        syncViewFromMap();
        state.pinching = false;
      }
    }, 250);
  }
}
surface.addEventListener('pointerup', endPointer);
surface.addEventListener('pointercancel', endPointer);
surface.addEventListener('pointerleave', endPointer);
surface.addEventListener(
  'wheel',
  (e) => {
    if (state.free) return;
    e.preventDefault();
    state.view.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, state.view.zoom - e.deltaY * 0.003));
  },
  { passive: false },
);

function setFree(on) {
  state.free = on;
  for (const h of ['dragPan', 'dragRotate', 'scrollZoom', 'doubleClickZoom']) {
    if (on) map[h].enable(); else map[h].disable();
  }
  $('btnFree').textContent = on ? '🎯 ติดตามรถ' : '🗺 อิสระ';
  $('btnFree').classList.toggle('on', on);
  if (!on) syncViewFromMap();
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
  // จุดกึ่งกลางของขบวน (ไม่ใช่หัวรถ) เพื่อให้เห็นทั้งขบวน
  const mid = route.pointAt(state.distance - state.dir * trainLayer.trainLength * 0.25);
  const head = route.pointAt(state.distance);
  const heading = (head.bearing + (state.dir < 0 ? 180 : 0)) % 360;
  state.camBearing = state.camBearing == null ? heading : angleLerp(state.camBearing, heading, 1 - Math.exp(-dt * 2));
  if (state.free || state.pinching) return;
  const h = map.getContainer().clientHeight;
  map.jumpTo({
    center: [mid.lng, mid.lat],
    zoom: state.view.zoom,
    pitch: state.view.pitch,
    bearing: state.camBearing + state.view.yaw,
    padding: { top: h * CAMERAS[state.camera].pad, bottom: 0, left: 0, right: 0 },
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
  $('routeName').textContent = `${from.th} → ${to.th}`;
}

function updateModeUi() {
  const live = state.mode === 'gps';
  $('status').classList.toggle('live', live);
  $('status').querySelector('span').textContent = live ? 'GPS สด' : 'โหมดจำลอง';
  $('btnMode').textContent = live ? '🎮 จำลอง' : '📍 GPS';
  $('btnMode').classList.toggle('on', live);
  $('btnSpeed').classList.toggle('hidden', live);
  $('btnDir').classList.toggle('hidden', live);
}

// ---------- ปุ่ม ----------
$('btnMode').onclick = () => (state.mode === 'gps' ? stopGps() : startGps());
$('btnCam').onclick = () => {
  const i = (CAMERA_ORDER.indexOf(state.camera) + 1) % CAMERA_ORDER.length;
  state.camera = CAMERA_ORDER[i];
  $('btnCam').textContent = `🎥 ${CAMERAS[state.camera].label}`;
  if (state.free) setFree(false);
  resetView();
};
setTimeout(() => $('hint').classList.add('fade'), 6000);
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
$('btnFree').onclick = () => setFree(!state.free);

$('btnCam').textContent = `🎥 ${CAMERAS[state.camera].label}`;
$('btnSpeed').textContent = `⏩ x${SIM_SPEEDS[state.simIndex]}`;
updateModeUi();
if (params.get('mode') === 'gps') startGps();

// ---------- ลูปหลัก ----------
let last = performance.now();
let hudTimer = 0;
function frame(now) {
  requestAnimationFrame(frame);
  try {
    tick(now);
  } catch (err) {
    // อย่าให้ลูปหยุด แต่แสดงข้อผิดพลาดให้เห็นบนจอ
    showWarn(`ข้อผิดพลาด: ${err.message}`);
    console.error(err);
  }
}
function tick(now) {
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
}
requestAnimationFrame(frame);

// สำหรับทดสอบผ่านคอนโซล
window.railverse = { state, route, map };
