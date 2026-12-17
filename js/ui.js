// แอนิเมชันและการโต้ตอบแบบ Liquid Glass
//   - ประกายแสงบนแก้วเลื่อนตามนิ้ว
//   - เลนส์แก้วในแถบเครื่องมือไหลตามนิ้ว (ลากผ่านหลายปุ่มได้ ปล่อยที่ปุ่มไหนเลือกปุ่มนั้น)
//   - ลากแผนที่ → UI หดตัวหลบ แล้วเด้งกลับ
//   - ลากการ์ดขึ้น/ลงด้วยนิ้ว มีแรงยืดแบบยาง
//   - ปุ่มแบ่งช่องมีแก้วเลื่อนตามตัวเลือก, ไอคอน/ข้อความเปลี่ยนแบบมีแอนิเมชัน
// ใช้เฉพาะ transform/opacity เพื่อไม่ให้หน่วงแผนที่

const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function restart(el, cls) {
  if (!el || reduceMotion) return;
  el.classList.remove(cls);
  void el.offsetWidth; // บังคับให้แอนิเมชันเริ่มใหม่
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

// ---------- ประกายแสงตามนิ้ว ----------
function glassHighlight() {
  const move = (e) => {
    const g = e.target.closest?.('.glass');
    if (!g) return;
    const r = g.getBoundingClientRect();
    g.style.setProperty('--lx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
    g.style.setProperty('--ly', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
  };
  document.addEventListener('pointerdown', move, { passive: true });
  document.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'mouse') move(e); }, { passive: true });
  // ปุ่มกระจกเด้งแบบเจลลี่เมื่อปล่อยนิ้ว
  document.addEventListener('pointerup', (e) => {
    const b = e.target.closest?.('.glass.round, .status-pill');
    if (b) restart(b, 'jelly');
  });
}

// ---------- เลนส์แก้วในแถบเครื่องมือ ----------
function toolbarLens() {
  const bar = document.querySelector('.toolbar');
  if (!bar) return;
  const lens = document.createElement('div');
  lens.className = 'lens';
  bar.prepend(lens);
  let active = false, startTool = null, lastX = 0;

  const tools = () => [...bar.querySelectorAll('.tool')].filter((t) => !t.classList.contains('hidden'));
  const toolAt = (x) => tools().find((t) => { const r = t.getBoundingClientRect(); return x >= r.left && x <= r.right; });
  const place = (x, stretch = 1) => {
    const br = bar.getBoundingClientRect();
    const t = toolAt(x) || tools()[0];
    const w = t ? t.getBoundingClientRect().width : 60;
    const left = Math.max(5, Math.min(br.width - w * stretch - 5, x - br.left - (w * stretch) / 2));
    lens.style.width = `${w * stretch}px`;
    lens.style.transform = `translateX(${left}px)`;
    tools().forEach((el) => el.classList.toggle('under', el === t));
  };

  bar.addEventListener('pointerdown', (e) => {
    startTool = e.target.closest('.tool');
    if (!startTool) return;
    active = true;
    lastX = e.clientX;
    // เลนส์เริ่มที่ปุ่มที่แตะ (ไม่มี transition ครั้งแรก)
    lens.style.transition = 'none';
    place(e.clientX, 1.05);
    void lens.offsetWidth;
    lens.style.transition = '';
    bar.classList.add('pressing');
  });
  // ฟังทั้งหน้าจอ (ไม่ใช้ pointer capture เพราะจะทำให้ปุ่มไม่ได้รับ click)
  window.addEventListener('pointermove', (e) => {
    if (!active) return;
    bar.classList.add('dragging');
    // ยืดตามความเร็วนิ้ว (ยิ่งเร็วยิ่งยืด) เหมือนหยดน้ำ
    const v = Math.min(1, Math.abs(e.clientX - lastX) / 25);
    lastX = e.clientX;
    place(e.clientX, 1.05 + v * 0.35);
  });
  const end = (e) => {
    if (!active) return;
    active = false;
    bar.classList.remove('dragging');
    const t = toolAt(e.clientX);
    if (t) place(e.clientX, 1); // หดกลับขนาดปุ่มก่อนจาง
    setTimeout(() => bar.classList.remove('pressing'), 180);
    tools().forEach((el) => el.classList.remove('under'));
    // ลากไปปล่อยที่ปุ่มอื่น → กดปุ่มนั้น (เบราว์เซอร์ไม่ส่ง click ให้เมื่อแตะและปล่อยคนละปุ่ม)
    const r = bar.getBoundingClientRect();
    const inside = e.clientY >= r.top - 20 && e.clientY <= r.bottom + 20;
    if (t && t !== startTool && inside && e.type === 'pointerup') t.click();
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

// ---------- ลากแผนที่ → UI หดตัว ----------
function minimizeOnMapDrag(mapEl) {
  let start = null, timer = null;
  mapEl.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; });
  mapEl.addEventListener('pointermove', (e) => {
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      clearTimeout(timer);
      document.body.classList.add('ui-min');
    }
  });
  const end = () => {
    start = null;
    clearTimeout(timer);
    timer = setTimeout(() => document.body.classList.remove('ui-min'), 900);
  };
  mapEl.addEventListener('pointerup', end);
  mapEl.addEventListener('pointercancel', end);
}

