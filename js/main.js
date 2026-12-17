// RAILVERSE — ตัวควบคุมหลัก: เชื่อมแผนที่, รถไฟ 3D, การจำลอง, GPS, กล้อง และหน้าจอข้อมูล

import { ROUTES } from './routes.js?v=0.14.0';
import { Route } from './geo.js?v=0.14.0';
import { TrainLayer } from './train/layer.js?v=0.14.0';
import { TrainAnimationController } from './train/controllers.js?v=0.14.0';
import { MODEL_SCALE } from './train/models.js?v=0.14.0';
import { CameraController, CAMERA_MODES } from './camera.js?v=0.14.0';
import { SimulationEngine, GpsTracker, GPS, MATCH, matchLimit } from './engine.js?v=0.14.0';
import { sunPosition, skyPalette, makeClock, SKY_THEMES } from './sky.js?v=0.14.0';
import { initInstall, install, installState } from './install.js?v=0.14.0';
import { initUI, bounce } from './ui.js?v=0.14.0';
import { TRAIN_MODELS } from './train/models.js?v=0.14.0';
import { DestinationAlert, Timetable, PoiGuide, ElevationProfile, TripLog, OfflinePack, OFFLINE_LEVELS, shareTrip, hhmm, fmtDur, toast, unlockAudio } from './features.js?v=0.14.0';
import { setupBasemap, setBasemapMode, AdaptiveTerrain, TilePrefetcher, BASEMAP_MODES, BASEMAP_ORDER } from './basemap.js?v=0.14.0';

export const VERSION = '0.14.0';
const maplibregl = window.maplibregl;
const noop = { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: { setProperty() {} }, querySelector: () => null, setAttribute() {} };
const $ = (id) => document.getElementById(id) || noop;
const params = new URLSearchParams(location.search);

const MAP_STYLES = [
  'https://tiles.openfreemap.org/styles/liberty',
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
];
const SIM_SPEEDS = [1, 10, 60, 300];

// ---------- ระบบหลัก ----------
// เส้นทาง: ?route=<id> หรือที่เลือกไว้ครั้งก่อน
let savedRoute = null;
try { savedRoute = localStorage.getItem('railverse.route'); } catch { /* โหมดส่วนตัว */ }
const route = new Route(ROUTES.find((r) => r.id === (params.get('route') || savedRoute)) || ROUTES[0]);
const sim = new SimulationEngine(route, {
  distance: Math.min(route.length, Math.max(0, (parseFloat(params.get('km')) || 0) * 1000)),
  dir: params.get('dir') === '-1' ? -1 : 1,
});
sim.multiplier = SIM_SPEEDS.includes(+params.get('x')) ? +params.get('x') : 10;
const gps = new GpsTracker(route, { onChange: () => { updateStatus(); maybeSwitchRoute(); } });

// เปลี่ยนเส้นทาง: บันทึกแล้วโหลดหน้าใหม่ (สร้างแผนที่/ราง/รถไฟใหม่ทั้งหมดให้สะอาด)
function switchRoute(id, { gpsOn = false } = {}) {
  try { localStorage.setItem('railverse.route', id); } catch { /* โหมดส่วนตัว */ }
  const u = new URL(location.href);
  u.searchParams.set('route', id);
  u.searchParams.delete('km');
  if (gpsOn) u.searchParams.set('mode', 'gps'); else u.searchParams.delete('mode');
  location.replace(u.toString());
}

// GPS ไม่ตรงเส้นทางนี้ → ลองเทียบกับเส้นทางอื่นที่มีรางจริง ถ้าตรงก็สลับไปให้อัตโนมัติ
const otherRoutes = new Map();
let lastRouteCheck = 0;
function maybeSwitchRoute() {
  if (gps.match !== MATCH.UNMATCHED || !gps.lastCoord || Date.now() - lastRouteCheck < 8000) return;
  lastRouteCheck = Date.now();
  for (const def of ROUTES) {
    if (def.id === route.def.id || !def.track) continue;
    if (!otherRoutes.has(def.id)) otherRoutes.set(def.id, new Route(def));
    if (otherRoutes.get(def.id).project(gps.lastCoord).off <= matchLimit(gps.accuracy ?? 30)) {
      showWarn(`คุณอยู่บน${def.short || def.name} — กำลังสลับเส้นทาง…`);
      setTimeout(() => switchRoute(def.id, { gpsOn: true }), 1200);
      return;
    }
  }
}
const anim = new TrainAnimationController();

// ฟีเจอร์ระหว่างเดินทาง (เตือนสถานี, ตารางเวลา, จุดน่าสนใจ, กราฟความสูง, บันทึกทริป, แผนที่ออฟไลน์)
const dest = new DestinationAlert(route);
const timetable = new Timetable(route);
const pois = new PoiGuide(route);
const elev = new ElevationProfile(route);
const triplog = new TripLog(route);
const offline = new OfflinePack(route);
const state = { mode: 'sim', distance: sim.distance, dir: sim.dir, speed: 0, prevTarget: null };

