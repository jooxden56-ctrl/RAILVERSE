// แผนที่ฐานแบบสมจริง: ภาพถ่ายดาวเทียม + ภูมิประเทศ 3 มิติ (ความสูงจริง) + เงาภูเขา
//
//   satellite: ภาพดาวเทียม Esri World Imagery + ชื่อถนน/สถานที่จากแผนที่เวกเตอร์ทับด้านบน (แบบ hybrid)
//   map:       แผนที่เวกเตอร์ OpenFreeMap เดิม + เงาภูเขา (hillshade)
//   ทั้งสองแบบใช้ภูมิประเทศ 3 มิติจาก AWS Terrain Tiles (ข้อมูลความสูงแบบ terrarium)

// blankTile=false: ถ้าพื้นที่นั้นไม่มีภาพละเอียด ให้ตอบ 404 แทนภาพเทา "Map data not yet available"
// แผนที่จะขยายภาพระดับที่หยาบกว่ามาแสดงแทน (ต่างจังหวัดหลายจุดมีภาพถึงแค่ซูม 17)
export const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false';
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

let baseLayers = []; // เลเยอร์ของสไตล์แผนที่เดิม (ไม่รวมของเรา) พร้อมค่าความทึบเดิมของเส้น

export function setupBasemap(map) {
  baseLayers = map.getStyle().layers.map((l) => ({
    id: l.id,
    type: l.type,
    lineOpacity: l.type === 'line' ? map.getPaintProperty(l.id, 'line-opacity') : undefined,
  }));
  const first = baseLayers[0]?.id;

  map.addSource('satellite', {
    type: 'raster',
    tiles: [SAT_TILES],
    tileSize: 256,
    maxzoom: 18, // ต่างจังหวัดส่วนใหญ่มีภาพถึงซูม 18 เท่านั้น — ซูมเกินนี้ขยายภาพ 18 แทน (ไม่ขึ้นแผ่นเทา)
    attribution: 'ภาพดาวเทียม © Esri, Maxar, Earthstar Geographics',
  });
  // แหล่งความสูงแยกสำหรับภูมิประเทศและเงาภูเขา (MapLibre แนะนำให้แยกกัน)
  const dem = {
    type: 'raster-dem',
    tiles: [DEM_TILES],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 15,
    attribution: 'ความสูง: Mapzen / AWS Terrain Tiles',
  };
  map.addSource('terrain-dem', dem);
  map.addSource('hillshade-dem', { ...dem });

  // ภาพดาวเทียมอยู่ล่างสุด ต่อจากพื้นหลัง
  const afterBackground = baseLayers.find((l) => l.type !== 'background')?.id || first;
  // พื้นสีดิน ใต้ภาพดาวเทียม: ถ้าภาพยังโหลดไม่ทันจะเห็นเป็นพื้นดินแทนช่องฟ้าโหว่
  map.addLayer({ id: 'ground', type: 'background', paint: { 'background-color': '#59634a' } }, afterBackground);
  map.addLayer({
    id: 'satellite', type: 'raster', source: 'satellite',
    paint: { 'raster-fade-duration': 0, 'raster-saturation': 0.05, 'raster-contrast': 0.05 },
  }, afterBackground);
  map.addLayer({
    id: 'hillshade', type: 'hillshade', source: 'hillshade-dem',
    paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#3d3a33', 'hillshade-highlight-color': '#ffffff' },
  }, afterBackground);

  // ภูมิประเทศ 3 มิติจะถูกเปิด/ปิดตามเขตภูเขาโดย AdaptiveTerrain
}

