/* global self, caches, fetch, URL */
/* Cache-First Service Worker strictly for card artwork & card back.
 * Never intercepts WebSocket traffic, game actions, or API JSON endpoints.
 */
const CACHE_NAME = 'vanguard-card-images-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('vanguard-card-images-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isCardImage =
    url.pathname.startsWith('/api/admin/images/') || url.pathname === '/card-back.webp';
  if (!isCardImage) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;
      const networkResp = await fetch(req);
      if (networkResp.ok) {
        cache.put(req, networkResp.clone()).catch(() => {});
      }
      return networkResp;
    }),
  );
});