// ---------- แผนที่ ----------
let styleIndex = 0;
const start = route.pointAt(state.distance);
const map = new maplibregl.Map({
  container: 'map',
  style: MAP_STYLES[styleIndex],
  center: [start.lng, start.lat],
  zoom: 15,
  pitch: 60,
  maxPitch: 85,
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2), // จำกัดความละเอียด ประหยัดแบต/GPU บนมือถือ
  attributionControl: { compact: true },
  fadeDuration: 0,
});
map.on('error', (e) => {
  // โหลดสไตล์แผนที่หลักไม่ได้ → ใช้สำรอง
  if (!map.isStyleLoaded() && styleIndex < MAP_STYLES.length - 1 && /style/i.test(String(e?.error?.message || ''))) {
    styleIndex++;
    map.setStyle(MAP_STYLES[styleIndex]);
  }
});

let modelId = params.get('model');
try { modelId = modelId || localStorage.getItem('railverse.model'); } catch { /* โหมดส่วนตัว */ }
if (!TRAIN_MODELS[modelId]) modelId = 'placeholder';
const trainLayer = new TrainLayer(route, { modelId });
const camera = new CameraController(map, params.get('cam') || 'follow');

map.on('style.load', () => {
  if (map.getSource('route')) return;
  map.addSource('route', { type: 'geojson', data: route.toGeoJSON() });
  map.addSource('stations', { type: 'geojson', data: route.stationsGeoJSON() });

  // ภาพดาวเทียม + ภูมิประเทศ 3 มิติ (และซ่อนตึก 3D ที่อาจบังรถไฟ)
  setupBasemap(map);
  setBasemapMode(map, basemap);
  terrain = new AdaptiveTerrain(map, route, { onChange: () => trainLayer.profile.clear() });
  terrain.update(state.distance, true);
  quality.apply();

  // ความกว้างเส้นเป็น "เมตรจริง" เมื่อซูมใกล้ (คูณขนาดโมเดลที่ขยายไว้)
  const meters = (m) => ['interpolate', ['exponential', 2], ['zoom'], 8, 1.5, 14, Math.max(1.5, m * 0.108), 20, m * 6.9];
  const gauge = 0.75 * MODEL_SCALE;
  const isEstimated = ['!=', ['get', 'src'], 'osm'];
  map.addLayer({
    id: 'route-bed', type: 'line', source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#8a8073', 'line-width': meters(3.6 * MODEL_SCALE), 'line-opacity': 0.85 },
  });
  for (const side of [-1, 1]) {
    map.addLayer({
      id: `rail-${side}`, type: 'line', source: 'route', minzoom: 14,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': '#4a4a4a',
        'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 0.5, 20, 0.18 * MODEL_SCALE * 6.9],
        'line-offset': ['interpolate', ['exponential', 2], ['zoom'], 14, side * gauge * 0.108, 20, side * gauge * 6.9],
      },
    });
  }
  // เส้นสีของเส้นทาง: รางจริง = เส้นทึบ, เส้นประมาณ/จำลอง = เส้นประ
  map.addLayer({
    id: 'route-line', type: 'line', source: 'route', filter: ['!', isEstimated],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': route.def.color,
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 14, 3.5],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 15.5, 0],
    },
  });
  map.addLayer({
    id: 'route-line-estimated', type: 'line', source: 'route', filter: isEstimated,
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': '#ffd166',
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 16, 4],
      'line-dasharray': [2, 2],
    },
  });
  map.addLayer({
    id: 'station-dot', type: 'circle', source: 'stations',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 9],
      'circle-color': '#ffffff',
      'circle-stroke-color': route.def.color,
      'circle-stroke-width': 3,
    },
  });
  // ชื่อสถานีบนแผนที่เป็นภาษาอังกฤษ (ฟอนต์แผนที่ไม่มีตัวอักษรไทย) — ชื่อไทยอยู่ในกล่องข้อมูล
  map.addLayer({
    id: 'station-label', type: 'symbol', source: 'stations',
    layout: { 'text-field': ['get', 'en'], 'text-size': 13, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-font': ['Noto Sans Bold'] },
    paint: { 'text-color': '#1b2433', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  });

  // ชั้นสีเวลากลางคืน: มืดลงเฉพาะแผนที่ (อยู่ใต้รถไฟ ไม่บังไฟรถ)
  map.addSource('night', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] } } });
  map.addLayer({ id: 'night-tint', type: 'fill', source: 'night', paint: { 'fill-color': '#0c1636', 'fill-opacity': 0 } }, 'route-bed');

  try { pois.addLayers(map); } catch (e) { console.warn(e); }
  map.addLayer(trainLayer);
  updateSky();
  window.railverseLoaded = true;
  setTimeout(() => $('loading').classList.add('done'), 300);
});

// ---------- แบบแผนที่: ดาวเทียม (ค่าเริ่มต้น) / แผนที่ ----------
let basemap = 'hybrid';
try { basemap = params.get('view') || localStorage.getItem('railverse.view2') || basemap; } catch { /* โหมดส่วนตัว */ }
if (!BASEMAP_MODES[basemap]) basemap = 'hybrid';
function toggleBasemap() {
  basemap = BASEMAP_ORDER[(BASEMAP_ORDER.indexOf(basemap) + 1) % BASEMAP_ORDER.length];
  setBasemapMode(map, basemap);
  try { localStorage.setItem('railverse.view2', basemap); } catch { /* โหมดส่วนตัว */ }
  updateStatus();
}

