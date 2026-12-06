const CACHE = "fintrack-shell-v7";
const APP_SHELL = ["/", "/manifest.webmanifest"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", event => event.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));
self.addEventListener("fetch", event => {
  const requestUrl = new URL(event.request.url);
  // Never cache authenticated/API responses. Caching these can expose stale staff
  // data after logout and can make permission changes appear not to take effect.
  if (event.request.method !== "GET" || requestUrl.origin !== location.origin || requestUrl.pathname.startsWith("/api/")) return;
  // Videos stream with range requests, which the Cache API cannot store; let the browser fetch them directly.
  if (requestUrl.pathname.startsWith("/videos/")) return;
  event.respondWith(fetch(event.request).then(response => {
    const copy = response.clone();
    caches.open(CACHE).then(cache => cache.put(event.request, copy));
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match("/"))));
});
