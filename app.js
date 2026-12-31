import * as vault from './vault.js';
import { burst, setAmbient } from './effects.js';
import { iOS, moveTo, openThere, leaveLine } from './platform.js';

const SUPABASE_URL = 'https://fmbympgecspgqtnazrbm.supabase.co';
// anon key เปิดเผยได้ตามการออกแบบของ Supabase ตัวกันข้อมูลจริงคือ RLS (ดู supabase/security.sql)
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZtYnltcGdlY3NwZ3F0bmF6cmJtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTA3NDkwOTksImV4cCI6MjA2NjMyNTA5OX0.rqOrNDNRTF7WnDS6utTTKfFoNZKPiMZV_ttqYzYCaJs';
const USER_IDS = { Pui: '6c2d9e89-f6dc-4ce1-abb5-ff3747e5066a', Noon: '74527e79-eb4d-4541-9aad-956dd72bb601' };
// SHA-256 ของอีเมลที่อนุญาต (repo เป็นสาธารณะ จึงไม่ใส่อีเมลจริง)
const MEMBERS = {
  aaf05a252752449a10f6c70bdf72ee0d119d22d880ab3cd952a11bef5da47cd5: 'Pui',
  f3336471af351d1dd4e1ac4e18efb2793a85c81ad83c379d6fe36871afbf89a9: 'Noon',
};
const SESSION = 'session';
const $ = (id) => document.getElementById(id);

// ---------- session อยู่ในหน่วยความจำ และลงเครื่องแบบเข้ารหัสเท่านั้น ----------
const mem = new Map();
let locked = true;
const storage = {
  getItem: async (k) => mem.get(k) ?? null,
  setItem: async (k, v) => { if (locked) return; mem.set(k, v); if (k === SESSION) await vault.put(SESSION, v); },
  removeItem: async (k) => { if (locked) return; mem.delete(k); if (k === SESSION) vault.drop(SESSION); },
};
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storage, storageKey: SESSION, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
// ลบ session แบบไม่เข้ารหัสที่เวอร์ชันเก่าทิ้งไว้
localStorage.removeItem('sb-fmbympgecspgqtnazrbm-auth-token');

let me = null;         // { id, owner, nick, partner }
let dates = [], coupons = [], notices = [], loaded = false;
let tab = 'upcoming', ctab = 'theirs', view = 'dates', lastOwner = null;

// ---------- ตัวช่วย ----------
// ใส่ข้อความผ่าน textContent เสมอ ข้อความที่พิมพ์จึงกลายเป็นโค้ดไม่ได้
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'on') el.addEventListener('click', v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter((x) => x != null && x !== false));
  return el;
}
const svgUse = (href, cls = '') => { const s = icon('x'); s.setAttribute('class', cls); s.firstChild.setAttribute('href', href); return s; };
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
  s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
  u.setAttribute('href', '#i-' + name); s.append(u);
  return s;
}
let toastTimer;
function toast(msg, ms = 3200) {
  const t = $('toast');
  if (t.matches(':popover-open')) t.hidePopover();
  t.textContent = msg; t.showPopover();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidePopover(), ms);
}
// ฐานข้อมูลเก็บเวลาตามที่พิมพ์ (เวลาไทย) จึงตัดเขตเวลาท้ายข้อความออกก่อนอ่าน
const parse = (s) => new Date(String(s).replace(' ', 'T').replace(/(Z|[+-]\d\d(:?\d\d)?)$/, ''));
const time = (d) => d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + '\u00a0น.';
const fullDate = (d) => d.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long' });

// ---------- หน้าล็อก ----------
// scan = สแกนเพื่อเข้า, password = ตั้งค่าเครื่องครั้งแรก, setup = ใส่รหัสผ่านถูกแล้ว ต้องผูกลายนิ้วมือก่อนจึงเข้าได้
let lockMode = 'password';
function showLock(mode, hint) {
  lockMode = mode;
  const l = $('lock');
  l.hidden = false; l.classList.remove('leave');
  $('scan-btn').classList.remove('busy'); $('lock-scan').classList.remove('auto');
  $('app').hidden = true;
  $('lock-scan').hidden = mode === 'password';
  $('login-form').hidden = mode !== 'password';
  $('scan-hint').textContent = hint || (mode === 'setup' ? 'แตะหัวใจ เพื่อผูกลายนิ้วมือกับเครื่องนี้' : 'แตะหัวใจ แล้วสแกนลายนิ้วมือ');
  $('login-error').textContent = mode === 'password' && hint || '';
  setAmbient(true);
}
const canScan = () => !!vault.config() && vault.has(SESSION);

let draft = null;      // ฟอร์มที่พิมพ์ค้างไว้ เปิดกลับให้หลังสแกน
function lock() {
  const open = document.querySelector('#date-sheet[open], #coupon-sheet[open]');
  draft = me && open ? { owner: me.owner, sheet: open.id } : null;
  locked = true; me = null; loaded = false; mem.clear(); vault.close();
  db.auth.stopAutoRefresh();
  dates = []; coupons = []; notices = [];
  for (const id of ['dates', 'partner-coupons', 'my-coupons', 'next', 'hello', 'notices', 'mem-body']) $(id).replaceChildren();
  endUse?.();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('password').value = '';
  showLock(canScan() ? 'scan' : 'password');
}

let scanning = false, joining = null;   // joining = ผู้ที่ใส่รหัสผ่านแล้วแต่ยังไม่ได้ผูกลายนิ้วมือ
async function scan(auto) {
  if (scanning) return;
  scanning = true; $('scan-btn').classList.add('busy');
  let passed = false;
  try {
    if (lockMode === 'setup') { await setup(); return; }
    await vault.unlock();
    passed = true;
    const raw = await vault.get(SESSION);
    const s = JSON.parse(raw);
    const owner = await vault.sha256(s.user.email.trim().toLowerCase());
    if (!MEMBERS[owner]) throw new Error('not-member');
    locked = false; mem.set(SESSION, raw);
    await enter(s.user, owner);
  } catch (e) {
    console.warn(e.name, e.message);
    vault.close();
    if (e.name === 'NotAllowedError') $('scan-hint').textContent = auto ? 'แตะหัวใจ แล้วสแกนลายนิ้วมือ' : 'ยังไม่ได้สแกน แตะหัวใจเพื่อลองอีกครั้ง';
    else if (lockMode === 'setup') $('scan-hint').textContent = 'ผูกลายนิ้วมือไม่สำเร็จ แตะหัวใจเพื่อลองอีกครั้ง';
    else if (!passed && e.message !== 'no-key') $('scan-hint').textContent = 'เปิดหน้าต่างสแกนไม่ได้ แตะหัวใจเพื่อลองอีกครั้ง';
    else {
      // กุญแจในเครื่องเสียหายจนเปิดไม่ได้แล้ว: ล้างแล้วตั้งค่าเครื่องใหม่
      locked = true; mem.clear(); await vault.forget();
      showLock('password', 'ข้อมูลในเครื่องเปิดไม่ได้ เข้าสู่ระบบเพื่อตั้งค่าใหม่');
    }
  } finally { scanning = false; $('scan-btn').classList.remove('busy'); }
}
$('scan-btn').onclick = () => scan(false);

