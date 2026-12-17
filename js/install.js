// ติดตั้งเป็นแอป (PWA)
//   - ลงทะเบียน service worker (เปิดได้แม้ไม่มีเน็ต + เก็บแผนที่ที่เคยผ่าน)
//   - iPhone/iPad (Safari): แสดงป้ายบอกวิธี "แชร์ → เพิ่มไปยังหน้าจอโฮม" (iOS ไม่มีปุ่มติดตั้งอัตโนมัติ)
//   - Android/Chrome/Edge: ใช้ปุ่มติดตั้งของเบราว์เซอร์ (beforeinstallprompt)

const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let deferredPrompt = null;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  // เฉพาะเว็บจริง (ไม่ลงทะเบียนบนหน้าพรีวิวของ githack ฯลฯ ที่โฟลเดอร์ไม่ตรง)
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('service worker', e));
  });
}

function showBanner(html, { onAction } = {}) {
  const el = document.getElementById('installBanner');
  if (!el) return;
  el.querySelector('.ib-text').innerHTML = html;
  const act = el.querySelector('.ib-action');
  act.hidden = !onAction;
  act.onclick = onAction || null;
  el.classList.add('show');
}
export function hideBanner(remember = true) {
  document.getElementById('installBanner')?.classList.remove('show');
  if (remember) try { localStorage.setItem('railverse.installDismissed', String(Date.now())); } catch { /* โหมดส่วนตัว */ }
}

const SHARE_ICON = '<svg class="ib-share" viewBox="0 0 24 24"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const IOS_STEPS = `ติดตั้ง <b>RAILVERSE</b> เป็นแอป: แตะ ${SHARE_ICON} <b>แชร์</b> แล้วเลือก <b>เพิ่มไปยังหน้าจอโฮม</b>`;

// ใช้จากปุ่มในหน้าตั้งค่า
export async function install() {
  if (isStandalone()) return 'installed';
  if (deferredPrompt) {
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null;
    return choice?.outcome || 'dismissed';
  }
  showBanner(isIOS() ? IOS_STEPS : 'เปิดเมนูของเบราว์เซอร์ แล้วเลือก <b>ติดตั้งแอป</b> หรือ <b>เพิ่มไปยังหน้าจอหลัก</b>');
  return 'shown-steps';
}

export function installState() {
  if (isStandalone()) return 'installed';
  return deferredPrompt ? 'ready' : isIOS() ? 'ios' : 'manual';
}

export function initInstall({ onChange } = {}) {
  registerServiceWorker();
  if (isStandalone()) {
    document.documentElement.classList.add('standalone');
    fixStandaloneViewport();
    return;
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    onChange?.();
  });
  window.addEventListener('appinstalled', () => { hideBanner(false); onChange?.(); });
  document.querySelector('#installBanner .ib-close')?.addEventListener('click', () => hideBanner(true));

  // แนะนำการติดตั้งครั้งเดียว (ซ่อนไว้ 7 วันหลังกดปิด) — รอให้ผู้ใช้เห็นแอปก่อนสักครู่
  let dismissed = 0;
  try { dismissed = +localStorage.getItem('railverse.installDismissed') || 0; } catch { /* โหมดส่วนตัว */ }
  if (Date.now() - dismissed < 7 * 864e5) return;
  setTimeout(() => {
    if (isStandalone()) return;
    if (deferredPrompt) showBanner('ติดตั้ง <b>RAILVERSE</b> เป็นแอป เปิดเต็มจอ ใช้ได้แม้สัญญาณหาย', { onAction: () => install().then(() => hideBanner(false)) });
    else if (isIOS()) showBanner(IOS_STEPS);
  }, 12000);
}

// iOS (แอปจากหน้าจอโฮม + status bar แบบโปร่ง): หน้าจอที่ใช้ได้สั้นกว่าจอจริงเท่าความสูง status bar
// ทำให้มีแถบว่างด้านล่าง → วัดส่วนที่หายไปแล้วยืดแผนที่ลงไปให้เต็ม และเลื่อนปุ่มลงตาม
function fixStandaloneViewport() {
  const root = document.documentElement;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top,0px)';
  document.body.appendChild(probe);
  const apply = () => {
    // ช่องที่หายไปเท่ากับความสูง status bar พอดี → ไม่เกินค่านี้ (กันปุ่มเลื่อนหลุดจอตอนวัดช่วงเปิดแอป)
    const safeTop = probe.getBoundingClientRect().height;
    const sw = screen.width, sh = screen.height;
    const full = innerWidth > innerHeight ? Math.max(sw, sh) : Math.min(sw, sh) === sw ? sh : sw;
    const gap = Math.round(full - innerHeight);
    root.style.setProperty('--vfix', `${gap > 0 ? Math.min(gap, safeTop) : 0}px`);
  };
  apply();
  addEventListener('resize', apply);
  setTimeout(apply, 500); setTimeout(apply, 2000);
  visualViewport?.addEventListener('resize', apply);
  addEventListener('orientationchange', () => setTimeout(apply, 300));
}