// ---------- ปรับคุณภาพภาพอัตโนมัติตามความลื่นจริงของเครื่อง ----------
// วัดเวลาต่อเฟรมเฉลี่ย ถ้าช้า (< ~45 fps) ลดคุณภาพทีละขั้น ถ้าลื่นต่อเนื่องค่อยเพิ่มกลับ
//   0: เต็ม  1: เงาละเอียดน้อยลง + ความละเอียดจอ 1.5  2: ไม่มีเงา + ความละเอียดจอ 1.25 + ปิดภูมิประเทศ 3 มิติ
const quality = {
  level: Math.max(0, Math.min(2, parseInt(params.get('q'), 10) || 0)),
  locked: params.has('q'),
  acc: 0, frames: 0, goodFor: 0,
  apply() {
    const dpr = window.devicePixelRatio || 1;
    map.setPixelRatio(Math.min(dpr, [2, 1.5, 1.25][this.level]));
    trainLayer.setQuality(this.level);
    if (terrain) {
      terrain.enabled = this.level < 2;
      terrain.update(state.distance, true);
    }
  },
  sample(dt) {
    if (this.locked || document.hidden) return;
    this.acc += dt; this.frames++;
    if (this.acc < 2) return;
    const ms = (this.acc / this.frames) * 1000;
    this.acc = 0; this.frames = 0;
    if (ms > 22 && this.level < 2) { this.level++; this.goodFor = 0; this.apply(); }
    else if (ms < 15) {
      this.goodFor += 2;
      if (this.goodFor >= 20 && this.level > 0) { this.level--; this.goodFor = 0; this.apply(); }
    } else this.goodFor = 0;
  },
};

// ---------- ท้องฟ้าและดวงอาทิตย์ (ตามเวลาจริงและพิกัดของรถไฟ) ----------
const clock = makeClock(params.get('time'));
let sun = null;
let skyTheme = 'auto';
try { skyTheme = params.get('sky') || localStorage.getItem('railverse.sky') || 'auto'; } catch { /* โหมดส่วนตัว */ }
if (!SKY_THEMES[skyTheme]) skyTheme = 'auto';

function updateSky() {
  const theme = SKY_THEMES[skyTheme];
  let pos, pal;
  if (theme.pal) {
    // ธีมคงที่: ดวงอาทิตย์อยู่ตามทิศที่กำหนดเทียบกับกล้อง
    pal = theme.pal;
    pos = theme.sun ? { bearing: (map.getBearing() + theme.sun.bearingFromCamera + 360) % 360, altitude: theme.sun.altitude } : { bearing: 0, altitude: -20 };
  } else {
    const p = route.pointAt(state.distance);
    pos = sunPosition(clock(), p.lat, p.lng);
    pal = skyPalette(pos.altitude);
  }
  sun = { ...pos, pal, theme };
  if (map.setSky) {
    map.setSky({
      // ท้องฟ้าวาดด้วย CSS ด้านหลังแผนที่ (ไล่สีทั้งจอ ไม่มีรอยต่อ) — แผนที่ทำแค่หมอกที่ขอบฟ้า
      'sky-color': 'rgba(0,0,0,0)',
      'horizon-color': 'rgba(0,0,0,0)',
      'fog-color': pal.fog || pal.horizon,
      'sky-horizon-blend': 0,
      'horizon-fog-blend': 1,
      'fog-ground-blend': 0.8, // หมอกเฉพาะที่ไกลๆ
      'atmosphere-blend': 0,
    });
  }
  if (map.getLayer('night-tint')) map.setPaintProperty('night-tint', 'fill-opacity', pal.night * 0.55);
  trainLayer.setLighting(pal, pos.bearing, pos.altitude);
  const root = document.documentElement.style;
  root.setProperty('--sky', pal.sky);
  root.setProperty('--sky-mid', pal.skyMid);
  root.setProperty('--horizon', pal.horizon);
  root.setProperty('--stars', pal.stars ? '1' : String(Math.max(0, pal.night - 0.6) * 2.5));
  root.setProperty('--sun-core', pal.sunCore || '#fffdf6');
  root.setProperty('--sun-glow', pal.sunGlow || pal.sunColor);
  document.body.dataset.sky = skyTheme;
}
function setSkyTheme(v) {
  skyTheme = SKY_THEMES[v] ? v : 'auto';
  try { localStorage.setItem('railverse.sky', skyTheme); } catch { /* โหมดส่วนตัว */ }
  if (map.isStyleLoaded()) updateSky();
}