// เปิดหน้าต่างสแกนให้เองเมื่อเปิดแอปหรือกลับเข้ามา ถ้ายกเลิกหรือเบราว์เซอร์ไม่ยอม ให้แตะหัวใจแทน
async function autoScan() {
  const ready = () => !me && !scanning && !document.hidden && lockMode === 'scan' && canScan();
  if (!ready()) return;
  // ระหว่างหน้าต่างสแกนของเครื่องเปิดอยู่ ซ่อนปุ่มหัวใจไว้ จะโชว์เมื่อต้องแตะเองเท่านั้น
  $('lock-scan').classList.add('auto'); $('scan-hint').textContent = '';
  // เบราว์เซอร์ปฏิเสธการสแกนถ้าหน้ายังไม่ได้โฟกัส ซึ่งมักช้ากว่าตอนหน้าเริ่มแสดงเล็กน้อย
  for (let i = 0; i < 20 && !document.hasFocus(); i++) await new Promise((ok) => setTimeout(ok, 100));
  if (ready() && document.hasFocus()) await scan(true);
  if (!me && !scanning) {
    $('lock-scan').classList.remove('auto');
    if (!$('scan-hint').textContent) $('scan-hint').textContent = 'แตะหัวใจ แล้วสแกนลายนิ้วมือ';
  }
}
$('show-pw').onclick = () => {
  const on = $('password').type === 'password';
  $('password').type = on ? 'text' : 'password';
  $('show-pw').setAttribute('aria-pressed', on);
};

// ใส่ผิดหลายครั้งต้องรอ (Supabase มีตัวจำกัดฝั่งเซิร์ฟเวอร์อีกชั้น)
const TRY = 'sweettimes.tries';
const tries = () => { try { return JSON.parse(localStorage.getItem(TRY)) || { n: 0, until: 0 }; } catch { return { n: 0, until: 0 }; } };
function failed() {
  const n = tries().n + 1;
  localStorage.setItem(TRY, JSON.stringify({ n, until: n >= 5 ? Date.now() + Math.min(30 * 2 ** (n - 5), 900) * 1000 : 0 }));
}

$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const err = $('login-error'), btn = e.submitter ?? e.target.querySelector('[type=submit]');
  const wait = Math.ceil((tries().until - Date.now()) / 1000);
  if (wait > 0) { err.textContent = `ใส่ผิดหลายครั้ง รออีก ${wait} วินาที`; return; }
  err.textContent = ''; btn.disabled = true;
  try {
    if (!await vault.supported()) { err.textContent = 'เครื่องนี้ยังไม่ได้ตั้งลายนิ้วมือ หรือเบราว์เซอร์ไม่รองรับ ตั้งค่าในเครื่องก่อนแล้วลองใหม่'; return; }
    const email = $('email').value.trim().toLowerCase();
    const owner = await vault.sha256(email);
    if (!MEMBERS[owner]) { failed(); err.textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'; return; }
    locked = false;
    const { data, error } = await db.auth.signInWithPassword({ email, password: $('password').value });
    if (error) {
      locked = true;
      if (error.name === 'AuthRetryableFetchError') err.textContent = 'ต่ออินเทอร์เน็ตไม่ได้ ตรวจสัญญาณแล้วลองใหม่';
      else if (error.status === 429) err.textContent = 'ลองบ่อยเกินไป รอสักครู่แล้วลองใหม่';
      else { failed(); err.textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'; }
      return;
    }
    localStorage.removeItem(TRY);
    $('password').value = ''; $('password').type = 'password'; $('show-pw').setAttribute('aria-pressed', false);
    joining = { user: data.user, owner };
    showLock('setup');
  } finally { btn.disabled = false; }
};

async function enter(user, owner) {
  const nick = MEMBERS[owner];
  me = { id: user.id, email: user.email, owner, nick, partner: nick === 'Pui' ? 'Noon' : 'Pui' };
  const cached = await vault.get('data').catch(() => null);
  if (cached) { ({ dates, coupons, notices = [] } = cached); loaded = true; }
  $('t-me').setAttribute('href', '#m-' + nick.toLowerCase()); $('t-you').setAttribute('href', '#m-' + me.partner.toLowerCase());
  $('me-nick').textContent = nick; $('me-mail').textContent = user.email;
  $('me-art').replaceChildren(svgUse('#m-' + nick.toLowerCase()));
  // ล็อกทุกครั้งที่สลับแอป กลับเข้ามาจึงควรอยู่หน้าเดิม
  if (lastOwner !== owner) { view = 'dates'; tab = 'upcoming'; ctab = 'theirs'; }
  lastOwner = owner;
  if (goTo) { route(goTo); goTo = null; }
  render();
  $('app').hidden = false; scrollTo(0, 0);
  // ผ่านแล้วเข้าแอปเลย ไม่มีฉากคั่น
  const l = $('lock');
  l.classList.add('leave'); setAmbient(false);
  setTimeout(() => { if (me) l.hidden = true; }, 220);
  db.auth.startAutoRefresh();
  navigator.clearAppBadge?.().catch(() => {});
  // เคยเปิดไว้ก่อนออกจากระบบ: เปิดต่อให้เองเมื่อคนเดิมกลับเข้ามา
  if (!localStorage.getItem(PUSH) && localStorage.getItem(OWNER) === owner) localStorage.setItem(PUSH, 'want');
  load(); renderPush().then(syncPush);
  if (draft?.owner === owner) $(draft.sheet).showModal();
  draft = null;
}

// ---------- ผูกลายนิ้วมือ (บังคับ) ----------
async function setup() {
  const { user, owner } = joining;
  try { await vault.enroll(owner, MEMBERS[owner]); }
  catch (e) {
    // passkey เดิมอาจถูกลบจากเครื่องแล้ว: ครั้งถัดไปจะสร้างใหม่
    if (vault.config()) await vault.forget();
    throw e;
  }
  await vault.put(SESSION, mem.get(SESSION));
  navigator.storage?.persist?.();
  joining = null;
  await enter(user, owner);
}

// ---------- ออกจากแอปแล้วกลับมา ต้องสแกนใหม่ทุกครั้ง ----------
let ownPrompt = false;  // หน้าต่างสแกนของเครื่องเองอาจทำให้หน้าถูกซ่อน ต้องไม่นับเป็นการออกจากแอป มิฉะนั้นกดยกเลิกแล้วจะเด้งซ้ำไม่จบ
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ownPrompt = scanning; if (me) $('cover').hidden = false; return; }
  if (me) lock();
  $('cover').hidden = true;
  if (!ownPrompt) autoScan();
});
addEventListener('pageshow', (e) => { if (e.persisted) { if (me) lock(); autoScan(); } });

