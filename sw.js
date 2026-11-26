/* Sweet Crumbs service worker
   - App files: network first, so updates show right away; the saved copy is used when offline.
   - Photos and icons: saved copy first (they rarely change), refreshed in the background.
   - Supabase, fonts and anything from another site: never touched or saved here,
     so order data is always live and never stored in this cache.
   Change VERSION when you want to force every phone to drop its old saved files. */
const VERSION = 'sweet-crumbs-v4';
const APP_FILES = ['./', './index.html', './style.css', './script.js', './manifest.json',
  './admin/', './admin/index.html', './admin/manifest.json',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './icons/admin-192.png', './icons/admin-512.png', './icons/admin-apple-touch-icon.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Supabase & other sites: straight to the network

  const isMedia = /\/(images|icons)\//.test(url.pathname);
  if (isMedia) {
    event.respondWith(caches.open(VERSION).then(async cache => {
      const saved = await cache.match(req);
      const fresh = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => saved);
      return saved || fresh;
    }));
    return;
  }

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(async () => (await caches.match(req)) ||
        (req.mode === 'navigate'
          ? caches.match(url.pathname.includes('/admin/') ? './admin/index.html' : './index.html')
          : Response.error()))
  );
});
