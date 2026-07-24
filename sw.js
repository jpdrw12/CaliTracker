const CACHE = 'calitrack-v10';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './assets/ding.mp3',
  './css/base.css',
  './css/components.css',
  './css/workout.css',
  './css/meals.css',
  './css/schedule.css',
  './css/notes.css',
  './css/today.css',
  './css/data.css',
  './css/body.css',
  './css/challenges.css',
  './js/state.js',
  './js/calitrack-lowambition.js',
  './js/utils.js',
  './js/workout.js',
  './js/meals.js',
  './js/schedule.js',
  './js/notes.js',
  './js/data.js',
  './js/today.js',
  './js/body.js',
  './js/challenges.js',
  './js/summary.js',
  './js/init.js',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first (bypassing HTTP cache), fall back to SW cache only if offline
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-store' })
      .then(res => {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});

// Low-ambition reminders: tapping a nudge focuses/opens the app.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './index.html';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ('focus' in w) return w.focus();
    if (clients.openWindow) return clients.openWindow(url);
  }));
});

// Stub for a future Web Push server (Layer 3). No server exists today — data
// never leaves the device. Kept so a real push payload would Just Work later.
self.addEventListener('push', (event) => {
  let body = 'Time for your set — 1 set keeps the streak alive.';
  try { if (event.data) body = event.data.text(); } catch (e) {}
  event.waitUntil(self.registration.showNotification('CaliTrack', {
    body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'ct-nudge', data: { url: './index.html' }
  }));
});
