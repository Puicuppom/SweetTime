import * as vault from './vault.js';
import { burst, setAmbient } from './effects.js';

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
let dates = [], coupons = [], loaded = false;
let tab = 'upcoming', view = 'dates';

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
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
  s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
  u.setAttribute('href', '#i-' + name); s.append(u);
  return s;
}
let toastTimer;
function toast(msg) {
  const t = $('toast');
  if (t.matches(':popover-open')) t.hidePopover();
  t.textContent = msg; t.showPopover();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidePopover(), 3200);
}
// ฐานข้อมูลเก็บเวลาตามที่พิมพ์ (เวลาไทย) จึงตัดเขตเวลาท้ายข้อความออกก่อนอ่าน
const parse = (s) => new Date(String(s).replace(' ', 'T').replace(/(Z|[+-]\d\d(:?\d\d)?)$/, ''));
const time = (d) => d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
const fullDate = (d) => d.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long' });

// ---------- หน้าล็อก ----------
function showLock(mode, hint) {
  const l = $('lock');
  l.hidden = false; l.classList.remove('leave');
  $('scan-btn').classList.remove('open', 'busy');
  $('app').hidden = true;
  $('lock-scan').hidden = mode !== 'scan';
  $('login-form').hidden = mode === 'scan';
  $('use-scan').hidden = !canScan();
  if (mode === 'scan') $('scan-hint').textContent = hint || 'แตะหัวใจ แล้วสแกนลายนิ้วมือ';
  else $('login-error').textContent = hint || '';
  setAmbient(true);
}
const canScan = () => !!vault.config() && vault.has(SESSION);

function lock() {
  locked = true; me = null; loaded = false; mem.clear(); vault.close();
  db.auth.stopAutoRefresh();
  dates = []; coupons = [];
  for (const id of ['dates', 'partner-coupons', 'my-coupons', 'next', 'hello']) $(id).replaceChildren();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('password').value = '';
  showLock(canScan() ? 'scan' : 'password');
}

let scanning = false;
$('scan-btn').onclick = async () => {
  if (scanning) return;
  scanning = true; $('scan-btn').classList.add('busy');
  try {
    await vault.unlock();
    const raw = await vault.get(SESSION);
    const s = JSON.parse(raw);
    const owner = await vault.sha256(s.user.email.trim().toLowerCase());
    if (!MEMBERS[owner]) throw new Error('not-member');
    locked = false; mem.set(SESSION, raw);
    await enter(s.user, owner);
  } catch (e) {
    console.warn(e.name, e.message);
    vault.close(); mem.clear(); locked = true;
    $('scan-hint').textContent = e.name === 'NotAllowedError'
      ? 'ยังไม่ได้สแกน แตะหัวใจเพื่อลองอีกครั้ง'
      : 'เปิดด้วยลายนิ้วมือไม่ได้ ใช้รหัสผ่านแทนได้เลย';
  } finally { scanning = false; $('scan-btn').classList.remove('busy'); }
};
$('use-password').onclick = () => { showLock('password'); $('email').focus(); };
$('use-scan').onclick = () => showLock('scan');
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
    await enter(data.user, owner);
    if (!vault.isOpen() && await vault.supported()) { $('enroll-error').textContent = ''; $('enroll-sheet').showModal(); }
  } finally { btn.disabled = false; }
};

async function enter(user, owner) {
  const nick = MEMBERS[owner];
  me = { id: user.id, owner, nick, partner: nick === 'Pui' ? 'Noon' : 'Pui' };
  const cached = await vault.get('data').catch(() => null);
  if (cached) { ({ dates, coupons } = cached); loaded = true; }
  $('hello').textContent = `สวัสดี ${nick}`;
  $('h-partner').textContent = `คูปองจาก ${me.partner}`;
  $('h-mine').textContent = `คูปองที่ให้ ${me.partner}`;
  view = 'dates'; tab = 'upcoming';
  render();
  $('app').hidden = false; scrollTo(0, 0);
  $('scan-btn').classList.add('open');
  const l = $('lock');
  l.classList.add('leave');
  setAmbient(false); burst($('lock-scan').hidden ? null : $('scan-btn'));
  setTimeout(() => { if (me) l.hidden = true; }, 850);
  db.auth.startAutoRefresh();
  load();
}

