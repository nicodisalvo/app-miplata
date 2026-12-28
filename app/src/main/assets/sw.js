const C = 'sw1';
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(['./', 'manifest.json', 'icono.png']))));
self.addEventListener('fetch', e => e.respondWith(
  fetch(e.request).then(r => {
    const copia = r.clone();
    caches.open(C).then(c => c.put(e.request, copia));
    return r;
  }).catch(() => caches.match(e.request))
));