// แสงดวงอาทิตย์บนจอ: คำนวณตำแหน่งจากทิศ/มุมสูงของดวงอาทิตย์เทียบกับมุมกล้อง
const VFOV = 36.87 * (Math.PI / 180); // มุมมองแนวตั้งของ MapLibre
function updateSunGlow() {
  const el = $('sun');
  if (!sun || !el.style) return;
  const w = map.getContainer().clientWidth, h = map.getContainer().clientHeight;
  const f = h / 2 / Math.tan(VFOV / 2);
  // ขอบฟ้าที่มองเห็นจริง (ขอบบนของพื้นแผนที่) วัดจากภาพทุก ~1 วินาทีใน TrainLayer
  const edge = trainLayer.edgeY;
  if (edge != null) document.documentElement.style.setProperty('--edge', `${Math.round(edge)}px`);
  const ahead = sun.theme?.sun?.ahead;
  const bearing = ahead ? map.getBearing() + sun.theme.sun.bearingFromCamera : sun.bearing;
  const rel = ((bearing - map.getBearing() + 540) % 360) - 180;
  const above = sun.altitude + 90 - map.getPitch(); // มุมเหนือกึ่งกลางจอ (องศา)
  const visible = sun.altitude > -2 && Math.abs(rel) < 75 && (ahead || above < 80);
  el.style.opacity = visible ? Math.min(1, (sun.altitude + 2) / 6) * (ahead ? 1 : 1 - sun.pal.night * 0.8) : 0;
  el.classList.toggle('big', !!sun.theme?.sun?.big);
  if (!visible) return;
  const x = w / 2 + f * Math.tan((rel * Math.PI) / 180);
  const yc = (h + (map.getPadding?.().top || 0)) / 2;
  // ธีมพระอาทิตย์ตก: วางดวงอาทิตย์ให้จมขอบฟ้าที่มองเห็นครึ่งหนึ่ง (พื้นแผนที่บังส่วนล่างไว้)
  const y = ahead && edge != null ? edge - 18 : yc - f * Math.tan((above * Math.PI) / 180);
  el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  el.style.setProperty('--sun', sun.pal.sunColor);
}

// ---------- โหมด GPS / จำลอง ----------
function setMode(mode) {
  if (mode === state.mode) return;
  if (mode === 'gps') {
    state.mode = 'gps';
    gps.start();
    if (!gps.active) state.mode = 'sim'; // เริ่มไม่ได้ (ไม่รองรับ/ไม่ใช่ https)
    else requestWakeLock();
  } else {
    gps.stop();
    // จำลองต่อจากตำแหน่งที่รถอยู่ตอนนี้
    sim.placeAt(state.distance, state.dir);
    state.mode = 'sim';
    releaseWakeLock();
  }
  updateStatus();
}

// ---------- ลูปหลัก ----------
let last = performance.now();
let hudTimer = 0;
let skyTimer = 0;
let terrainTimer = 0;
let prefetchTimer = 1.5;
const prefetch = new TilePrefetcher(route);
let terrain = null;
let rafId = null;

function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  let target, targetSpeed;
  if (state.mode === 'sim') {
    sim.update(dt);
    target = sim.distance;
    targetSpeed = sim.speed;
    state.dir = sim.dir;
  } else {
    gps.tick();
    const est = gps.estimate();
    if (est) {
      target = est.d;
      targetSpeed = est.speed;
      state.dir = gps.dir;
    } else {
      // ยังจับคู่กับรางไม่ได้ → รถไฟหยุดอยู่ที่เดิม ไม่ใช้ตำแหน่งที่ไม่ผ่านการตรวจสอบ
      target = state.distance;
      targetSpeed = 0;
    }
  }
  // ความเร็วที่เป้าหมายขยับจริง (รวมการเร่งเวลา) ใช้ให้สปริงตามทันโดยไม่หน่วง
  // โหมดจำลองเคลื่อนที่นุ่มนวลอยู่แล้ว ใช้ค่าตรงๆ / โหมด GPS ใช้สปริงให้รถไหลเข้าหาตำแหน่งใหม่อย่างนุ่มนวล
  const targetVel = state.prevTarget == null || dt === 0 ? 0 : (target - state.prevTarget) / dt;
  state.prevTarget = target;
  if (state.mode === 'sim') {
    anim.snap(target);
    state.distance = target;
  } else {
    state.distance = anim.update(target, targetVel, dt);
  }
  state.speed = targetSpeed;

  trainLayer.setState(state.distance, state.dir, state.speed);
  const focus = route.pointAt(state.distance - state.dir * trainLayer.trainLength * 0.25);
  const head = route.pointAt(state.distance);
  camera.update(focus, (head.bearing + (state.dir < 0 ? 180 : 0)) % 360, dt, head);
  map.triggerRepaint();
  updateSunGlow();
  quality.sample(dt);
  terrainTimer += dt;
  if (terrain && terrainTimer > 0.5) {
    terrainTimer = 0;
    terrain.update(state.distance);
  }
  prefetchTimer += dt;
  if (prefetchTimer > 1.5) {
    prefetchTimer = 0;
    prefetch.enabled = basemap !== 'map';
    const rate = Math.abs(state.speed) * (state.mode === 'sim' ? sim.multiplier : 1); // ม./วินาทีจริง
    prefetch.update(state.distance, state.dir, map.getZoom(), Math.min(30000, 6000 + rate * 40));
  }
  skyTimer += dt;
  if ((skyTimer > 10 || (SKY_THEMES[skyTheme].sun && skyTimer > 0.5)) && map.isStyleLoaded()) {
    skyTimer = 0;
    updateSky();
  }

  hudTimer += dt;
  if (hudTimer > 0.25) {
    hudTimer = 0;
    updateHud();
  }
}