// ---------- ข้อมูล ----------
let loading = null;
function load() {
  loading ??= (async () => {
    const who = me;
    const { data: { session }, error } = await db.auth.getSession();
    if (me !== who || !me) return;
    if (!session) {
      if (!navigator.onLine || error?.name === 'AuthRetryableFetchError') return offline();
      const { email } = me;
      vault.drop(SESSION); lock(); $('email').value = email;
      $('login-error').textContent = 'หมดเวลาการเข้าสู่ระบบ ใส่รหัสผ่านอีกครั้ง';
      return;
    }
    const [a, b, n] = await Promise.all([
      db.from('sweet_dates').select('*').order('event_datetime', { ascending: true }),
      db.from('sweet_coupons').select('*').order('is_used', { ascending: true }).order('created_at', { ascending: false }),
      db.from('sweet_notices').select('id,kind,title,body,created_at,read_at').eq('to_nick', me.nick).order('id', { ascending: false }).limit(40),
    ]);
    if (me !== who) return;
    if (a.error || b.error) { console.warn(a.error || b.error); return offline(); }
    const old = JSON.stringify([dates, coupons, notices]), first = !loaded;
    dates = a.data; coupons = b.data; notices = n.data ?? []; loaded = true;
    // ไม่เปลี่ยนก็ไม่วาดใหม่ คูปองที่พลิกอยู่จะได้ไม่เด้งกลับ
    if (first || old !== JSON.stringify([dates, coupons, notices])) render();
    await vault.put('data', { dates, coupons, notices });
  })().catch((e) => { console.warn(e); if (me) offline(); }).finally(() => { loading = null; });
  return loading;
}
let failedLoad = false;
function offline() {
  failedLoad = !loaded; render();
  toast(loaded ? 'ต่อเซิร์ฟเวอร์ไม่ได้ กำลังแสดงข้อมูลล่าสุดในเครื่อง' : 'โหลดข้อมูลไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่');
}
async function reload() { await loading; return load(); }
// RLS ที่ไม่อนุญาตจะไม่คืนแถว จึงเช็กจำนวนแถวด้วย ไม่บอกว่าสำเร็จทั้งที่ไม่ได้บันทึก
async function write(q) {
  const { data, error } = await q.select('id');
  if (error || !data?.length) { console.warn(error); toast('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง'); return false; }
  return true;
}

