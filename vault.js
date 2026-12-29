// ตู้เซฟของเครื่อง: เข้ารหัส session และข้อมูลออฟไลน์ เปิดได้หลังยืนยันตัวตนกับเครื่องเท่านั้น
//  โหมด prf  – กุญแจได้มาจากตัวยืนยันตัวตนของเครื่อง (WebAuthn PRF) ไม่มีกุญแจเก็บอยู่ในเบราว์เซอร์
//  โหมด gate – เครื่องไม่รองรับ PRF: กุญแจแบบส่งออกไม่ได้อยู่ใน IndexedDB และต้องสแกนก่อนจึงหยิบมาใช้
const CFG = 'sweettimes.lock';
const BOX = 'sweettimes.box.';
const enc = new TextEncoder();
const dec = new TextDecoder();
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const sha256 = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

let key = null;        // อยู่ในหน่วยความจำเฉพาะตอนปลดล็อก
let pending = null;    // passkey ที่สร้างแล้วแต่ยังยืนยันไม่ครบ

export const config = () => { try { return JSON.parse(localStorage.getItem(CFG)); } catch { return null; } };
export const isOpen = () => !!key;
export const has = (name) => localStorage.getItem(BOX + name) !== null;
export const close = () => { key = null; };

export async function supported() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); }
  catch { return false; }
}

// ---------- กล่องเข้ารหัส ----------
export async function put(name, value) {
  const k = key;
  if (!k) return;
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, k, enc.encode(JSON.stringify(value)));
  if (key !== k) return;
  let s = '';
  for (const b of new Uint8Array(ct)) s += String.fromCharCode(b);
  try { localStorage.setItem(BOX + name, JSON.stringify({ iv: b64(iv), ct: btoa(s) })); } catch { /* พื้นที่เต็ม */ }
}
export async function get(name) {
  const raw = localStorage.getItem(BOX + name);
  if (!raw || !key) return null;
  const { iv, ct } = JSON.parse(raw);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(name) }, key, unb64(ct));
  return JSON.parse(dec.decode(pt));
}
export const drop = (name) => localStorage.removeItem(BOX + name);

// ---------- IndexedDB (เฉพาะโหมด gate) ----------
const idb = (mode, fn) => new Promise((ok, no) => {
  const open = indexedDB.open('sweettimes', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('keys');
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('keys', mode);
    const req = fn(tx.objectStore('keys'));
    tx.oncomplete = () => { open.result.close(); ok(req.result); };
    tx.onerror = () => { open.result.close(); no(tx.error); };
  };
});

// ---------- WebAuthn ----------
async function keyFromPrf(bytes) {
  const base = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('sweettimes-vault-v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function scan(cred) {
  const res = await navigator.credentials.get({ publicKey: {
    challenge: rand(32), rpId: location.hostname, timeout: 60000, userVerification: 'required',
    allowCredentials: [{ type: 'public-key', id: unb64(cred.id), transports: ['internal'] }],
    extensions: { prf: { eval: { first: unb64(cred.salt) } } },
  } });
  const flags = new Uint8Array(res.response.authenticatorData)[32];
  if (!(flags & 0x04)) throw new Error('not-verified');
  return res.getClientExtensionResults().prf?.results?.first ?? null;
}

export async function unlock() {
  const cfg = config();
  const prf = await scan(cfg);
  const k = cfg.mode === 'prf' ? (prf && await keyFromPrf(prf)) : await idb('readonly', (s) => s.get('vault'));
  if (!k) throw new Error('no-key');
  key = k;
}

export async function enroll(owner, nick) {
  const cfg = config();
  if (cfg && cfg.owner === owner) return unlock();   // เคยตั้งไว้แล้ว ใช้อันเดิม

  let prf = null;
  if (!pending || pending.owner !== owner) {
    const salt = rand(32);
    const userId = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('sweettimes:' + owner)));
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: rand(32), timeout: 60000,
      rp: { id: location.hostname, name: 'Sweet Times' },
      user: { id: userId, name: `Sweet Times (${nick})`, displayName: nick },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
      extensions: { prf: { eval: { first: salt } } },
    } });
    pending = { owner, id: b64(cred.rawId), salt: b64(salt) };
    const ext = cred.getClientExtensionResults().prf;
    prf = ext?.results?.first ?? null;
    pending.gate = !prf && !ext?.enabled;
  }
  if (!prf && !pending.gate) prf = await scan(pending);

  let k;
  if (prf) k = await keyFromPrf(prf);
  else {
    k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idb('readwrite', (s) => s.put(k, 'vault'));
  }
  wipe();
  localStorage.setItem(CFG, JSON.stringify({ v: 1, mode: prf ? 'prf' : 'gate', owner, nick, id: pending.id, salt: pending.salt }));
  pending = null;
  key = k;
}

export function wipe() {
  Object.keys(localStorage).filter((k) => k.startsWith(BOX)).forEach((k) => localStorage.removeItem(k));
}
export async function forget() {
  wipe();
  localStorage.removeItem(CFG);
  key = null;
  await idb('readwrite', (s) => s.delete('vault')).catch(() => {});
}
