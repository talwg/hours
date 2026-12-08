// Service worker: עבודה בלי אינטרנט + תזכורת דיווח
const CACHE = 'hours-shell-v1';
const META = 'hours-meta';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'xlsx.js', 'sync.js', 'firebase-config.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== META).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// מציג מהמטמון מיד, ומעדכן ברקע (הגרסה החדשה תופיע בפתיחה הבאה)
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const sameOrigin = url.origin === location.origin;
  const firebaseSdk = url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/');
  if (!sameOrigin && !firebaseSdk) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const cached = await c.match(e.request, { ignoreSearch: sameOrigin });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => cached);
    if (cached) { e.waitUntil(net); return cached; }
    return net;
  }));
});

// ---- תזכורת ----
const dk = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
async function checkReminder() {
  const c = await caches.open(META);
  const r = await c.match('./__reminder');
  if (!r) return;
  const s = await r.json();
  const now = new Date(), key = dk(now);
  if (!s.enabled || !(s.workdays || []).includes(now.getDay()) || now.getHours() < s.hour) return;
  if (s.reportedDate === key || s.notifiedDate === key) return;
  await self.registration.showNotification('דיווח שעות', {
    body: 'עוד לא דיווחת שעות היום', icon: 'icons/icon-192.png', tag: 'hours-reminder', lang: 'he', dir: 'rtl'
  });
  s.notifiedDate = key;
  await c.put('./__reminder', new Response(JSON.stringify(s), { headers: { 'Content-Type': 'application/json' } }));
}
self.addEventListener('periodicsync', e => { if (e.tag === 'hours-reminder') e.waitUntil(checkReminder()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});
