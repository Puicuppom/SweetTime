// การ์ดเชิญ: พาออกจากเบราว์เซอร์ในแอปแชต แล้วติดตั้งจากการ์ดได้เลย
const $ = (id) => document.getElementById(id);
const ua = navigator.userAgent;
const line = /\bLine\//i.test(ua), inApp = line || /FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
const iOS = /iPhone|iPad/.test(ua), android = /Android/.test(ua);
const EXT = 'openExternalBrowser=1', page = location.origin + location.pathname;
const btn = $('go'), how = $('how');
let prompt = null, done = false;

function show(label, action, steps = []) {
  btn.hidden = !label; btn.textContent = label || ''; btn.onclick = action;
  how.replaceChildren(...steps.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
  how.hidden = !steps.length;
}
function render() {
  if (done) return;
  if (prompt) return show('ติดตั้งลงหน้าจอ', install);
  if (inApp && android) return show('เปิดใน Chrome เพื่อติดตั้ง',
    () => { location.href = `intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end`; },
    ['ถ้ากดแล้วไม่ไป ให้แตะเมนู ⋮ มุมขวาบน', 'เลือก “เปิดในเบราว์เซอร์” แล้วกดติดตั้งในหน้านั้น']);
  if (inApp) return show('', null, ['แตะเมนูมุมจอ แล้วเลือก “เปิดใน Safari”', 'กดปุ่มแชร์ แล้วเลือก “เพิ่มไปยังหน้าจอโฮม”']);
  if (iOS) return show('', null, ['กดปุ่มแชร์ของเบราว์เซอร์', 'เลือก “เพิ่มไปยังหน้าจอโฮม”', 'เปิดจากไอคอน P&N บนหน้าจอ']);
  show('', null, ['แตะเมนู ⋮ ของ Chrome มุมขวาบน', 'เลือก “เพิ่มลงในหน้าจอหลัก” แล้วกดติดตั้ง', 'เปิดจากไอคอน P&N บนหน้าจอ']);
}
async function install() {
  const p = prompt; prompt = null;
  p.prompt();
  const { outcome } = await p.userChoice;
  if (outcome === 'accepted') { done = true; show('', null, ['กำลังติดตั้ง รอสักครู่', 'แล้วเปิดจากไอคอน P&N บนหน้าจอ']); } else render();
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; render(); });
addEventListener('appinstalled', () => { done = true; show('เปิดแอป', () => { location.href = './'; }, ['ติดตั้งเสร็จแล้ว ไอคอน P&N อยู่บนหน้าจอ']); });

// LINE จะเปิดเบราว์เซอร์ของเครื่องให้เมื่อเจอพารามิเตอร์นี้ ใส่ครั้งเดียวเท่านั้น กันวนไม่จบ
if (line && !location.search.includes(EXT)) location.replace(`${page}?${EXT}`);

if ('serviceWorker' in navigator && !inApp) navigator.serviceWorker.register('service-worker.js').catch(console.warn);
// Chrome ใช้เวลาครู่หนึ่งกว่าจะยอมให้ติดตั้ง ช่วงแรกจึงยังไม่บอกให้ไปกดเมนูเอง
if (inApp || iOS) render(); else { show('กำลังเตรียมติดตั้ง…', null); btn.disabled = true; setTimeout(render, 3500); }
new MutationObserver(() => { btn.disabled = btn.textContent.endsWith('…'); }).observe(btn, { childList: true, characterData: true, subtree: true });
// ติดตั้งไว้แล้ว Chrome จะไม่ให้ติดตั้งซ้ำ บอกให้เปิดจากหน้าจอแทน
navigator.getInstalledRelatedApps?.().then((apps) => {
  if (apps.length) { done = true; show('เปิดแอป', () => { location.href = './'; }, ['เครื่องนี้ติดตั้งแล้ว เปิดจากไอคอน P&N บนหน้าจอได้เลย']); }
}).catch(() => {});
