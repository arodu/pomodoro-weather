// Weather Pomodoro PWA service worker.
// - Precaches the shell (works offline and under a GitHub Pages subpath).
// - External APIs (Open-Meteo, reverse geocoding) go straight to the network;
//   the app caches the latest weather in localStorage.
// IMPORTANT: when changing any shell file, bump VERSION to invalidate the cache.

const VERSION = "clima-pomodoro-pwa-v21";
const SCOPE_URL = new URL("./", self.location.href).href;

const SHELL = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/app.js",
  "./js/config.js",
  "./js/weather.js",
  "./js/pomodoro.js",
  "./js/conuco.js",
  "./js/scene.js",
  "./js/palettes.js",
  "./js/i18n.js",
  "./manifest.webmanifest",
  "./assets/fonts/Fredoka.ttf",
  "./assets/fonts/OFL.txt",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/apple-touch-icon.png",
];

const SHELL_URLS = SHELL.map((p) => new URL(p, SCOPE_URL).href);
const INDEX_URL = new URL("./index.html", SCOPE_URL).href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith("clima-pomodoro-pwa-") && k !== VERSION).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // external APIs: straight to network

  // Navigation: cached shell first, network as fallback; offline fallback to index.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.match(INDEX_URL).then((cached) => cached || fetch(req).catch(() => caches.match(INDEX_URL)))
    );
    return;
  }

  // Same-origin static assets: cache-first with background update.
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
