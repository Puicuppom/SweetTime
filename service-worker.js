// เก็บเฉพาะไฟล์ของแอป ไม่เก็บข้อมูลนัดหมายหรือข้อมูลล็อกอิน
const PREFIX = 'sweet-times-';
const CACHE = PREFIX + 'v2';
const SHELL = [
  './', 'styles.css', 'app.js', 'vault.js', 'effects.js', 'manifest.json',
  'vendor/supabase-2.121.0.js',
  'fonts/mali-thai-400-normal.woff2', 'fonts/mali-latin-400-normal.woff2',
  'fonts/mali-thai-600-normal.woff2', 'fonts/mali-latin-600-normal.woff2',
  'fonts/mali-thai-700-normal.woff2', 'fonts/mali-latin-700-normal.woff2',
  'icons/icon.svg', 'icons/icon-192.png',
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
  const key = req.mode === 'navigate' ? './' : req;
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