// ---------- วาดหน้าจอ ----------
const groups = () => {
  const now = new Date();
  return {
    pending: dates.filter((d) => d.status === 'pending'),
    upcoming: dates.filter((d) => d.status === 'accepted' && parse(d.event_datetime) >= now),
    past: dates.filter((d) => parse(d.event_datetime) < now).reverse(),
  };
};
// ป้ายจำนวนในแท็บ ไม่มีรายการก็ไม่ต้องโชว์เลข 0
function count(btn, n) { const b = btn.querySelector('b'); b.textContent = n; b.hidden = !n; }
function render() {
  if (!me) return;
  const g = groups();
  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.tab === tab);
    count(b, loaded ? g[b.dataset.tab].length : 0);
  });
  document.querySelectorAll('[data-view]').forEach((b) => b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('view-dates').hidden = view !== 'dates';
  $('view-coupons').hidden = view !== 'coupons';
  $('view-bell').hidden = view !== 'bell';
  $('view-settings').hidden = view !== 'settings';
  $('hero').hidden = view !== 'dates';
  $('back').hidden = view === 'dates' || view === 'coupons';
  $('add-l').textContent = view === 'coupons' ? 'ให้คูปอง' : 'นัดเดต';
  $('add-ic').setAttribute('href', view === 'coupons' ? '#i-gift' : '#i-date');
  $('hello').className = view === 'dates' ? '' : 'title';
  $('hello').textContent = { dates: `สวัสดี ${me.nick}`, coupons: 'คูปองของเรา', bell: 'แจ้งเตือน', settings: 'ตั้งค่า' }[view];
  $('partner-coupons').hidden = ctab !== 'theirs'; $('my-coupons').hidden = ctab !== 'mine';
  const theirs = coupons.filter((c) => c.creator_name !== me.nick), mine = coupons.filter((c) => c.creator_name === me.nick);
  document.querySelectorAll('[data-ctab]').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.ctab === ctab);
    count(b, loaded ? (b.dataset.ctab === 'mine' ? mine : theirs).filter((c) => !c.is_used).length : 0);
  });
  renderNext(g); renderBell();
  if (!loaded) {
    const box = () => failedLoad
      ? h('div', { class: 'empty' }, 'โหลดข้อมูลไม่ได้', h('br'), h('button', { class: 'btn quiet', type: 'button', on: () => { failedLoad = false; render(); load(); } }, 'ลองใหม่'))
      : h('div', { class: 'empty' }, 'กำลังโหลด…');
    $('dates').replaceChildren(box()); $('partner-coupons').replaceChildren(box()); $('my-coupons').replaceChildren(box());
    return;
  }
  const none = { upcoming: 'ยังไม่มีนัดเร็วๆ นี้', pending: 'ไม่มีคำชวนที่รอตอบ', past: 'เดตที่ผ่านไปแล้วจะมาเก็บไว้ตรงนี้' };
  $('dates').classList.toggle('album', tab === 'past' && g.past.length > 0);
  $('dates').replaceChildren(...(g[tab].length ? g[tab].map((d) => (tab === 'past' ? envelope(d) : pass(d))) : [empty(none[tab], tab === 'past' ? '#s-star' : tab === 'pending' ? '#s-flower' : '#s-hug')]));
  // ใบที่พร้อมใช้อยู่บนสุด ใบที่ใช้แล้วพับเก็บไว้ด้านล่าง
  const shelf = (box, list, own, none) => {
    const was = $(box).querySelector('details')?.open, live = list.filter((c) => !c.is_used), used = list.filter((c) => c.is_used);
    const old = used.length > 0 && h('details', { class: 'usedbox' }, h('summary', {}, `ใช้แล้ว ${used.length} ใบ`), h('div', { class: 'list' }, ...used.map((c) => couponCard(c, own))));
    if (old && was) old.open = true;
    $(box).replaceChildren(...(live.length ? live.map((c) => couponCard(c, own)) : [none]), ...(old ? [old] : []));
  };
  shelf('partner-coupons', theirs, false, empty(`ยังไม่มีคูปองจาก ${me.partner} ให้ใช้`, '#m-' + me.partner.toLowerCase()));
  shelf('my-coupons', mine, true, empty(`ให้คูปอง ${me.partner} สักใบไหม`, '#s-lips', ['สร้างคูปอง', () => openCoupon()]));
}
const empty = (text, art, act) => h('div', { class: 'empty' }, svgUse(art, 'art'), h('p', {}, text), act && h('button', { class: 'btn primary', type: 'button', on: act[1] }, act[0]));
function countdown(d) {
  const now = new Date(), ms = d - now;
  const day = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 864e5;
  const n = day(d) - day(now);
  if (n > 1) return `อีก ${n} วัน`;
  if (n === 1) return 'พรุ่งนี้';
  const m = Math.ceil(ms / 6e4);
  return m >= 60 ? `อีก ${Math.floor(m / 60)} ชม.${m % 60 ? ` ${m % 60} นาที` : ''}` : `อีก ${m} นาที`;
}
function renderNext(g = groups()) {
  const box = $('next'), n = g.upcoming[0];
  if (!loaded) return box.replaceChildren();
  const ask = g.pending.filter((d) => d.invitee_id === me.id).length;
  const see = ask > 0 && tab !== 'pending' && h('button', { class: 'btn', type: 'button', on: () => { view = 'dates'; tab = 'pending'; render(); } }, `${ask} คำชวนรอตอบ`);
  if (n) {
    const d = parse(n.event_datetime);
    box.replaceChildren(h('p', { class: 'count' }, countdown(d)), h('p', { class: 'what' }, n.title), h('p', {}, `${fullDate(d)} ${time(d)}`), see || '');
  } else {
    box.replaceChildren(h('p', { class: 'count' }, 'ไปไหนกันดี'), h('p', { class: 'what' }, 'ยังไม่มีเดตครั้งต่อไป'), see || '');
  }
}
// ---------- อัลบั้มความทรงจำ ----------
// ในอัลบั้มเห็นแค่ซองกับวันที่ ชื่อนัดอยู่ข้างใน ต้องแตะเปิดซองก่อน
const sceneOf = (at) => { const hr = at.getHours(); return hr >= 5 && hr < 10 ? 'morning' : hr >= 10 && hr < 16 ? 'day' : hr >= 16 && hr < 19 ? 'sunset' : 'night'; };
function envelope(d) {
  const at = parse(d.event_datetime), missed = d.status !== 'accepted';
  const when = at.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', ...(at.getFullYear() !== new Date().getFullYear() && { year: '2-digit' }) });
  return h('button', { class: `envelope e-${sceneOf(at)} ${missed ? 'missed' : ''}`, type: 'button', 'aria-label': `เปิดซองความทรงจำ ${fullDate(at)}`, on: () => openMemory(d) },
    h('span', { class: 'flap' }), h('span', { class: 'seal' }, svgUse('#i-heart')), h('span', { class: 'when' }, when));
}
function polaroid(d) {
  const at = parse(d.event_datetime), missed = d.status !== 'accepted';
  return h('figure', { class: `polaroid ${missed ? 'missed' : ''}` },
    h('span', { class: `scene ${sceneOf(at)}`, 'aria-hidden': 'true' }, h('i', { class: 'orb' }), h('i', { class: 'hill' }), svgUse('#m-pui', 'a'), svgUse('#m-noon', 'b')),
    h('figcaption', { class: 'cap' }, h('strong', {}, d.title), h('small', {}, `${fullDate(at)} ${at.getFullYear() + 543} ${time(at)}`),
      h('small', {}, missed ? 'คำชวนนี้ไม่ได้ตอบ' : `${d.creator_name} ชวน และเราไปด้วยกันแล้ว`)));
}
function openMemory(d) {
  $('mem-body').replaceChildren(h('div', { class: `opened e-${sceneOf(parse(d.event_datetime))}` }, h('span', { class: 'flap' }), polaroid(d), h('span', { class: 'pocket' }, svgUse('#i-heart'))));
  $('mem-del').onclick = () => { $('mem-sheet').close(); remove('sweet_dates', d); };
  $('mem-sheet').showModal();
}
function pass(d) {
  const at = parse(d.event_datetime), old = at < new Date(), wait = d.status === 'pending';
  const canSay = wait && d.invitee_id === me.id;
  return h('article', { class: `pass ${old ? 'old' : wait ? 'wait' : ''}` },
    h('div', { class: 'stub' }, h('span', {}, at.toLocaleDateString('th-TH', { weekday: 'short' })), h('strong', {}, String(at.getDate())),
      h('span', {}, at.toLocaleDateString('th-TH', { month: 'short', ...(at.getFullYear() !== new Date().getFullYear() && { year: '2-digit' }) }))),
    h('div', { class: 'info' }, h('h3', {}, d.title), h('p', {}, `${time(at)} ${d.creator_name} ชวน`),
      h('div', { class: 'acts' },
        canSay ? h('button', { class: 'btn yes', type: 'button', on: (e) => accept(d, e.currentTarget) }, 'ไปด้วย')
          : wait ? h('span', { class: 'state' }, !old && svgUse('#s-letter'), old ? 'ไม่ได้ตอบ' : `รอ ${d.creator_name === me.nick ? me.partner : me.nick} ตอบ`)
            : h('span', { class: `state ${old ? 'together' : 'sure'}` }, svgUse(old ? '#s-hug' : '#s-heart'), old ? 'ไปด้วยกันแล้ว' : 'ตอบรับแล้ว'),
        h('button', { class: 'bin', type: 'button', 'aria-label': `ลบนัด ${d.title}`, on: () => remove('sweet_dates', d) }, icon('trash')))));
}
const SWEET = { th: ['berry', 'lilac', 'butter', 'mint', 'sky', 'peach'], st: ['heart', 'hug', 'boba', 'cake', 'flower', 'star'] };
const NIGHT = { th: ['wine', 'midnight', 'noir', 'fuchsia'], st: ['lips', 'candle', 'oil', 'ribbon', 'moon', 'door'] };
const THEMES = [...SWEET.th, ...NIGHT.th], STICKERS = [...SWEET.st, ...NIGHT.st];
const isNight = (c) => NIGHT.th.includes(look(c).th);
// ลายเก็บใน background_class แบบ "berry-heart" ส่วนคูปองเก่าที่ยังไม่มีลาย เลือกให้ตามเลข id
function look(c) {
  const [th, st] = String(c.background_class || '').split('-');
  if (THEMES.includes(th) && STICKERS.includes(st)) return { th, st };
  const n = [...String(c.id)].reduce((a, x) => a * 31 + x.charCodeAt(0), 7);
  return { th: THEMES[n % 6], st: STICKERS[(n >> 3) % 6] };
}
const couponFace = (c, foot) => [
  h('span', { class: 'sticker' }, svgUse('#s-' + look(c).st)),
  h('span', { class: 'words' }, h('small', { class: 'from' }, `จาก ${c.creator_name}`), h('span', { class: 'big' }, c.title), h('small', {}, foot)),
  c.is_used && h('span', { class: 'stamp', 'aria-hidden': 'true' }, 'ใช้แล้ว'),
].filter(Boolean);
// ใช้คูปอง: ประทับตรา แล้วฉีกออกเป็นสองส่วน
let endUse = null;
function playUse(c) {
  endUse?.();
  return new Promise((done) => {
    const half = (side) => h('div', { class: `half ${side}` }, h('div', { class: `coupon th-${look(c).th} ${isNight(c) ? 'night' : ''}` },
      h('div', { class: 'face front' }, ...couponFace({ ...c, is_used: false }, 'ใช้คูปองแล้ว')), h('span', { class: 'slam' }, 'ใช้แล้ว')));
    const ticket = h('div', { class: 'ticket' }, half('left'), half('right'));
    const box = h('div', { class: `usefx ${isNight(c) ? 'dark' : ''}`, 'aria-hidden': 'true', on: () => endUse?.() }, ticket);
    const timers = [setTimeout(() => { navigator.vibrate?.(40); burst(ticket, 22); }, 850), setTimeout(() => burst(ticket, 60), 1650), setTimeout(() => endUse?.(), 2700)];
    endUse = () => { endUse = null; timers.forEach(clearTimeout); box.remove(); done(); };
    document.body.append(box);
  });
}
function couponCard(c, mine) {
  const card = h('article', { class: `coupon th-${look(c).th} ${isNight(c) ? 'night' : ''} ${c.is_used ? 'used' : ''}` });
  const turn = () => {
    const on = card.classList.toggle('turned');
    front.inert = on; back.inert = !on;
    (on ? back.querySelector('button') : front).focus({ preventScroll: true });
  };
  const front = h('button', { class: 'face front', type: 'button', on: turn }, ...couponFace(c, c.is_used ? 'ใช้แล้ว' : 'แตะเพื่อดูรายละเอียด'));
  const text = h('button', { class: 'desc', type: 'button', 'aria-label': `${c.description || c.title} แตะเพื่อพลิกกลับ` }, c.description || '');
  // แตะตรงไหนของด้านหลังก็พลิกกลับ ยกเว้นปุ่มที่มีหน้าที่ของตัวเอง
  const back = h('div', { class: 'face back', on: (e) => { if (!e.target.closest('.acts button')) turn(); } }, text,
    (mine || !c.is_used) && h('div', { class: 'acts' },
      mine && !c.is_used && h('button', { class: 'btn small', type: 'button', on: () => openCoupon(c) }, 'แก้ไข'),
      !mine && h('button', { class: 'btn primary use', type: 'button', on: () => openDate(c.id) }, 'ใช้คูปองนี้'),
      mine && h('button', { class: 'bin', type: 'button', 'aria-label': `ลบคูปอง ${c.title}`, on: () => remove('sweet_coupons', c) }, icon('trash'))));
  back.inert = true;
  card.append(h('div', { class: 'flip' }, front, back));
  return card;
}