// ---------- การ์ด: ลากขึ้นลงด้วยนิ้ว ----------
function draggableSheet(sheet, onToggle) {
  const handle = sheet.querySelector('.grabber');
  let startY = null, moved = 0;
  const begin = (e) => {
    if (e.target.closest('.timeline')) return; // ให้เลื่อนรายชื่อสถานีได้ตามปกติ
    startY = e.clientY;
    moved = 0;
    sheet.classList.add('dragging');
  };
  const move = (e) => {
    if (startY == null) return;
    moved = e.clientY - startY;
    // แรงยืดแบบยาง: ยิ่งดึงไกลยิ่งหนืด
    const rubber = Math.sign(moved) * Math.min(80, Math.abs(moved) ** 0.82);
    const open = sheet.classList.contains('open');
    const allowed = open ? rubber : Math.min(rubber, 0) + Math.max(rubber, 0) * 0.35;
    sheet.style.setProperty('--drag', `${allowed.toFixed(1)}px`);
    sheet.style.setProperty('--stretch', (1 + Math.max(0, -allowed) / 900).toFixed(3));
  };
  const end = () => {
    if (startY == null) return;
    startY = null;
    sheet.dataset.moved = String(Math.round(moved));
    sheet.classList.remove('dragging');
    sheet.style.setProperty('--drag', '0px');
    sheet.style.setProperty('--stretch', '1');
    const open = sheet.classList.contains('open');
    if ((!open && moved < -30) || (open && moved > 30)) onToggle();
  };
  sheet.addEventListener('pointerdown', begin);
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  // แตะที่ขีด = เปิด/ปิด (ถ้าไม่ได้ลาก)
  handle?.addEventListener('click', () => { if (Math.abs(moved) < 6) onToggle(); });
}

// ---------- ปุ่มแบ่งช่อง: แก้วเลื่อนตามตัวเลือก ----------
export function segmentThumbs() {
  document.querySelectorAll('.segmented').forEach((seg) => {
    if (seg.querySelector('.thumb')) return;
    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    seg.prepend(thumb);
    const sync = () => {
      const sel = seg.querySelector('button.sel');
      thumb.style.opacity = sel ? 1 : 0;
      if (!sel) return;
      thumb.style.width = `${sel.offsetWidth}px`;
      thumb.style.height = `${sel.offsetHeight}px`;
      thumb.style.transform = `translate(${sel.offsetLeft}px, ${sel.offsetTop - 3}px)`; // รองรับปุ่มหลายแถว
    };
    new MutationObserver(sync).observe(seg, { subtree: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', sync);
    sync();
  });
}

// ---------- ข้อความ/ไอคอนเปลี่ยน → แอนิเมชัน ----------
function animateChanges() {
  const watch = (id, cls) => {
    const el = document.getElementById(id);
    if (!el) return;
    let last = el.textContent;
    new MutationObserver(() => {
      if (el.textContent !== last) {
        last = el.textContent;
        restart(el, cls);
      }
    }).observe(el, { childList: true, characterData: true, subtree: true });
  };
  watch('nextStation', 'swap');
  watch('nextLabel', 'swap');
  // ไอคอนในแถบเครื่องมือเปลี่ยน (เช่น หยุด ↔ เล่น) → เด้ง
  document.querySelectorAll('.tool use').forEach((u) => {
    new MutationObserver(() => restart(u.closest('svg'), 'pop')).observe(u, { attributes: true, attributeFilter: ['href'] });
  });
}

export function initUI({ mapEl, onToggleSheet }) {
  glassHighlight();
  toolbarLens();
  if (mapEl) minimizeOnMapDrag(mapEl);
  const sheet = document.getElementById('hud');
  if (sheet) draggableSheet(sheet, onToggleSheet);
  segmentThumbs();
  animateChanges();
}

export const bounce = (el) => restart(el, 'bounce');
