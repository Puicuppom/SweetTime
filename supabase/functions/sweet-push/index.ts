// @ts-nocheck
// Sweet Times: ส่งแจ้งเตือนเข้ามือถือ (Web Push) วางใน Supabase > Edge Functions ชื่อ sweet-push
// ไม่ต้องตั้งค่ากุญแจใดๆ สร้างเองครั้งแรกและเก็บในตาราง sweet_vapid
const URL_ = Deno.env.get('SUPABASE_URL');
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const APP = 'https://puicuppom.github.io/SweetTime/';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const enc = new TextEncoder();
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function db(path, init = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...init.headers } });
  if (!r.ok) throw new Error(`db ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function vapid() {
  const read = async () => (await db('sweet_vapid?select=public_key,private_jwk&id=eq.1'))[0];
  const row = await read();
  if (row) return row;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  await db('sweet_vapid?on_conflict=id', {
    method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' },
    body: JSON.stringify({ id: 1, public_key: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), private_jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) }),
  });
  return read();
}

async function vapidHeader(endpoint, v) {
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: APP })));
  const key = await crypto.subtle.importKey('jwk', v.private_jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.public_key}`;
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
// RFC 8291: ข้อความเข้ารหัสให้เครื่องปลายทางเปิดได้เครื่องเดียว
async function encrypt(sub, text) {
  const ua = unb64u(sub.p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, pair.privateKey, 256));
  const ikm = await hkdf(unb64u(sub.auth), secret, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), as, ct);
}

async function push(sub, n, v) {
  const msg = sub.hide_text ? { title: 'Sweet Times', body: 'มีเรื่องน่ารักรออยู่ เปิดแอปดูได้เลย' } : { title: n.title, body: n.body };
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidHeader(sub.endpoint, v), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: await encrypt(sub, JSON.stringify({ ...msg, tag: `n${n.id}`, kind: n.kind })),
  });
  await r.body?.cancel();
  // เครื่องที่ถอนแอปหรือปิดแจ้งเตือนแล้ว
  if (r.status === 404 || r.status === 410) await db(`sweet_push_subs?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: 'DELETE' });
  return r.status;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const v = await vapid();
    if (req.method === 'GET') return json({ publicKey: v.public_key });
    const notices = await db('rpc/sweet_claim', { method: 'POST', body: '{}' });
    if (!notices.length) return json({ sent: 0 });
    const subs = await db('sweet_push_subs?select=endpoint,p256dh,auth,nick,hide_text');
    let sent = 0;
    for (const n of notices) {
      const codes = await Promise.all(subs.filter((s) => s.nick === n.to_nick).map((s) => push(s, n, v).catch((e) => { console.error(String(e)); return 599; })));
      sent += codes.filter((c) => c < 300).length;
      codes.filter((c) => c >= 300).forEach((c) => console.error('push', c));
      // ส่งไม่ได้สักเครื่องเพราะปัญหาชั่วคราว: คืนคิวให้ลองใหม่นาทีหน้า
      if (codes.length && codes.every((c) => c >= 500 || c === 429)) await db(`sweet_notices?id=eq.${n.id}`, { method: 'PATCH', body: '{"pushed_at":null}' });
    }
    return json({ sent });
  } catch (e) {
    console.error(e);
    return json({ error: 'failed' }, 500);
  }
});
