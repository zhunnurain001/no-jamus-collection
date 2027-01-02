// Service worker: makes the app open instantly and work offline.
// Supabase API calls are NEVER cached here (data lives in IndexedDB, managed by the app).
const VERSION = 'nj-v1.6.0';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './app.css',
  './app.js', './paydata.js', './payroll.js', './mypay.js', './photo.js',
  './backup.js',
  './config.js',
  './customers.js',
  './domain.js',
  './home.js',
  './idb.js',
  './measure.js',
  './more.js', './bookings.js', './online.js',
  './notif.js',
  './orders.js',
  './parts.js',
  './payments.js',
  './reports.js',
  './schedule.js',
  './staff.js', './webteam.js', './trainees.js', './webshop.js',
  './store.js',
  './ui.js',
  './util.js',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  'https://cdn.jsdelivr.net/npm/lucide@1.94.0/dist/umd/lucide.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.supabase.in')) return; // never cache API / storage
  if (url.pathname.endsWith('/config.js')) { e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); return r; }).catch(() => caches.match(req))); return; }
  if (req.mode === 'navigate') { // app shell, network first so updates arrive, cache as fallback
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put('./index.html', copy)); return r; }).catch(() => caches.match('./index.html')));
    return;
  }
  // Same-origin files: stale-while-revalidate. CDN libraries: cache first.
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => (l[0] ? l[0].focus() : self.clients.openWindow('./'))));
});
