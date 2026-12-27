// Offline-Betrieb: alle eigenen Dateien liegen im Zwischenspeicher. Bei jeder neuen Fassung V erhöhen.
const V = 'ess-tracker-3';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'calc.js', 'foods.js', 'store.js', 'scanner.js', 'zxing.js', 'zxing_reader.wasm', 'bls.json', 'instrument-400.ttf', 'instrument-700.ttf', 'youngserif.ttf', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'LIZENZEN.txt'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ess-tracker-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r ?? fetch(e.request)));
});