// ---------- การกระทำ ----------
async function accept(d, btn) {
  btn.disabled = true;
  if (await write(db.from('sweet_dates').update({ status: 'accepted' }).eq('id', d.id))) { burst(btn); toast('ตอบรับแล้ว เจอกันนะ'); await reload(); }
  btn.disabled = false;
}
let onConfirm = null;
function ask(title, text, ok, fn) {
  $('cf-h').textContent = title; $('cf-p').textContent = text; $('cf-ok').textContent = ok;
  onConfirm = fn; $('confirm-sheet').showModal();
}
function remove(table, row) {
  ask(table === 'sweet_dates' ? 'ลบนัดหมายนี้ไหม' : 'ลบคูปองนี้ไหม', `“${row.title}” จะหายไปจากทั้งสองเครื่องและกู้คืนไม่ได้`, 'ลบ',
    async () => { if (await write(db.from(table).delete().eq('id', row.id))) { toast('ลบแล้ว'); await reload(); } });
}
$('cf-ok').onclick = async (e) => { e.target.disabled = true; await onConfirm?.(); e.target.disabled = false; if ($('confirm-sheet').open) $('confirm-sheet').close(); };

// ---------- ฟอร์มนัด (ชวนเดต และใช้คูปอง) ----------
const two = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const DATE_IDEAS = [['กินข้าวด้วยกัน', 'heart'], ['ไปคาเฟ่', 'boba'], ['ดูหนัง', 'star'], ['กินของหวาน', 'cake'], ['ไปเดินเล่น', 'flower'], ['อยู่บ้านกอดกัน', 'hug']];
let using = null;      // คูปองที่กำลังจะใช้
function quickDays() {
  const now = new Date(), at = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const list = [['วันนี้', at(0)], ['พรุ่งนี้', at(1)]];
  for (const [name, dow] of [['เสาร์นี้', 6], ['อาทิตย์นี้', 0]]) {
    const n = (dow - now.getDay() + 7) % 7;
    if (n > 1) list.push([name, at(n)]);
  }
  return list.sort((a, b) => a[1] - b[1]).map(([name, d]) => [name, isoDay(d)]);
}
const chips = (box, list, input) => $(box).replaceChildren(...list.map(([name, v]) => h('button', { type: 'button', 'data-v': v, on: () => { $(input).value = v; dateSync(); } }, name)));
function dateSync() {
  for (const [box, input] of [['d-days', 'd-date'], ['d-times', 'd-time']]) for (const b of $(box).children) b.setAttribute('aria-pressed', b.dataset.v === $(input).value);
  const day = $('d-date').value, at = day && $('d-time').value && parse(`${day}T${$('d-time').value}`);
  $('d-sum').hidden = !at;
  if (!at) return;
  $('d-sum').replaceChildren(svgUse('#s-' + (using ? look(using).st : 'heart')), h('p', {}, h('strong', {}, h('span', {}, fullDate(at)), ' ', h('span', {}, time(at))),
    h('span', {}, at < new Date() ? 'เวลานี้ผ่านไปแล้วนะ' : `${countdown(at)} เจอกันกับ ${me.partner}`)));
}
function setCoupon(c) {
  using = c;
  const night = !!c && isNight(c);
  $('d-top').classList.toggle('dark', night);
  $('d-duo').hidden = !!c; $('d-coupon').hidden = !c; $('d-ideas').hidden = !!c;
  $('d-coupon').replaceChildren(...(c ? [h('div', { class: `coupon th-${look(c).th} ${night ? 'night' : ''}` }, h('div', { class: 'face front' }, ...couponFace(c, 'กำลังจะใช้ใบนี้')))] : []));
  $('date-h').textContent = c ? 'ใช้คูปอง' : `ชวน ${me.partner} ไปเดต`;
  $('title-l').textContent = c ? 'ชื่อนัด' : 'ไปทำอะไรกัน';
  $('d-send').textContent = c ? 'ใช้คูปองเลย' : 'ส่งคำชวน';
  chips('d-times', night ? [['หัวค่ำ', '20:00'], ['สามทุ่ม', '21:00'], ['สี่ทุ่ม', '22:00'], ['ห้าทุ่ม', '23:00']] : [['เช้า', '10:00'], ['บ่าย', '14:00'], ['เย็น', '18:00'], ['ค่ำ', '20:00']], 'd-time');
  dateSync();
}
const couponTitle = (c) => (isNight(c) ? 'นัดลับของเรา' : c.title);
function openDate(couponId) {
  $('date-form').reset();
  const ready = coupons.filter((c) => c.creator_name === me.partner && !c.is_used);
  const c = ready.find((x) => x.id === couponId) ?? null;
  $('coupon-pick').hidden = !!c || !ready.length;
  $('coupon').replaceChildren(h('option', { value: '' }, 'ไม่ใช้คูปอง'), ...ready.map((x) => h('option', { value: x.id }, x.title)));
  if (c) { $('coupon').value = String(c.id); $('title').value = couponTitle(c); }
  $('d-ideas').replaceChildren(...DATE_IDEAS.map(([name, st]) => h('button', { class: 'chip pic', type: 'button', on: () => { $('title').value = name; } }, svgUse('#s-' + st), name)));
  chips('d-days', quickDays(), 'd-date');
  setCoupon(c);
  $('date-sheet').showModal(); $('date-sheet').scrollTop = 0;
}
$('coupon').onchange = () => {
  const old = using, c = coupons.find((x) => String(x.id) === $('coupon').value) ?? null;
  if (c && (!$('title').value || (old && $('title').value === couponTitle(old)))) $('title').value = couponTitle(c);
  setCoupon(c);
};
$('d-date').oninput = dateSync; $('d-time').oninput = dateSync;
async function busy(form, fn) {
  const b = form.querySelector('[type=submit]');
  if (b.disabled) return;
  b.disabled = true;
  try { await fn(); } catch (e) { console.warn(e); toast('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง'); } finally { b.disabled = false; }
}
$('date-form').onsubmit = (e) => {
  e.preventDefault();
  busy(e.target, async () => {
    const cid = $('coupon').value;
    const ok = await write(db.from('sweet_dates').insert([{
      creator_id: me.id, creator_name: me.nick, title: $('title').value.trim(), event_datetime: `${$('d-date').value}T${$('d-time').value}`,
      invitee_id: USER_IDS[me.partner], status: cid ? 'accepted' : 'pending',
    }]));
    if (!ok) return;
    const used = !cid || await write(db.from('sweet_coupons').update({ is_used: true, used_at: new Date().toISOString() }).eq('id', cid));
    const c = cid && used && coupons.find((x) => String(x.id) === cid);
    $('date-sheet').close();
    if (c) await playUse(c);
    if (!me) return;
    view = 'dates'; tab = cid ? 'upcoming' : 'pending';
    if (!c) burst();
    toast(!used ? 'สร้างนัดแล้ว แต่คูปองยังไม่ถูกตัด' : cid ? 'ใช้คูปองแล้ว นัดเรียบร้อย' : `ส่งคำชวนให้ ${me.partner} แล้ว`);
    await reload();
  });
};
$('coupon-form').onsubmit = (e) => {
  e.preventDefault();
  busy(e.target, async () => {
    const row = { title: $('c-title').value.trim(), description: $('c-desc').value.trim(), background_class: `${pick('th')}-${pick('st')}` };
    const q = editing ? db.from('sweet_coupons').update(row).eq('id', editing) : db.from('sweet_coupons').insert([{ creator_name: me.nick, ...row }]);
    if (!await write(q)) return;
    $('coupon-sheet').close(); view = 'coupons'; ctab = 'mine'; render(); burst(); toast(editing ? 'บันทึกคูปองแล้ว' : `สร้างคูปองให้ ${me.partner} แล้ว`);
    await reload();
  });
};

