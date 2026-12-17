// RAILVERSE service worker — ทำให้ติดตั้งเป็นแอป เปิดได้แม้ไม่มีเน็ต และเก็บแผนที่ช่วงที่เคยผ่าน
//   หน้าเว็บ (index.html)        : ใช้จากเน็ตก่อน ถ้าไม่มีเน็ตใช้ฉบับที่เก็บไว้
//   ไฟล์ของแอป (js/css/ข้อมูลราง) : ใช้ฉบับที่เก็บไว้ทันที แล้วอัปเดตเบื้องหลัง (ไฟล์มีเลขเวอร์ชันใน URL)
//   ไลบรารีจาก CDN               : เก็บถาวร (URL มีเลขเวอร์ชันแน่นอน)
//   ภาพแผนที่/ดาวเทียม/ความสูง    : เก็บไว้ใช้ซ้ำ จำกัดจำนวน (ลบอันเก่าสุดก่อน) — ช่วยตอนรถไฟวิ่งผ่านจุดที่ไม่มีสัญญาณ
const VERSION = 'rv-0.14.1';
const SHELL = `${VERSION}-shell`;
const ASSETS = `${VERSION}-assets`;
const TILES = 'rv-tiles'; // แผนที่ไม่ผูกกับเวอร์ชันแอป
const MAX_TILES = 4000;

const PRECACHE = ['./', 'index.html', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
const TILE_HOSTS = ['server.arcgisonline.com', 'tiles.openfreemap.org', 's3.amazonaws.com', 'basemaps.cartocdn.com', 'tiles.basemaps.cartocdn.com'];
const CDN_HOSTS = ['cdn.jsdelivr.net'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('rv-') && k !== TILES && !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

let tileWrites = 0;
async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

async function networkFirst(req, cacheName) {
  const c = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch {
    return (await c.match(req, { ignoreSearch: true })) || (await c.match('index.html')) || Response.error();
  }
}

async function cacheFirst(req, cacheName, { trim = false } = {}) {
  const c = await caches.open(cacheName);
  // ค้นทุกแคช รวมแผนที่ที่ดาวน์โหลดไว้ทั้งสาย (railverse-offline-<สาย>)
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    c.put(req, res.clone());
    if (trim && ++tileWrites % 200 === 0) trimTiles();
  }
  return res;
}

async function staleWhileRevalidate(req, cacheName) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  const update = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
  return hit || update;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL));
  if (url.origin === location.origin) return e.respondWith(staleWhileRevalidate(req, ASSETS));
  if (CDN_HOSTS.includes(url.hostname)) return e.respondWith(cacheFirst(req, ASSETS));
  if (TILE_HOSTS.includes(url.hostname)) {
    // สไตล์/ฟอนต์/ไอคอนของแผนที่อัปเดตได้ → ใช้ฉบับเก็บไว้แล้วอัปเดตเบื้องหลัง; ภาพแผนที่ → เก็บถาวร
    if (/\.(json)$|\/styles\/|\/fonts\/|sprite/.test(url.pathname)) return e.respondWith(staleWhileRevalidate(req, TILES));
    return e.respondWith(cacheFirst(req, TILES, { trim: true }));
  }
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
