// แผนที่ฐานแบบสมจริง: ภาพถ่ายดาวเทียม + ภูมิประเทศ 3 มิติ (ความสูงจริง) + เงาภูเขา
//
//   satellite: ภาพดาวเทียม Esri World Imagery + ชื่อถนน/สถานที่จากแผนที่เวกเตอร์ทับด้านบน (แบบ hybrid)
//   map:       แผนที่เวกเตอร์ OpenFreeMap เดิม + เงาภูเขา (hillshade)
//   ทั้งสองแบบใช้ภูมิประเทศ 3 มิติจาก AWS Terrain Tiles (ข้อมูลความสูงแบบ terrarium)

const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const TERRAIN_EXAGGERATION = 0.1; // เริ่มแบน แล้ว AdaptiveTerrain จะปรับตามพื้นที่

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
    maxzoom: 19,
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
  map.addLayer({
    id: 'satellite', type: 'raster', source: 'satellite',
    paint: { 'raster-fade-duration': 0, 'raster-saturation': 0.05, 'raster-contrast': 0.05 },
  }, afterBackground);
  map.addLayer({
    id: 'hillshade', type: 'hillshade', source: 'hillshade-dem',
    paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#3d3a33', 'hillshade-highlight-color': '#ffffff' },
  }, afterBackground);

  map.setTerrain({ source: 'terrain-dem', exaggeration: TERRAIN_EXAGGERATION });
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
  vis(map, 'hillshade', !sat);
  for (const { id, type, lineOpacity } of baseLayers) {
    if (type === 'fill-extrusion') { vis(map, id, false); continue; } // ตึก 3D บังรถไฟ
    if (type === 'background' || type === 'fill') vis(map, id, !sat); // พื้นสีของแผนที่ → ซ่อนเมื่อดูภาพดาวเทียม
    if (type === 'line') {
      const o = mode === 'map' ? lineOpacity : mode === 'hybrid' ? 0.85 : 0.3;
      try { map.setPaintProperty(id, 'line-opacity', o); } catch { /* บางเลเยอร์ใช้ expression ที่แก้ไม่ได้ */ }
    }
  }
}

// ---------- ความสูงภูมิประเทศแบบปรับตามพื้นที่ ----------
// ข้อมูลความสูง (SRTM) นับความสูงของตึกและต้นไม้รวมด้วย → ที่ราบภาคกลางกลายเป็นเนินหลอก
// จึงวัด "ความต่างสูงต่ำ" ของพื้นตามแนวรางรอบรถไฟ ±6 กม.:
//   ที่ราบ (ต่างกัน < 40 ม.)  → กดภูมิประเทศให้แบนเกือบสนิท
//   ภูเขา (ต่างกัน > 150 ม.) → ความสูงจริงเต็มที่
export class AdaptiveTerrain {
  constructor(map, route, { onChange } = {}) {
    this.map = map;
    this.route = route;
    this.onChange = onChange || (() => {});
    this.exaggeration = TERRAIN_EXAGGERATION;
    this.lastChange = 0;
  }

  update(distance) {
    if (!this.map.getTerrain?.()) return;
    const ex = this.exaggeration;
    const heights = [];
    for (let d = distance - 6000; d <= distance + 6000; d += 400) {
      const p = this.route.pointAt(d);
      const e = this.map.queryTerrainElevation([p.lng, p.lat]);
      if (e != null) heights.push(e / Math.max(ex, 0.01)); // แปลงกลับเป็นความสูงจริง
    }
    if (heights.length < 10) return; // ข้อมูลยังโหลดไม่พอ
    // ตัดค่าสุดโต่ง 10% ด้านบน/ล่าง (ตึกสูง/บ่อ)
    heights.sort((a, b) => a - b);
    const cut = Math.floor(heights.length * 0.1);
    const relief = heights[heights.length - 1 - cut] - heights[cut];
    const t = Math.max(0, Math.min(1, (relief - 40) / 110));
    const target = Math.round((0.08 + 0.92 * t) * 10) / 10 || 0.1;
    const now = performance.now();
    if (Math.abs(target - ex) >= 0.1 && now - this.lastChange > 2500) {
      // ค่อยๆ ปรับทีละขั้น เพื่อไม่ให้ภูเขาโผล่/ยุบทันที
      const step = Math.sign(target - ex) * Math.min(0.3, Math.abs(target - ex));
      this.exaggeration = Math.round((ex + step) * 10) / 10;
      this.map.setTerrain({ source: 'terrain-dem', exaggeration: this.exaggeration });
      this.lastChange = now;
      this.onChange(this.exaggeration);
    }
  }
}