function frame(now) {
  rafId = requestAnimationFrame(frame);
  try {
    tick(now);
  } catch (err) {
    showWarn(`ข้อผิดพลาด: ${err.message}`);
    console.error(err);
  }
}

// หยุดอนิเมชันเมื่อสลับไปแอปอื่น/ปิดจอ (ประหยัดแบต) แล้วเล่นต่อเมื่อกลับมา
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(rafId);
    rafId = null;
  } else {
    last = performance.now();
    state.prevTarget = null;
    if (!rafId) rafId = requestAnimationFrame(frame);
    if (state.mode === 'gps') requestWakeLock();
  }
});

// ---------- กันจอดับ ----------
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch { /* บางเบราว์เซอร์ไม่รองรับ */ }
}
function releaseWakeLock() {
  wakeLock?.release?.();
  wakeLock = null;
}

// ---------- หน้าจอข้อมูล ----------
function showWarn(text) {
  $('warn').textContent = text;
  $('warn').classList.toggle('hidden', !text);
}
const fmtKm = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} กม.` : `${Math.round(m)} ม.`);
function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '—';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h} ชม. ${m} นาที` : `${m} นาที`;
}

function setChip(id, text, tone) {
  const el = $(id);
  el.className = `chip ${tone}`;
  el.querySelector('span').textContent = text;
}

function updateStatus() {
  const live = state.mode === 'gps';
  if (!live) {
    setChip('chipMode', sim.paused ? 'SIMULATION PAUSED' : 'SIMULATION ACTIVE', sim.paused ? 'warn' : 'sim');
    $('chipMatch').classList.add('hidden');
  } else {
    const g = { searching: ['GPS SEARCHING', 'warn'], connected: ['GPS CONNECTED', 'ok'], lost: ['GPS LOST', 'bad'], off: ['GPS OFF', 'bad'] }[gps.status];
    setChip('chipMode', g[0], g[1]);
    $('chipMatch').classList.toggle('hidden', gps.match === MATCH.NONE);
    if (gps.match !== MATCH.NONE) setChip('chipMatch', gps.match === MATCH.MATCHED ? 'ROUTE MATCHED' : 'ROUTE UNMATCHED', gps.match === MATCH.MATCHED ? 'ok' : 'bad');
  }
  showWarn(live ? gps.message : gps.message && !gps.active ? gps.message : '');
  setTool('btnMode', live ? 'i-sim' : 'i-loc', live ? 'จำลอง' : 'GPS');
  $('btnMode').classList.toggle('live', live);
  for (const id of ['btnPause', 'btnSpeed', 'btnDir']) $(id).classList.toggle('hidden', live);
  setTool('btnPause', sim.paused ? 'i-play' : 'i-pause', sim.paused ? 'เล่นต่อ' : 'หยุด');
  $('btnPause').classList.toggle('on', sim.paused);
  setTool('btnSpeed', null, `x${sim.multiplier}`);
  setTool('btnCam', null, CAMERA_MODES[camera.mode].label);
  $('btnCam').classList.toggle('on', camera.mode === 'free');
  selectSegment('segView', basemap);
  selectSegment('segRoute', route.def.id);
  selectSegment('segSky', skyTheme);
  selectSegment('segCam', camera.mode);
  selectSegment('segQuality', quality.locked ? String(quality.level) : 'auto');
  selectSegment('segModel', modelId);
  selectSegment('segTrain', timetable.train?.id ?? '');
  selectSegment('segOffline', offlineLevel);
}

// ปุ่มแถบเครื่องมือ: เปลี่ยนไอคอน (SVG symbol) และคำอธิบาย
function setTool(id, icon, label) {
  const el = document.getElementById(id);
  if (!el) return;
  if (icon) el.querySelector('use')?.setAttribute('href', `#${icon}`);
  const l = el.querySelector('.lbl');
  if (l) l.textContent = label;
}
function selectSegment(id, value) {
  document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('sel', b.dataset.v === value));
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
  const dwelling = state.mode === 'sim' && sim.dwell > 0 && sim.atStation;
  $('nextLabel').textContent = dwelling ? 'จอดที่สถานี' : 'สถานีถัดไป';
  $('nextStation').textContent = dwelling ? sim.atStation.th : next.th;
  $('nextInfo').textContent = dwelling ? `ออกในอีก ${Math.ceil(sim.dwell)} วินาที` : `อีก ${fmtKm(toNext)} · ~${fmtTime(toNext / etaSpeed)}`;
  $('fromName').textContent = from.th;
  $('toName').textContent = to.th;
  $('progressText').textContent = `${Math.round(progress * 100)}%`;
  $('progressFill').style.width = `${(progress * 100).toFixed(1)}%`;
  const src = route.sourceAt(state.distance);
  $('trackSrc').textContent = { osm: 'รางจริง OSM', estimated: 'ช่วงนี้เป็นเส้นประมาณ', demo: 'เส้นทางจำลอง' }[src];
  $('trackSrc').className = `src ${src}`;
  updateTripFeatures(v);
  renderTimeline();
}

