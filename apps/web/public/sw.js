/*
 * Service worker de la web app (F1-29). Reglas:
 * - La API (/api/) nunca pasa por la caché: los datos siempre vienen del servidor.
 * - /assets/ lleva hash en el nombre: primero la caché (no gasta datos), y se guarda al bajarlo.
 * - Las páginas: primero la red; sin red, la última copia de la app.
 * Cambiar VERSION borra las cachés anteriores.
 */
const VERSION = 'e24-app-1';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(['/app', '/manifest.webmanifest']))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const peticion = e.request;
  const url = new URL(peticion.url);
  if (peticion.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(peticion).then(
        (guardada) =>
          guardada ||
          fetch(peticion).then((r) => {
            if (r.ok) caches.open(VERSION).then((c) => c.put(peticion, r.clone()));
            return r;
          }),
      ),
    );
    return;
  }

  if (peticion.mode === 'navigate' && url.pathname.startsWith('/app')) {
    e.respondWith(
      fetch(peticion)
        .then((r) => {
          if (r.ok) caches.open(VERSION).then((c) => c.put('/app', r.clone()));
          return r;
        })
        .catch(() => caches.match('/app').then((r) => r || Response.error())),
    );
  }
});
