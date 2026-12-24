const VERSION = 'presupuesto-epac-v14';
const ARCHIVOS = ['./', 'index.html', 'sync.js', 'mejoras.js', 'manifest.json', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks =>
      Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Otros orígenes: solo se cachea el SDK de Firebase (gstatic). Firestore/Auth van directo a la red.
  if (url.origin !== location.origin) {
    if (url.hostname === 'www.gstatic.com') {
      e.respondWith(
        caches.match(req).then(r => r || fetch(req).then(res => {
          if (res.ok) { const copia = res.clone(); caches.open(VERSION).then(c => c.put(req, copia)); }
          return res;
        }))
      );
    }
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => {
          const copia = res.clone();
          caches.open(VERSION).then(c => c.put(req, copia));
          return res;
        })
        .catch(() => caches.match(req).then(r => r || caches.match('index.html')))
    );
    return;
  }
  e.respondWith(caches.match(req).then(r => r || fetch(req)));
});