// เตือนสถานี / ตารางเวลา / จุดน่าสนใจ / บันทึกทริป — เรียกทุก 0.25 วินาทีพร้อมกล่องข้อมูล
let elevTimer = 0;
function updateTripFeatures(v) {
  const rate = v * (state.mode === 'sim' ? (sim.paused ? 0 : sim.multiplier) : 1); // ม./วินาที ตามเวลาจริง
  const chips = [];
  const di = dest.update(state.distance, state.dir, rate);
  if (di) {
    chips.push(di.ahead < -300
      ? `<span class="chip2 dest">🔔 ผ่าน${di.station.th}แล้ว</span>`
      : `<span class="chip2 dest">🔔 ${di.station.th} · ${fmtKm(Math.max(0, di.ahead))}${Number.isFinite(di.eta) ? ` · ~${fmtDur(di.eta)}` : ''}</span>`);
  }
  if (timetable.train) {
    if (state.mode === 'gps') {
      const late = timetable.delay(state.distance, clock());
      if (late != null) {
        const m = Math.round(late);
        chips.push(Math.abs(m) <= 2
          ? `<span class="chip2 early">🕒 ${timetable.train.name} · ตรงเวลา</span>`
          : `<span class="chip2 ${m > 0 ? 'late' : 'early'}">🕒 ${timetable.train.name} · ${m > 0 ? 'ช้า' : 'เร็ว'} ${fmtDur(Math.abs(m) * 60)}</span>`);
      }
    } else {
      chips.push(`<span class="chip2">🕒 ${timetable.train.name} · เปิด GPS เพื่อเทียบเวลา</span>`);
    }
  }
  const box = document.getElementById('tripChips');
  if (box) {
    const html = chips.join('');
    if (box.innerHTML !== html) box.innerHTML = html;
    box.hidden = !chips.length;
  }
  pois.update(state.distance, state.dir);
  if (rate > 0.5) triplog.update(state.distance, state.dir, v, state.mode, Date.now());
  elevTimer += 0.25;
  if ($('hud').classList.contains('open') && elevTimer >= 1) {
    elevTimer = 0;
    elev.render(document.getElementById('elev'), state.distance, state.dir, route.stations);
  }
}

// ---------- ปุ่ม ----------
$('btnMode').onclick = () => setMode(state.mode === 'gps' ? 'sim' : 'gps');
$('btnCam').onclick = () => {
  camera.next();
  updateStatus();
};
$('btnPause').onclick = () => {
  sim.paused = !sim.paused;
  updateStatus();
};
$('btnSpeed').onclick = () => {
  sim.multiplier = SIM_SPEEDS[(SIM_SPEEDS.indexOf(sim.multiplier) + 1) % SIM_SPEEDS.length];
  updateStatus();
};
$('btnDir').onclick = () => sim.reverse();

