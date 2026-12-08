/* SupersmartX Studio service worker.
 *
 * Deliberately minimal. It exists so an installed app opens instead of
 * showing the browser network-error page when connectivity drops. It is
 * not an offline mode: recording, playback, exports, billing and auth all
 * need the network and must fail loudly when it is gone.
 *
 * Rules, in order of importance:
 *   1. Never cache an API response. Those carry per-user data and
 *      entitlements; a stale copy could show one account another's data
 *      or grant access after a subscription ended.
 *   2. Never cache a navigated HTML document. Pages are auth-dependent and
 *      carry a per-request CSP nonce, so a cached copy is broken anyway.
 *   3. Cache only immutable, content-hashed build assets under
 *      /_next/static/ - those never change under a fixed URL.
 *   4. Everything else goes straight to the network.
 */

const CACHE_NAME = 'smartx-v1';
const OFFLINE_URL = '/offline';
const PRECACHE = [OFFLINE_URL];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      // Take over on the next navigation instead of waiting for every tab
      // to close. Safe because this worker owns no state beyond a cache
      // that activation rewrites.
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Rule 1: user data and entitlements are never served from cache.
  if (url.pathname.startsWith('/api/')) return;

  // Rule 3: hashed build output. Cache-first is safe and keeps repeat
  // navigations fast; a miss is filled from the network.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // Rule 2: documents are network-only. Without a network the user gets the
  // offline explanation, never a stale copy of a signed-in page.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match(OFFLINE_URL).then((cached) => cached || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }))
      )
    );
  }
});
