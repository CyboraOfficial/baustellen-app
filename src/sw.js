/* Service Worker der Web-/Handy-Version (nicht in Electron aktiv). */
import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { OFFLINE_FILE_CACHE, isPocketBaseFileUrl, normalizeFileCacheUrl } from "./offlineCache.mjs";

self.skipWaiting();
// Übernimmt die bereits geöffnete App erst im activate-Ereignis (auch bei der Erstinstallation).
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// App-Shell offline starten; PocketBase-API und Admin-Oberfläche nie umleiten.
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), {
  denylist: [/^\/api\//, /^\/_\//]
}));

// Dateien sichtbarer Baustellen: zuerst aus dem Offline-Speicher, sonst aus dem Netz.
// Geschrieben wird der Speicher ausschließlich von der App (Abgleich der sichtbaren Dateien).
registerRoute(
  ({ request, url }) => request.method === "GET" && isPocketBaseFileUrl(url.href),
  async ({ request }) => {
    const cache = await caches.open(OFFLINE_FILE_CACHE);
    const cached = await cache.match(normalizeFileCacheUrl(request.url));
    if (cached) return cached;
    return fetch(request);
  }
);