// ---------- ลายนิ้วมือ ----------
async function enroll() {
  await vault.enroll(me.owner, me.nick);
  await vault.put(SESSION, mem.get(SESSION));
  if (loaded) await vault.put('data', { dates, coupons });
  navigator.storage?.persist?.();
}
$('enroll-btn').onclick = async (e) => {
  e.target.disabled = true; $('enroll-error').textContent = '';
  try { await enroll(); $('enroll-sheet').close(); burst(); toast('เปิดใช้ลายนิ้วมือแล้ว'); }
  catch (x) {
    console.warn(x);
    $('enroll-error').textContent = x.name === 'NotAllowedError' ? 'ยังไม่ได้ยืนยัน แตะปุ่มเพื่อลองอีกครั้ง' : 'เครื่องนี้เปิดใช้ไม่สำเร็จ ลองอีกครั้งหรือใช้รหัสผ่านไปก่อน';
    // passkey เดิมถูกลบจากเครื่องแล้ว: ครั้งถัดไปจะสร้างใหม่
    if (vault.config() && !vault.isOpen()) await vault.forget();
  } finally { e.target.disabled = false; }
};
async function renderBio() {
  const on = vault.isOpen(), ok = on || await vault.supported();
  $('bio-state').textContent = on ? 'เปิดอยู่ ต้องสแกนทุกครั้งที่เข้าแอป' : ok ? 'ปิดอยู่ ต้องใส่รหัสผ่านทุกครั้ง' : 'เครื่องหรือเบราว์เซอร์นี้ไม่รองรับ';
  $('bio-toggle').hidden = !ok;
  $('bio-toggle').textContent = on ? 'เลิกใช้' : 'เปิดใช้';
}
$('bio-toggle').onclick = async () => {
  if (vault.isOpen()) { await vault.forget(); toast('ปิดลายนิ้วมือแล้ว'); renderBio(); }
  else { $('settings-sheet').close(); $('enroll-error').textContent = ''; $('enroll-sheet').showModal(); }
};

// ---------- ล็อกเมื่อออกจากแอป ----------
const DELAY = 'sweettimes.delay';
const delay = () => Number(localStorage.getItem(DELAY) ?? 60);
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); if (me) $('cover').hidden = false; return; }
  if (me && !scanning && !$('enroll-btn').disabled && Date.now() - hiddenAt >= delay() * 1000) lock();
  else if (me) load();
  $('cover').hidden = true;
});
addEventListener('pageshow', (e) => { if (e.persisted && me && Date.now() - hiddenAt >= delay() * 1000) lock(); });