const vis = (map, id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');

// แบบแผนที่:
//   hybrid    ภาพดาวเทียม + ถนน/ชื่อสถานที่ของแผนที่เดิมชัดเจน (ค่าเริ่มต้น)
//   map       แผนที่เดิม (OpenFreeMap) + เงาภูเขา
//   satellite ภาพดาวเทียมล้วน มีแค่ชื่อสถานที่และถนนจางๆ
export const BASEMAP_MODES = {
  hybrid: { icon: '🔀', label: 'ผสม' },
  map: { icon: '🗺', label: 'แผนที่' },
  satellite: { icon: '🛰', label: 'ดาวเทียม' },
};
export const BASEMAP_ORDER = ['hybrid', 'map', 'satellite'];

export function setBasemapMode(map, mode) {
  const sat = mode !== 'map';
  vis(map, 'satellite', sat);
  vis(map, 'ground', sat);
  vis(map, 'hillshade', !sat);
  for (const { id, type, lineOpacity } of baseLayers) {
    if (type === 'fill-extrusion') { vis(map, id, false); continue; } // ตึก 3D บังรถไฟ
    if (type === 'background' || type === 'fill') vis(map, id, !sat); // พื้นสีของแผนที่ → ซ่อนเมื่อดูภาพดาวเทียม
    if (type === 'symbol' && /shield|poi|housenum|oneway/i.test(id)) vis(map, id, mode === 'map');
    if (type === 'line') {
      const o = mode === 'map' ? lineOpacity : mode === 'hybrid' ? 0.85 : 0.3;
      try { map.setPaintProperty(id, 'line-opacity', o); } catch { /* บางเลเยอร์ใช้ expression ที่แก้ไม่ได้ */ }
    }
  }
}

// ---------- ภูมิประเทศ 3 มิติเฉพาะเขตภูเขา ----------
// ภูมิประเทศ 3 มิติหนักมาก (แผนที่ต้องวาดทุกชั้นลงพื้นผิว 3 มิติใหม่) และข้อมูลความสูงในที่ราบ
// มีเนินหลอกจากตึก/ต้นไม้ จึง "ปิด" ในที่ราบ และเปิดเฉพาะ route.def.terrainZones
// ความสูงจะค่อยๆ เพิ่ม/ลดภายใน RAMP_M ม. จากขอบเขต
const RAMP_M = 8000;
export class AdaptiveTerrain {
  constructor(map, route, { onChange } = {}) {
    this.map = map;
    this.route = route;
    this.onChange = onChange || (() => {});
    this.exaggeration = 0; // 0 = ปิด
    this.lastChange = -1e9;
    this.enabled = true; // ผู้ใช้/ระบบคุณภาพปิดได้
  }

  targetAt(d) {
    if (!this.enabled) return 0;
    let t = 0;
    for (const [a, b] of this.route.def.terrainZones || []) {
      // เริ่มค่อยๆ สูงขึ้นก่อนเข้าเขต RAMP_M ม. และค่อยๆ แบนลงหลังออกจากเขต
      t = Math.max(t, Math.min(1, Math.max(0, (d - (a - RAMP_M)) / RAMP_M), Math.max(0, (b + RAMP_M - d) / RAMP_M)));
    }
    return Math.max(0, Math.round(t * 10) / 10);
  }

  update(distance, force = false) {
    const target = this.targetAt(distance);
    if (target === this.exaggeration) return;
    const now = performance.now();
    if (!force && now - this.lastChange < 1500) return;
    // ปรับทีละขั้นไม่เกิน 0.2 ให้ภูเขาค่อยๆ โผล่
    const step = force ? target - this.exaggeration : Math.sign(target - this.exaggeration) * Math.min(0.2, Math.abs(target - this.exaggeration));
    this.exaggeration = Math.round((this.exaggeration + step) * 10) / 10;
    if (this.exaggeration < 0.15) {
      this.exaggeration = target < 0.15 ? 0 : 0.2;
    }
    this.map.setTerrain(this.exaggeration > 0 ? { source: 'terrain-dem', exaggeration: this.exaggeration } : null);
    this.lastChange = now;
    this.onChange(this.exaggeration);
  }
}

// โหลดภาพดาวเทียมล่วงหน้าตามรางข้างหน้า → แผนที่ไม่เป็นรูโหว่ตอนรถวิ่งเร็ว
// (ภาพที่โหลดไว้ถูกเก็บในเครื่องโดย service worker ด้วย ใช้ได้ตอนสัญญาณหาย)
const tileXY = (lng, lat, z) => {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
};

export class TilePrefetcher {
  constructor(route) {
    this.route = route;
    this.seen = new Set();
    this.queue = [];
    this.active = 0;
    this.enabled = true;
  }

  // d = ตำแหน่งปัจจุบัน, dir = ทิศ, zoom = ซูมของกล้อง, ahead = ระยะที่จะโหลดล่วงหน้า (ม.)
  update(d, dir, zoom, ahead = 6000) {
    if (!this.enabled) return;
    const base = Math.min(18, Math.floor(zoom) + 1);
    const want = [];
    for (let r = -300; r <= ahead; r += r < 1500 ? 120 : 300) {
      const p = this.route.pointAt(d + dir * r);
      const z = Math.max(base - 5, Math.round(base - Math.max(0, Math.log2(Math.max(r, 1) / 350))));
      const [x, y] = tileXY(p.lng, p.lat, z);
      const spread = z >= base - 1 ? 1 : 2; // ไกลออกไปมองเห็นกว้างขึ้น
      for (let dx = -spread; dx <= spread; dx++) for (let dy = -spread; dy <= spread; dy++) {
        const url = SAT_TILES.replace('{z}', z).replace('{y}', y + dy).replace('{x}', x + dx);
        if (!this.seen.has(url)) { this.seen.add(url); want.push(url); }
      }
    }
    if (this.seen.size > 20000) this.seen.clear();
    this.queue.push(...want);
    this.pump();
  }

  pump() {
    while (this.active < 6 && this.queue.length) {
      const url = this.queue.shift();
      this.active++;
      fetch(url, { mode: 'cors', credentials: 'omit' })
        .catch(() => this.seen.delete(url))
        .finally(() => { this.active--; this.pump(); });
    }
  }
}