document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; render(); }; });
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => go(b.dataset.view); });
document.querySelectorAll('[data-ctab]').forEach((b) => { b.onclick = () => { ctab = b.dataset.ctab; render(); }; });
// กระดิ่งและตั้งค่าเปิดซ้อนจากหน้าหลัก กดกลับแล้วต้องไปหน้าเดิม
let home = 'dates';
$('back').onclick = () => go(home);
function go(v) {
  if (view === 'dates' || view === 'coupons') home = view;
  view = v; render(); scrollTo(0, 0);
  if (v === 'bell') markRead();
  if (v === 'settings') renderPush();
}
// ปุ่มกลางบอกชัดว่าจะได้อะไร: หน้าคูปองคือให้คูปอง หน้าอื่นคือนัดเดต
$('add').onclick = () => (view === 'coupons' ? openCoupon() : openDate());
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});
$('lock-now').onclick = lock;
$('logout').onclick = () => ask('ออกจากระบบไหม', 'ครั้งหน้าต้องใส่อีเมลกับรหัสผ่านใหม่ นัดหมายและคูปองยังอยู่ครบ', 'ออกจากระบบ', async () => {
  await pushStop().catch(console.warn);
  await db.auth.signOut({ scope: 'local' }).catch(() => {});
  lastOwner = null; vault.wipe(); lock();
});
// นับถอยหลังทุก 20 วินาที และย้ายนัดที่เลยเวลาไปแท็บความทรงจำ
let shown = '';
let beat = 0;
setInterval(() => {
  if (!me || !loaded || document.hidden) return;
  if (++beat % 2 === 0 && navigator.onLine) load();
  const g = groups(), sig = `${g.upcoming.length}/${g.past.length}`;
  if (shown && sig !== shown && view === 'dates') render(); else renderNext(g);
  shown = sig;
}, 20000);