// ---------- ข้อมูล ----------
let loading = null;
function load() {
  loading ??= (async () => {
    const who = me;
    const { data: { session }, error } = await db.auth.getSession();
    if (me !== who || !me) return;
    if (!session) {
      if (!navigator.onLine || error?.name === 'AuthRetryableFetchError') return offline();
      vault.drop(SESSION); lock();
      $('login-error').textContent = 'หมดเวลาการเข้าสู่ระบบ ใส่รหัสผ่านอีกครั้ง';
      return;
    }
    const [a, b] = await Promise.all([
      db.from('sweet_dates').select('*').order('event_datetime', { ascending: true }),
      db.from('sweet_coupons').select('*').order('is_used', { ascending: true }).order('created_at', { ascending: false }),
    ]);
    if (me !== who) return;
    if (a.error || b.error) { console.warn(a.error || b.error); return offline(); }
    dates = a.data; coupons = b.data; loaded = true;
    render();
    await vault.put('data', { dates, coupons });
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
function render() {
  if (!me) return;
  const g = groups();
  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.tab === tab);
    b.querySelector('b').textContent = loaded ? g[b.dataset.tab].length : '';
  });
  document.querySelectorAll('[data-view]').forEach((b) => b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('view-dates').hidden = view !== 'dates';
  $('view-coupons').hidden = view !== 'coupons';
  $('add').setAttribute('aria-label', view === 'dates' ? 'สร้างนัดหมาย' : 'สร้างคูปอง');
  renderNext(g);
  if (!loaded) {
    const box = () => failedLoad
      ? h('div', { class: 'empty' }, 'โหลดข้อมูลไม่ได้', h('br'), h('button', { class: 'btn quiet', type: 'button', on: () => { failedLoad = false; render(); load(); } }, 'ลองใหม่'))
      : h('div', { class: 'empty' }, 'กำลังโหลด…');
    $('dates').replaceChildren(box()); $('partner-coupons').replaceChildren(box()); $('my-coupons').replaceChildren();
    return;
  }
  const none = { upcoming: 'ยังไม่มีนัดที่ตอบรับแล้ว กดปุ่ม + เพื่อชวนไปเดต', pending: 'ไม่มีคำชวนที่รอตอบ', past: 'เดตที่ผ่านไปแล้วจะมาเก็บไว้ตรงนี้' };
  $('dates').replaceChildren(...(g[tab].length ? g[tab].map(pass) : [h('p', { class: 'empty' }, none[tab])]));
  const theirs = coupons.filter((c) => c.creator_name !== me.nick), mine = coupons.filter((c) => c.creator_name === me.nick);
  $('partner-coupons').replaceChildren(...(theirs.length ? theirs.map((c) => couponCard(c, false)) : [h('p', { class: 'empty' }, `ยังไม่มีคูปองจาก ${me.partner}`)]));
  $('my-coupons').replaceChildren(...(mine.length ? mine.map((c) => couponCard(c, true)) : [h('p', { class: 'empty' }, `กดปุ่ม + เพื่อสร้างคูปองให้ ${me.partner}`)]));
}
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
  const see = ask > 0 && tab !== 'pending' && h('button', { class: 'btn', type: 'button', on: () => { view = 'dates'; tab = 'pending'; render(); } }, `มี ${ask} คำชวนรอคุณตอบ`);
  if (n) {
    const d = parse(n.event_datetime);
    box.replaceChildren(h('p', { class: 'count' }, countdown(d)), h('p', { class: 'what' }, n.title), h('p', {}, `${fullDate(d)} ${time(d)}`), see || '');
  } else {
    box.replaceChildren(h('p', { class: 'count' }, 'ไปไหนกันดี'), h('p', { class: 'what' }, 'ยังไม่มีเดตครั้งต่อไป'),
      see || h('button', { class: 'btn', type: 'button', on: () => openDate() }, `ชวน ${me.partner} ไปเดต`));
  }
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
          : h('span', { class: 'state' }, wait ? (old ? 'ไม่ได้ตอบ' : `รอ ${d.creator_name === me.nick ? me.partner : me.nick} ตอบ`) : old ? 'ไปด้วยกันแล้ว' : 'ตอบรับแล้ว'),
        h('button', { class: 'bin', type: 'button', 'aria-label': `ลบนัด ${d.title}`, on: () => remove('sweet_dates', d) }, icon('trash')))));
}
function couponCard(c, mine) {
  const card = h('article', { class: `coupon ${mine ? 'mine' : ''} ${c.is_used ? 'used' : ''}` });
  const turn = () => {
    const on = card.classList.toggle('turned');
    front.inert = on; back.inert = !on;
    (on ? back.querySelector('button') : front).focus({ preventScroll: true });
  };
  const print = icon('print');
  const front = h('button', { class: 'face front', type: 'button', on: turn }, print, h('span', { class: 'big' }, c.title), h('small', {}, c.is_used ? 'ใช้แล้ว' : 'พร้อมใช้ แตะเพื่อดูรายละเอียด'));
  const back = h('div', { class: 'face back' }, h('p', {}, c.description || ''),
    h('div', { class: 'acts' },
      h('button', { class: 'btn small', type: 'button', on: turn }, 'พลิกกลับ'),
      !mine && !c.is_used && h('button', { class: 'btn primary', type: 'button', on: () => openDate(c.id) }, 'ใช้คูปองนี้'),
      h('button', { class: 'bin', type: 'button', 'aria-label': `ลบคูปอง ${c.title}`, on: () => remove('sweet_coupons', c) }, icon('trash'))));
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
function remove(table, row) {
  $('cf-h').textContent = table === 'sweet_dates' ? 'ลบนัดหมายนี้ไหม' : 'ลบคูปองนี้ไหม';
  $('cf-p').textContent = `“${row.title}” จะหายไปจากทั้งสองเครื่องและกู้คืนไม่ได้`;
  onConfirm = async () => { if (await write(db.from(table).delete().eq('id', row.id))) { toast('ลบแล้ว'); await reload(); } };
  $('confirm-sheet').showModal();
}
$('cf-ok').onclick = async (e) => { e.target.disabled = true; await onConfirm?.(); e.target.disabled = false; if ($('confirm-sheet').open) $('confirm-sheet').close(); };

function openDate(couponId) {
  $('date-form').reset();
  const ready = coupons.filter((c) => c.creator_name === me.partner && !c.is_used);
  $('coupon-pick').hidden = !ready.length;
  $('coupon').replaceChildren(h('option', { value: '' }, 'ไม่ใช้คูปอง'), ...ready.map((c) => h('option', { value: c.id }, c.title)));
  if (couponId != null) { $('coupon').value = String(couponId); $('title').value = ready.find((c) => c.id === couponId)?.title ?? ''; }
  $('date-sheet').showModal();
}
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
      creator_id: me.id, creator_name: me.nick, title: $('title').value.trim(), event_datetime: $('when').value,
      invitee_id: USER_IDS[me.partner], status: cid ? 'accepted' : 'pending',
    }]));
    if (!ok) return;
    const used = !cid || await write(db.from('sweet_coupons').update({ is_used: true, used_at: new Date().toISOString() }).eq('id', cid));
    $('date-sheet').close();
    view = 'dates'; tab = cid ? 'upcoming' : 'pending';
    burst(); toast(!used ? 'สร้างนัดแล้ว แต่คูปองยังไม่ถูกตัด' : cid ? 'ใช้คูปองแล้ว นัดเรียบร้อย' : `ส่งคำชวนให้ ${me.partner} แล้ว`);
    await reload();
  });
};
$('coupon-form').onsubmit = (e) => {
  e.preventDefault();
  busy(e.target, async () => {
    if (!await write(db.from('sweet_coupons').insert([{ creator_name: me.nick, title: $('c-title').value.trim(), description: $('c-desc').value.trim(), background_class: 'bg-mindy-heart' }]))) return;
    $('coupon-sheet').close(); burst(); toast(`สร้างคูปองให้ ${me.partner} แล้ว`);
    await reload();
  });
};

