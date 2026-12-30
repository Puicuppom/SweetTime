// การ์ดเชิญ: พาออกจากเบราว์เซอร์ในแอปแชต แล้วติดตั้งจากการ์ดได้เลย
import { iOS, moveTo, openThere, leaveLine } from './platform.js';
const $ = (id) => document.getElementById(id);
const btn = $('go'), how = $('how');
let prompt = null, done = false, hinted = false;

function show(label, action, steps = []) {
  btn.hidden = !label; btn.textContent = label || ''; btn.onclick = action;
  how.replaceChildren(...steps.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
  how.hidden = !steps.length;
  how.classList.toggle('tips', label === 'เปิดแอป');
}
function render() {
  if (done || (hinted && !prompt)) return;
  if (moveTo) return show(`เปิดใน ${moveTo} เพื่อติดตั้ง`, openThere,
    ['ถ้ากดแล้วไม่ไป ให้แตะเมนูที่มุมจอ', `เลือก “เปิดใน ${moveTo}” หรือ “เปิดในเบราว์เซอร์”`]);
  if (prompt) { btn.classList.add('ready'); return show('ติดตั้งลงหน้าจอ', install, ['แตะปุ่มด้านบน แล้วกด “ติดตั้ง” อีกครั้ง']); }
  if (iOS) return show('', null, ['กดปุ่มแชร์ของ Safari', 'เลือก “เพิ่มไปยังหน้าจอโฮม”', 'เปิดจากไอคอน P&N บนหน้าจอ']);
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

// ย้ายไป Chrome หรือ Safari ให้เองหนึ่งครั้งต่อการเปิดลิงก์ ถ้าเบราว์เซอร์ไม่ยอม ยังมีปุ่มให้กด
if (!leaveLine() && moveTo) {
  let tried = false;
  try { tried = !!sessionStorage.getItem('moved'); sessionStorage.setItem('moved', '1'); } catch { /* เก็บไม่ได้ก็ลองเลย */ }
  if (!tried) setTimeout(openThere, 300);
}

if ('serviceWorker' in navigator && !moveTo) navigator.serviceWorker.register('service-worker.js').catch(console.warn);
// Chrome ใช้เวลาครู่หนึ่งกว่าจะยอมให้ติดตั้ง ช่วงแรกจึงยังไม่บอกให้ไปกดเมนูเอง
if (moveTo || iOS) render(); else { show('กำลังเตรียมติดตั้ง…', null); btn.disabled = true; setTimeout(render, 3500); }
new MutationObserver(() => { btn.disabled = btn.textContent.endsWith('…'); }).observe(btn, { childList: true, characterData: true, subtree: true });
// เปิดจากในตัวแอป = ติดตั้งอยู่แน่นอน ส่วนผลตรวจของ Chrome อาจค้างหลังเพิ่งลบ จึงใช้แค่แนะนำ และให้ปุ่มติดตั้งชนะเสมอ
const openApp = () => { location.href = './'; };
const HIDDEN = ['ไม่เห็นไอคอน? เปิดหน้ารวมแอปแล้วค้นหา Sweet Times ลากมาวางบนหน้าจอ', 'อยากลงใหม่ ให้ไปที่ ตั้งค่ามือถือ > แอป > Sweet Times > ถอนการติดตั้ง แล้วเปิดลิงก์นี้อีกครั้ง'];
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) {
  done = true; show('เปิดแอป', openApp, ['ติดตั้งแล้ว ตอนนี้คุณอยู่ในแอป Sweet Times', ...HIDDEN]);
} else navigator.getInstalledRelatedApps?.().then((apps) => {
  if (apps.length && !prompt && !done) { hinted = true; show('เปิดแอป', openApp, ['Chrome แจ้งว่าเครื่องนี้ติดตั้งแล้ว', ...HIDDEN]); }
}).catch(() => {});