// ---------- สร้างคูปอง ----------
const pick = (name) => $('coupon-form').elements[name].value;
function preview() {
  const c = { creator_name: me.nick, title: $('c-title').value || 'ชื่อคูปอง', background_class: `${pick('th')}-${pick('st')}` };
  $('c-preview').replaceChildren(h('div', { class: `coupon th-${pick('th')} ${mood === 'night' ? 'night' : ''}` }, h('div', { class: 'face front' }, ...couponFace(c, 'ตัวอย่างคูปอง'))));
}
$('coupon-form').addEventListener('input', preview);
const IDEAS = {
  sweet: [['นวดหลัง 30 นาที', 'นวดให้จนกว่าจะหายเมื่อย', 'star', 'lilac'], ['เลี้ยงชานม 1 แก้ว', 'เลือกร้านและท็อปปิ้งได้ตามใจ', 'boba', 'peach'], ['กอด 10 นาที', 'ขอกอดได้ทุกที่ทุกเวลา', 'hug', 'berry'], ['ล้างจานแทน', 'วันไหนขี้เกียจ ยื่นใบนี้ได้เลย', 'flower', 'mint'], ['ตามใจ 1 วัน', 'อยากทำอะไร อยากกินอะไร ว่ามาเลย', 'cake', 'butter']],
  night: [['จูบแบบไม่รีบ 5 นาที', 'ห้ามหยุดก่อนหมดเวลา ต่อเวลาได้ถ้าใจอ่อน', 'lips', 'wine'], ['นวดน้ำมันทั้งตัว', 'เปิดเพลงเบาๆ มืออุ่นๆ แล้วปล่อยให้เป็นหน้าที่ของฉัน', 'oil', 'fuchsia'], ['คืนนี้ตามใจเธอ', 'อยากให้ทำอะไร กระซิบบอกมาได้เลย', 'moon', 'midnight'], ['ปิดไฟ เปิดเทียน', 'มีแค่แสงเทียน เพลงช้า กับเราสองคน', 'candle', 'wine'], ['ใส่ชุดที่เธอเลือก', 'เลือกมาได้หนึ่งชุด แล้วรอดูที่ห้องนอน', 'ribbon', 'noir'], ['อาบน้ำด้วยกัน', 'ถูหลังให้ฟรี ส่วนอื่นค่อยตกลงกัน', 'oil', 'midnight'], ['สะกิดได้จนกว่าจะเช้า', 'สะกิดกี่ครั้งก็ได้ ห้ามแกล้งหลับ ใช้ได้ถึงพระอาทิตย์ขึ้น', 'moon', 'noir'], ['ขอต่ออีกรอบ', 'ใช้ได้ทันที ห้ามอ้างว่าง่วง', 'lips', 'fuchsia']],
};
let mood = 'night', editing = null;
function setMood(m, keep) {
  mood = m;
  const f = $('coupon-form').elements, set = m === 'night' ? NIGHT : SWEET;
  document.querySelectorAll('[data-set]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.set === m));
  document.querySelectorAll('.picks label').forEach((l) => { l.hidden = (l.dataset.mood === 'night') !== (m === 'night'); });
  if (!keep) { f.st.value = set.st[0]; f.th.value = set.th[0]; }
  $('c-title').placeholder = m === 'night' ? 'เช่น จูบแบบไม่รีบ 5 นาที' : 'เช่น นวดหลัง 30 นาที';
  $('c-ideas').replaceChildren(...IDEAS[m].map(([title, desc, st, th]) => h('button', { class: 'chip', type: 'button', on: () => {
    $('c-title').value = title; $('c-desc').value = desc; f.st.value = st; f.th.value = th; preview();
  } }, title)));
  $('c-ideas').scrollLeft = 0;
  preview();
}
document.querySelectorAll('[data-set]').forEach((b) => { b.onclick = () => setMood(b.dataset.set); });
function openCoupon(c = null) {
  editing = c?.id ?? null;
  $('coupon-form').reset();
  $('coupon-h').textContent = c ? 'แก้ไขคูปอง' : 'สร้างคูปอง';
  $('c-save').textContent = c ? 'บันทึก' : 'ให้คูปอง';
  if (c) {
    const l = look(c), f = $('coupon-form').elements;
    $('c-title').value = c.title; $('c-desc').value = c.description || ''; f.st.value = l.st; f.th.value = l.th;
  }
  setMood(!c || isNight(c) ? 'night' : 'sweet', !!c);
  $('coupon-sheet').showModal();
}

// ---------- กล่องแจ้งเตือน ----------
const NOTICE = { invite: ['#s-heart', 'dates', 'pending'], accepted: ['#s-hug', 'dates', 'upcoming'], coupon_new: ['#s-ribbon', 'coupons', 'theirs'], coupon_used: ['#s-lips', 'dates', 'upcoming'], day_before: ['#s-moon', 'dates', 'upcoming'], soon: ['#s-candle', 'dates', 'upcoming'] };
let goTo = NOTICE[location.hash.slice(1)] ? location.hash.slice(1) : null;
if (location.hash) history.replaceState(null, '', location.pathname);
function route(kind) { const n = NOTICE[kind]; if (n) { view = n[1]; if (n[1] === 'coupons') ctab = n[2]; else tab = n[2]; } }
function ago(s) {
  const m = Math.max(0, Math.round((Date.now() - new Date(s)) / 6e4));
  return m < 1 ? 'เมื่อกี้' : m < 60 ? `${m} นาทีที่แล้ว` : m < 1440 ? `${Math.floor(m / 60)} ชั่วโมงที่แล้ว` : `${Math.floor(m / 1440)} วันที่แล้ว`;
}
function renderBell() {
  const n = notices.filter((x) => !x.read_at).length;
  $('bell-n').hidden = !n; $('bell-n').textContent = n > 9 ? '9+' : n;
  $('open-bell').setAttribute('aria-label', n ? `แจ้งเตือน ยังไม่อ่าน ${n} รายการ` : 'แจ้งเตือน');
  $('notices').replaceChildren(...(notices.length ? notices.map((x) => h('button', { class: `notice ${x.read_at ? '' : 'new'}`, type: 'button', on: () => { route(x.kind); render(); scrollTo(0, 0); } },
    svgUse(NOTICE[x.kind]?.[0] ?? '#s-heart'), h('span', {}, h('strong', {}, x.title), h('span', {}, x.body), h('small', {}, ago(x.created_at))))) : [empty('ยังไม่มีแจ้งเตือน', '#s-moon')]));
}
async function markRead() {
  const ids = notices.filter((x) => !x.read_at).map((x) => x.id);
  if (!ids.length) return;
  const read_at = new Date().toISOString();
  const { error } = await db.from('sweet_notices').update({ read_at }).in('id', ids);
  if (!error) { notices.forEach((x) => { x.read_at ??= read_at; }); $('bell-n').hidden = true; }
}

// ---------- แจ้งเตือนเข้าเครื่อง (Web Push) ----------
const PUSH_FN = SUPABASE_URL + '/functions/v1/sweet-push';
const PUSH = 'sweettimes.push', HIDE = 'sweettimes.push.hide', LATER = 'sweettimes.push.later', OWNER = 'sweettimes.push.owner';
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
// ค่า PUSH: 'want' = อนุญาตแล้วแต่ยังลงทะเบียนไม่เสร็จ, '1' = เสร็จแล้ว
// หน้าต่างขออนุญาตของ Android ทำให้แอปล็อกกลางคันได้ จึงจำไว้แล้วทำต่อให้เองหลังสแกนนิ้ว
let pushErr = '';
const pushOn = () => canPush && Notification.permission === 'granted' && localStorage.getItem(PUSH) === '1';
// บอกให้ชัดว่าติดขั้นไหน พร้อมรหัสสั้นๆ สำหรับไล่ปัญหา
const fail = (msg, code) => Object.assign(new Error(msg), { shown: `${msg} (${code})` });
async function subscribe() {
  const res = await fetch(PUSH_FN, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY } })
    .catch(() => { throw fail('ติดต่อฟังก์ชัน sweet-push ไม่ได้', 'NET'); });
  if (!res.ok) throw fail(res.status === 404 ? 'ไม่พบฟังก์ชัน sweet-push' : res.status === 401 ? 'ฟังก์ชัน sweet-push ไม่รับกุญแจของแอป' : 'sweet-push อ่านฐานข้อมูลไม่ได้ ตรวจว่ารัน SQL แจ้งเตือนแล้ว', res.status);
  const { publicKey } = await res.json();
  const want = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  // ready ไม่ตอบกลับเลยถ้าตัวทำงานเบื้องหลังติดตั้งไม่ผ่าน จึงกำหนดเวลาไว้
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(fail('ตัวรับแจ้งเตือนในเครื่องยังไม่พร้อม', 'SW')), 15000))]);
  let sub = await reg.pushManager.getSubscription();
  const has = sub?.options?.applicationServerKey;
  if (sub && (!has || String(new Uint8Array(has)) !== String(want))) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want })
    .catch((e) => { throw fail('มือถือสมัครรับแจ้งเตือนไม่ได้', e.name); });
  const { endpoint, keys } = sub.toJSON();
  if (!me) throw new Error('locked');
  const { error } = await db.from('sweet_push_subs').upsert({ endpoint, p256dh: keys.p256dh, auth: keys.auth, nick: me.nick, hide_text: localStorage.getItem(HIDE) === '1', updated_at: new Date().toISOString() }, { onConflict: 'endpoint' });
  if (error) throw fail('บันทึกเครื่องลงฐานข้อมูลไม่ได้', error.code || 'DB');
}
async function finishPush() {
  const first = localStorage.getItem(PUSH) !== '1';
  try {
    // เน็ตมือถือสะดุดตอนเพิ่งเปิดแอปได้บ่อย ลองซ้ำหนึ่งครั้งก่อนบอกว่าไม่สำเร็จ
    await subscribe().catch(async (e) => { if (!me) throw e; await new Promise((ok) => setTimeout(ok, 2500)); if (!me) throw e; await subscribe(); });
    if (!me) return;
    pushErr = ''; localStorage.setItem(PUSH, '1'); localStorage.setItem(OWNER, me.owner);
    if (first && me) { burst(); toast('เปิดแจ้งเตือนแล้ว'); }
  } catch (e) {
    console.warn(e);
    if (me && navigator.onLine) pushErr = e.shown || `เปิดแจ้งเตือนไม่สำเร็จ (${e.name})`;
  }
  if (me) renderPush();
}
async function pushStart(btn) {
  btn.disabled = true;
  try {
    if (await Notification.requestPermission() !== 'granted') { toast('ยังไม่ได้อนุญาต เปิดได้ในการตั้งค่าแจ้งเตือนของเครื่อง'); return; }
    if (localStorage.getItem(PUSH) !== '1') localStorage.setItem(PUSH, 'want');
    localStorage.removeItem(LATER);
    pushErr = '';
    if (me) await finishPush();
  } finally { btn.disabled = false; }
}
async function pushStop() {
  localStorage.removeItem(PUSH); pushErr = '';
  if (!canPush) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await db.from('sweet_push_subs').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}