document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; render(); }; });
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => { view = b.dataset.view; render(); scrollTo(0, 0); }; });
$('add').onclick = () => { if (view === 'dates') openDate(); else { $('coupon-form').reset(); $('coupon-sheet').showModal(); } };
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});
$('open-settings').onclick = () => { $('delay').value = String(delay()); renderBio(); $('settings-sheet').showModal(); };
$('delay').onchange = (e) => localStorage.setItem(DELAY, e.target.value);
$('lock-now').onclick = lock;
$('logout').onclick = async () => {
  await db.auth.signOut({ scope: 'local' }).catch(() => {});
  vault.wipe(); lock();
};
// นับถอยหลังทุก 20 วินาที และย้ายนัดที่เลยเวลาไปแท็บความทรงจำ
let shown = '';
setInterval(() => {
  if (!me || !loaded || document.hidden) return;
  const g = groups(), sig = `${g.upcoming.length}/${g.past.length}`;
  if (shown && sig !== shown && view === 'dates') render(); else renderNext(g);
  shown = sig;
}, 20000);

// ---------- PWA ----------
let prompt = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (!standalone && /iPhone|iPad/.test(navigator.userAgent)) {
  $('install-row').hidden = false; $('install').hidden = true;
  $('install-note').textContent = 'กดปุ่มแชร์ใน Safari แล้วเลือก “เพิ่มไปยังหน้าจอโฮม”';
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; $('install-row').hidden = false; $('install-note').textContent = 'เปิดเต็มจอเหมือนแอปทั่วไป'; });
$('install').onclick = async () => { if (!prompt) return; prompt.prompt(); await prompt.userChoice; prompt = null; $('install-row').hidden = true; };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(console.warn);

// เปิดแอปมาต้องยืนยันตัวตนก่อนเสมอ ไม่เข้าให้อัตโนมัติ
showLock(canScan() ? 'scan' : 'password');
