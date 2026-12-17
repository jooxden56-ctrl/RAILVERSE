// แผนที่ฐานแบบสมจริง: ภาพถ่ายดาวเทียม + ภูมิประเทศ 3 มิติ (ความสูงจริง) + เงาภูเขา
//
//   satellite: ภาพดาวเทียม Esri World Imagery + ชื่อถนน/สถานที่จากแผนที่เวกเตอร์ทับด้านบน (แบบ hybrid)
//   map:       แผนที่เวกเตอร์ OpenFreeMap เดิม + เงาภูเขา (hillshade)
//   ทั้งสองแบบใช้ภูมิประเทศ 3 มิติจาก AWS Terrain Tiles (ข้อมูลความสูงแบบ terrarium)

const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const TERRAIN_EXAGGERATION = 1.0; // ความสูงจริง (ถ้าขยาย พื้นที่ราบจะเป็นลอนจากค่าแกว่งของข้อมูล)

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

// สลับแบบแผนที่: 'satellite' | 'map'
export function setBasemapMode(map, mode) {
  const sat = mode === 'satellite';
  vis(map, 'satellite', sat);
  vis(map, 'hillshade', !sat);
  for (const { id, type, lineOpacity } of baseLayers) {
    if (type === 'fill-extrusion') { vis(map, id, false); continue; } // ตึก 3D บังรถไฟ
    if (type === 'background' || type === 'fill') vis(map, id, !sat); // พื้นสีของแผนที่ → ซ่อนเมื่อดูดาวเทียม
    if (type === 'line') {
      // ถนน/เส้นต่างๆ ทับภาพดาวเทียมแบบจางๆ
      try { map.setPaintProperty(id, 'line-opacity', sat ? 0.35 : lineOpacity); } catch { /* บางเลเยอร์ใช้ expression ที่แก้ไม่ได้ */ }
    }
  }
}