// ---------- แผ่นตั้งค่า ----------
function openSettings(show) {
  if (show) $('hud').classList.remove('open'); // เก็บรายชื่อสถานีก่อนเปิดตั้งค่า
  if (show) { triplog.save(); renderTrips(); updateOfflineUI(); unlockAudio(); }
  $('settings').classList.toggle('show', show);
  $('scrim').classList.toggle('show', show);
  $('settings').setAttribute?.('aria-hidden', show ? 'false' : 'true');
}
$('btnSettings').onclick = () => openSettings(true);
$('btnSettingsClose').onclick = () => openSettings(false);
$('scrim').onclick = () => openSettings(false);
function onSegment(id, fn) {
  document.querySelectorAll(`#${id} button`).forEach((b) => { b.onclick = () => { fn(b.dataset.v); updateStatus(); }; });
}
onSegment('segView', (v) => {
  basemap = v;
  setBasemapMode(map, basemap);
  try { localStorage.setItem('railverse.view2', basemap); } catch { /* โหมดส่วนตัว */ }
});
onSegment('segCam', (v) => camera.setMode(v));
onSegment('segSky', (v) => setSkyTheme(v));
// ปุ่มเลือกเส้นทาง (สร้างจากรายการเส้นทาง)
{
  const seg = document.getElementById('segRoute');
  if (seg) {
    seg.innerHTML = ROUTES.map((r) => `<button data-v="${r.id}">${r.short || r.name}</button>`).join('');
    onSegment('segRoute', (v) => { if (v !== route.def.id) switchRoute(v, { gpsOn: state.mode === 'gps' }); });
  }
}
// รุ่นรถไฟ
{
  const seg = document.getElementById('segModel');
  if (seg) {
    seg.innerHTML = Object.entries(TRAIN_MODELS).map(([id, m]) => `<button data-v="${id}">${m.short || m.name}</button>`).join('');
    onSegment('segModel', (v) => {
      modelId = v;
      trainLayer.setModel(v);
      try { localStorage.setItem('railverse.model', v); } catch { /* โหมดส่วนตัว */ }
    });
  }
}
// ขบวนรถตามตารางเวลา
{
  const seg = document.getElementById('segTrain');
  if (seg) {
    seg.innerHTML = '<button data-v="">ไม่ใช้</button>' + timetable.trains.map((t) => `<button data-v="${t.id}">${t.id}</button>`).join('');
    if (!timetable.trains.length) seg.innerHTML = '<button data-v="" disabled>ยังไม่มีตารางของสายนี้</button>';
    onSegment('segTrain', (v) => { timetable.select(v || null); timelineKey = ''; updateHud(); });
  }
}
// แผนที่ออฟไลน์ทั้งสาย
let offlineLevel = 'light';
function updateOfflineUI() {
  const btn = document.getElementById('btnOffline');
  if (!btn) return;
  const est = offline.estimate(offlineLevel);
  $('offlineVal').textContent = offline.info ? `✓ โหลดแล้ว ${offline.info.tiles.toLocaleString()} แผ่น` : '';
  if (offline.running) return;
  btn.classList.toggle('danger', false);
  btn.textContent = offline.info && offline.info.level === offlineLevel
    ? 'ลบแผนที่ที่โหลดไว้'
    : `ดาวน์โหลดแผนที่ทั้งสาย (~${est.mb} MB)`;
  btn.classList.toggle('danger', !!(offline.info && offline.info.level === offlineLevel));
  $('offlineNote').textContent = `${route.def.short}: ภาพดาวเทียม ${est.tiles.toLocaleString()} แผ่น · ควรใช้ Wi-Fi และเปิดแอปค้างไว้จนเสร็จ`;
}
onSegment('segOffline', (v) => { offlineLevel = v; updateOfflineUI(); });
document.getElementById('btnOffline')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnOffline');
  if (offline.running) { offline.cancel(); return; }
  if (offline.info && offline.info.level === offlineLevel) {
    await offline.remove();
    toast('ลบแผนที่ออฟไลน์ของสายนี้แล้ว', 3000);
    updateOfflineUI();
    return;
  }
  const bar = document.getElementById('dlBar');
  bar.hidden = false;
  btn.textContent = 'กำลังดาวน์โหลด… (แตะเพื่อหยุด)';
  const r = await offline.download(offlineLevel, (done, total) => {
    $('dlFill').style.width = `${((done / total) * 100).toFixed(1)}%`;
    btn.textContent = `กำลังดาวน์โหลด ${Math.round((done / total) * 100)}% (แตะเพื่อหยุด)`;
  });
  bar.hidden = true;
  toast(r.aborted ? 'หยุดดาวน์โหลดแล้ว — ส่วนที่โหลดไว้ยังใช้ได้' : `✓ โหลดแผนที่${route.def.short}เสร็จแล้ว${r.failed ? ` (ขาด ${r.failed} แผ่น)` : ''} ใช้ได้แม้ไม่มีสัญญาณ`, 5000);
  updateOfflineUI();
});
// ประวัติทริป
function renderTrips() {
  const ul = document.getElementById('tripList');
  if (!ul) return;
  const list = TripLog.list();
  if (!list.length) { ul.innerHTML = '<li class="empty">ยังไม่มีทริป — เปิด GPS ขณะนั่งรถไฟ หรือปล่อยโหมดจำลองวิ่งสักพัก</li>'; return; }
  ul.innerHTML = list.slice(0, 8).map((t) => `<li data-id="${t.id}">
      <div class="t-main"><div class="t-title">${t.from} → ${t.to}</div>
      <div class="t-sub">${new Date(t.start).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })} · ${t.km.toFixed(t.km < 100 ? 1 : 0)} กม. · ${fmtDur((t.end - t.start) / 1000)} · สูงสุด ${t.maxKmh} กม./ชม.${t.mode === 'gps' ? ' · GPS' : ' · จำลอง'}</div></div>
      <button data-act="share">แชร์</button><button data-act="del" aria-label="ลบ">✕</button></li>`).join('');
}
document.getElementById('tripList')?.addEventListener('click', async (e) => {
  const b = e.target.closest?.('button');
  const id = b?.closest('li')?.dataset.id;
  if (!id) return;
  const trip = TripLog.list().find((t) => t.id === id);
  if (b.dataset.act === 'del') { TripLog.remove(id); renderTrips(); return; }
  if (!trip) return;
  const r = trip.route === route.def.id ? route : new Route(ROUTES.find((x) => x.id === trip.route) || route.def);
  b.textContent = '…';
  try { await shareTrip(trip, r); } finally { b.textContent = 'แชร์'; }
});
addEventListener('pagehide', () => triplog.save());
document.addEventListener('visibilitychange', () => { if (document.hidden) triplog.save(); });
onSegment('segQuality', (v) => {
  quality.locked = v !== 'auto';
  if (quality.locked) quality.level = +v;
  quality.apply();
});

// แถบ Liquid Glass: ใส ↔ ทึบ (เหมือนใน Settings → Appearance ของ iOS 27)
const glass = $('glassSlider');
function applyGlass(v) {
  document.documentElement.style.setProperty('--tint', (v / 100).toFixed(2));
  $('glassVal').textContent = v <= 25 ? 'แก้วใส' : v > 70 ? 'ทึบ' : 'กลาง';
}
try { glass.value = localStorage.getItem('railverse.glass2') ?? glass.value; } catch { /* โหมดส่วนตัว */ }
applyGlass(+glass.value || 20);
glass.oninput = () => {
  applyGlass(+glass.value);
  try { localStorage.setItem('railverse.glass2', glass.value); } catch { /* โหมดส่วนตัว */ }
};

