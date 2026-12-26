const CACHE = "koma-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", (e) => {
  if (e.request.url.includes("/api/") || e.request.url.includes("/img")) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
