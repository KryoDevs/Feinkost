/* Feinkost Foodtruck — service worker mínimo (PWA instalable + offline básico).
 *
 * Estrategia:
 * - HTML y JS/CSS: red primero (siempre la versión nueva); si no hay red, caché.
 * - Fotos, iconos y fuentes locales: caché primero (cambian poco).
 * - El carrito vive en localStorage, no aquí.
 * Subir VERSION cuando cambie la lista de assets precacheados.
 */
const VERSION = "v15";
const CACHE = `feinkost-${VERSION}`;

const PRECACHE = [
  "/",
  "/index.html",
  "/styles.css",
  "/theme-init.js",
  "/theme.js",
  "/app.js",
  "/api-client.js",
  "/order-state.js",
  "/menu-editor.js",
  "/manifest.webmanifest",
  "/logo.png",
  "/og-image.png",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
  "/terminos.html",
  "/privacidad.html",
  "/legal.js",
  "/fonts/calistoga-latin-400-normal.woff2",
  "/fonts/hanken-grotesk-latin-wght-normal.woff2",
  "/fonts/hanken-grotesk-latin-wght-italic.woff2",
  "/fonts/space-mono-latin-400-normal.woff2",
  "/fonts/space-mono-latin-700-normal.woff2",
  "/photos/california.webp",
  "/photos/futomaki.webp",
  "/photos/kaito.webp",
  "/photos/avocado.webp",
  "/photos/kuliichi.webp",
  "/photos/sakura.webp",
  "/photos/golden.webp",
  "/photos/handroll-queso.webp",
  "/photos/handrolls.webp",
  "/photos/handroll-kilo.webp",
  "/photos/onigiri.webp",
  "/photos/kimbap.webp",
  "/photos/sushiburger.webp",
  "/photos/ramen.webp",
  "/photos/pollopicante.webp",
  "/photos/dobladita-queso-pollo.webp",
  "/photos/dobladita-jamon-queso.webp",
  "/photos/dobladita-churrasco.webp",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
      .catch(() => {})
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isAsset = url =>
  /\.(webp|png|jpe?g|svg|ico|woff2?)$/i.test(url.pathname);

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // No interceptar otros orígenes (WhatsApp, Maps, Waze, Instagram…)
  if (url.origin !== self.location.origin) return;
  // La API de pedidos siempre va a la red: nunca se sirve desde caché.
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate" || req.destination === "document") {
    // HTML: red primero, caché si falla. Se guarda bajo su ruta real para que
    // cada página (portada, legales) tenga su propia copia offline.
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(url.pathname, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(url.pathname).then(hit => hit || caches.match("/index.html"))
        )
    );
    return;
  }

  if (isAsset(url)) {
    // Assets: caché primero, si no está va a red y se guarda
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  // JS/CSS/manifest: red primero con fallback a caché
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
