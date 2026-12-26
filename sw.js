// Service Worker de Clima Pomodoro PWA.
// - Precachea el shell (funciona offline y bajo subruta de GitHub Pages).
// - Las APIs externas (Open-Meteo, geocodificación inversa) van directas a red;
//   la app cachea el último clima en localStorage.
// IMPORTANTE: al cambiar archivos del shell, sube VERSION para invalidar caché.

const VERSION = "clima-pomodoro-pwa-v3";
const SCOPE_URL = new URL("./", self.location.href).href;

const SHELL = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/app.js",
  "./js/config.js",
  "./js/weather.js",
  "./js/pomodoro.js",
  "./js/scene.js",
  "./js/palettes.js",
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
  if (url.origin !== self.location.origin) return; // APIs externas: red directa

  // Navegación: shell cacheado primero, red como respaldo; fallback offline a index.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.match(INDEX_URL).then((cached) => cached || fetch(req).catch(() => caches.match(INDEX_URL)))
    );
    return;
  }

  // Estáticos same-origin: cache-first con actualización en segundo plano.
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