// ---------- การ์ดการเดินทาง: แตะที่ขีดด้านบนหรือชื่อสถานีเพื่อดูทุกสถานี ----------
function toggleSheet() {
  $('hud').classList.toggle('open');
  timelineNext = null;
  renderTimeline();
  elevTimer = 1;
  if ($('hud').classList.contains('open')) elev.render(document.getElementById('elev'), state.distance, state.dir, route.stations);
  bounce(document.getElementById('hud'));
}
document.querySelector('.next')?.addEventListener('click', () => {
  if (Math.abs(+($('hud').dataset?.moved || 0)) < 6) toggleSheet(); // ไม่นับถ้าเป็นการลาก
});
// ติดตั้งเป็นแอป
function updateInstallButton() {
  const st = installState();
  const b = document.getElementById('btnInstall');
  if (!b) return;
  b.textContent = st === 'installed' ? '✓ ติดตั้งเป็นแอปแล้ว' : st === 'ready' ? 'ติดตั้งเป็นแอปบนหน้าจอโฮม' : 'วิธีติดตั้งเป็นแอป';
  b.disabled = st === 'installed';
}
try {
  initInstall({ onChange: updateInstallButton });
  updateInstallButton();
  const b = document.getElementById('btnInstall');
  if (b) b.onclick = () => { openSettings(false); install().then(updateInstallButton); };
} catch (e) { console.warn(e); }

// แอนิเมชัน Liquid Glass (แตะที่ขีดด้านบนการ์ดจัดการใน ui.js)
try { initUI({ mapEl: map.getCanvasContainer(), onToggleSheet: toggleSheet }); } catch (e) { console.warn(e); }

let timelineKey = '';
function renderTimeline() {
  const el = document.getElementById('timeline');
  if (!el || !$('hud').classList.contains('open')) return;
  const list = state.dir > 0 ? route.stations : [...route.stations].reverse();
  const next = route.nextStation(state.distance, state.dir);
  const v = state.speed > 3 ? state.speed : route.def.cruiseKmh / 3.6;
  const now = clock();
  const late = state.mode === 'gps' && timetable.train ? timetable.delay(state.distance, now) : null;
  const rows = list.map((s) => {
    const ahead = (s.d - state.distance) * state.dir;
    const passed = ahead < -30;
    let meta = '';
    const sched = timetable.train?.times[s.en];
    if (!passed) {
      const eta = new Date(now.getTime() + (Math.max(0, ahead) / v) * 1000);
      meta = `${fmtKm(Math.max(0, ahead))} · ${eta.getHours().toString().padStart(2, '0')}:${eta.getMinutes().toString().padStart(2, '0')}`;
      if (sched && late != null) {
        const exp = toMinutes(sched) + late;
        meta = `${fmtKm(Math.max(0, ahead))} · ตาราง ${sched} → <span class="${late > 2 ? 'late' : 'early'}">${hhmm(exp)}</span>`;
      } else if (sched) meta = `${fmtKm(Math.max(0, ahead))} · ตาราง ${sched}`;
    } else if (sched) meta = `ตาราง ${sched}`;
    const cls = [passed ? 'passed' : s === next ? 'next' : '', dest.dest === s ? 'dest' : ''].join(' ').trim();
    return { cls, name: s.th, meta, en: s.en };
  });
  const key = JSON.stringify(rows);
  if (key === timelineKey) return; // ไม่เปลี่ยน = ไม่ต้องวาดใหม่
  timelineKey = key;
  el.innerHTML = rows.map((r) => `<li class="${r.cls}" data-en="${r.en}"><span class="dot"></span><span class="name">${r.name} <span class="bell">🔔</span></span><span class="meta">${r.meta}</span></li>`).join('');
  // เลื่อนไปที่สถานีถัดไปเฉพาะตอนเปิดการ์ดหรือเมื่อสถานีถัดไปเปลี่ยน (ไม่แย่งการเลื่อนของผู้ใช้)
  if (next !== timelineNext) {
    timelineNext = next;
    const li = el.querySelector('.next');
    if (li) el.scrollTop = li.offsetTop - el.clientHeight / 2;
  }
}
let timelineNext = null;
const toMinutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
// แตะสถานีในรายการ = ตั้ง/ยกเลิกการเตือนก่อนถึง
document.getElementById('timeline')?.addEventListener('click', (e) => {
  const li = e.target.closest?.('li[data-en]');
  if (!li) return;
  dest.toggle(li.dataset.en);
  timelineKey = '';
  renderTimeline();
  updateHud();
});
setTimeout(() => $('hint').classList.add('fade'), 6000);

updateStatus();
updateHud();
if (params.get('mode') === 'gps') setMode('gps');
rafId = requestAnimationFrame(frame);

// สำหรับทดสอบผ่านคอนโซล
window.railverse = { dest, timetable, pois, elev, triplog, offline, VERSION, state, route, map, sim, gps, camera, trainLayer, quality, getSun: () => sun, getTerrain: () => terrain };
