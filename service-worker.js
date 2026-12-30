// เก็บเฉพาะไฟล์ของแอป ไม่เก็บข้อมูลนัดหมายหรือข้อมูลล็อกอิน
const PREFIX = 'sweet-times-';
const CACHE = PREFIX + 'v16';
const SHELL = [
  './', 'styles.css', 'app.js', 'vault.js', 'effects.js', 'platform.js', 'manifest.json',
  'vendor/supabase-2.121.0.js',
  'fonts/mali-thai-400-normal.woff2', 'fonts/mali-latin-400-normal.woff2',
  'fonts/mali-thai-600-normal.woff2', 'fonts/mali-latin-600-normal.woff2',
  'fonts/mali-thai-700-normal.woff2', 'fonts/mali-latin-700-normal.woff2',
  'icons/pn.svg', 'icons/pn-192.png', 'icons/qr.svg', 'icons/badge.png',
];
const STATIC = /\/(vendor|fonts|icons)\//;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  // โดเมน github.io ใช้ร่วมกับแอปอื่น จึงลบเฉพาะแคชของ Sweet Times
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  // หน้าแอปเก็บไว้ที่ './' เท่านั้น หน้าอื่น (การ์ดเชิญ) ต้องไม่ไปทับ
  const path = new URL(req.url).pathname, root = new URL('./', self.registration.scope).pathname;
  const key = req.mode === 'navigate' && (path === root || path === root + 'index.html') ? './' : req;
  const hit = await cache.match(key, { ignoreSearch: true });
  const net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  if (!hit) return net;
  net.catch(() => {});
  const slow = new Promise((r) => setTimeout(() => r(hit), 3000));
  return Promise.race([net.catch(() => hit), slow]);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;
  if (STATIC.test(url.pathname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
  } else {
    e.respondWith(networkFirst(e.request));
  }
});

// ---------- แจ้งเตือน (ทำงานแม้ปิดแอปอยู่) ----------
self.addEventListener('push', (e) => {
  let n = {};
  try { n = e.data.json(); } catch { /* ไม่มีข้อความ */ }
  e.waitUntil((async () => {
    await self.registration.showNotification(n.title || 'Sweet Times', {
      body: n.body || '', tag: n.tag || 'sweet', icon: 'icons/pn-192.png', badge: 'icons/badge.png',
      lang: 'th', vibrate: [80, 60, 80], data: { kind: n.kind || '' },
    });
    await self.navigator.setAppBadge?.().catch(() => {});
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'refresh' });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { kind } = e.notification.data || {};
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window' });
    const win = wins.find((c) => c.url.startsWith(self.registration.scope));
    if (win) { win.postMessage({ type: 'open', kind }); return win.focus(); }
    return self.clients.openWindow('./#' + encodeURIComponent(kind || ''));
  })());
});
