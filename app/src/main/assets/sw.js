const C = 'sw1';
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(['./', 'casa.js', 'manifest.json', 'icono.png']))));
self.addEventListener('fetch', e => {
  // Solo se guardan los archivos de la app; los datos de Firebase van siempre a la red.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const copia = r.clone();
    caches.open(C).then(c => c.put(e.request, copia));
    return r;
  }).catch(() => caches.match(e.request)));
});