// ที่อยู่รับแจ้งเตือนเปลี่ยนได้เอง จึงอัปเดตให้ทุกครั้งที่เข้าแอป
async function syncPush() {
  if (!canPush || Notification.permission !== 'granted' || !navigator.onLine) return;
  if (!localStorage.getItem(PUSH)) {
    // เคยสมัครรับไว้แล้วแต่บันทึกไม่ครบ
    const sub = !localStorage.getItem(LATER) && await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!sub) return;
    localStorage.setItem(PUSH, 'want');
  }
  if (me) await finishPush();
}
async function renderPush() {
  const on = pushOn();
  $('push-toggle').hidden = !canPush; $('push-toggle').setAttribute('aria-checked', on);
  $('push-note').textContent = on ? 'เมื่อมีคำชวน มีคนใช้คูปอง และก่อนวันเดต'
    : canPush ? 'ปิดอยู่' : iOS ? 'ติดตั้งแอปลงหน้าจอโฮมก่อน จึงเปิดแจ้งเตือนได้' : 'เบราว์เซอร์นี้ไม่รองรับ';
  $('hide-row').hidden = !on; $('hide-text').checked = localStorage.getItem(HIDE) === '1';
const saved = localStorage.getItem(PUSH), perm = canPush ? Notification.permission : 'denied';
  // saved แต่ยังถามอยู่ = เบราว์เซอร์ลืมการอนุญาต หรือเชื่อมต่อไม่ผ่าน บอกสาเหตุแทนการถามซ้ำเฉยๆ
  const why = pushErr || (saved && perm === 'default' ? 'มือถือยังไม่ได้จำการอนุญาต กดอนุญาตอีกครั้ง (PERM)' : '');
  // ตัวที่ติดตั้งก่อนปรับใหม่เปิดที่ index.html และเป็นคนละแอปในสายตาของ Android จึงไม่อัปเดตและจำสิทธิ์แจ้งเตือนไม่ได้
  const old = standalone && location.pathname.endsWith('/index.html');
  $('ask-yes').hidden = old; $('ask-no').hidden = old;
  if (old) {
    $('ask-title').textContent = 'แอปที่ติดตั้งเป็นตัวเก่า';
    $('ask-text').textContent = 'ลบแอปนี้ออก แล้วเปิด puicuppom.github.io/SweetTime ใน Chrome เพื่อติดตั้งใหม่ แจ้งเตือนจึงจะทำงาน';
    $('ask-push').hidden = false; $('push-toggle').hidden = true;
    $('push-note').textContent = 'ติดตั้งแอปใหม่ก่อน จึงเปิดแจ้งเตือนได้';
    return;
  }
  $('ask-title').textContent = why ? 'แจ้งเตือนยังไม่ทำงาน' : 'เปิดแจ้งเตือนไหม';
  $('ask-text').textContent = why || 'รู้ทันทีเมื่อมีคนชวนเดตหรือใช้คูปอง และเตือนก่อนวันเดต';
  $('ask-yes').textContent = why ? 'ลองใหม่' : 'เปิดแจ้งเตือน';
  $('ask-push').hidden = !canPush || perm === 'denied' || !!localStorage.getItem(LATER) || (!why && (on || !!saved));
}
$('ask-yes').onclick = (e) => pushStart(e.currentTarget);
$('ask-no').onclick = () => { localStorage.setItem(LATER, '1'); renderPush(); };
$('push-toggle').onclick = async (e) => {
  if (!pushOn()) return pushStart(e.currentTarget);
  await pushStop().catch(console.warn); localStorage.removeItem(OWNER); localStorage.setItem(LATER, '1'); toast('ปิดแจ้งเตือนแล้ว'); renderPush();
};
$('hide-text').onchange = (e) => { localStorage.setItem(HIDE, e.target.checked ? '1' : '0'); subscribe().catch((x) => { console.warn(x); toast('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง'); }); };
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type === 'open') { if (me) { route(data.kind); render(); load(); } else goTo = data.kind; }
  if (data?.type === 'refresh' && me) load();
});

// ---------- PWA ----------
let prompt = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function renderInstall() {
  $('get-app').hidden = !!standalone; $('install-row').hidden = !!standalone;
  $('get-btn').hidden = $('install').hidden = !prompt && !moveTo;
  $('get-btn').textContent = $('install').textContent = moveTo ? `เปิดใน ${moveTo}` : 'ติดตั้ง';
  $('get-how').textContent = $('install-note').textContent = moveTo ? `ต้องเปิดหน้านี้ใน ${moveTo} ก่อน จึงติดตั้งได้`
    : prompt ? 'เปิดเต็มจอเหมือนแอปทั่วไป'
    : iOS ? 'กดปุ่มแชร์ใน Safari แล้วเลือก “เพิ่มไปยังหน้าจอโฮม”'
    : 'กดเมนูของเบราว์เซอร์ แล้วเลือก “ติดตั้งแอป” หรือ “เพิ่มลงในหน้าจอหลัก”';
}
async function install() {
  if (moveTo) return openThere();
  if (!prompt) return;
  const p = prompt; prompt = null;
  p.prompt();
  const { outcome } = await p.userChoice;
  renderInstall();
  if (outcome === 'accepted') toast('กำลังติดตั้ง แล้วเปิดจากไอคอนบนหน้าจอได้เลย');
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; renderInstall(); });
$('install').onclick = install; $('get-btn').onclick = install;
renderInstall();

// ---------- แชร์แอป ----------
// แชตแสดงลิงก์เป็นรูป QR ที่แตะได้ ห้ามตัดพารามิเตอร์ท้ายลิงก์: LINE ใช้ตัดสินใจเปิดเบราว์เซอร์ของเครื่อง ซึ่งเป็นที่เดียวที่ติดตั้งได้
const INVITE_URL = 'https://puicuppom.github.io/SweetTime/invite?openExternalBrowser=1';
$('open-share').onclick = () => $('share-sheet').showModal();
$('send-link').onclick = async () => {
  try {
    if (navigator.share) return await navigator.share({ url: INVITE_URL });
    await navigator.clipboard.writeText(INVITE_URL); toast('คัดลอกลิงก์แล้ว วางในแชตได้เลย');
  } catch (e) { if (e.name !== 'AbortError') toast('เปิดหน้าส่งไม่ได้ ลองใหม่อีกครั้ง'); }
};
if (!leaveLine() && location.search) history.replaceState(null, '', location.pathname);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(console.warn);

// เปิดแอปมาต้องยืนยันตัวตนก่อนเสมอ ไม่เข้าให้อัตโนมัติ
showLock(canScan() ? 'scan' : 'password');
autoScan();
