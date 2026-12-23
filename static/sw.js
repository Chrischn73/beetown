/* Service-Worker: App-Hülle offline verfügbar, API-Aufrufe immer live (Netzwerk). */
const CACHE = 'beetown-shell-v2.9.68';
const SHELL = [
  './', './index.html', './app.js', './varroa.js', './styles.css', './manifest.json',
  './icon-192.png', './icon-512.png',
];

self.addEventListener('install', (e) => {
  /* Nicht addAll(): Ist die Anmeldung abgelaufen, leitet der Server auf /login um, und die
     Login-Seite laege als "app.js" im Cache (weisse Seite bis zur naechsten Version). Dann
     lieber die Installation abbrechen - die alte Version bleibt aktiv, spaeter neuer Versuch. */
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map(async (pfad) => {
    const r = await fetch(pfad);
    if (!r.ok || r.redirected) throw new Error('App-Datei nicht abrufbar: ' + pfad);
    await c.put(pfad, r);
  }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // API & Fotos: nie cachen, immer frisch vom Server
  if (url.pathname.startsWith('/api/')) return;
  if (e.request.method !== 'GET') return;
  // Seitenaufrufe: zuerst Netzwerk (so erscheint bei abgelaufenem Login die
  // Anmeldeseite), nur offline aus dem Cache.
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./'))));
    return;
  }
  // Restliche App-Hülle: zuerst Cache, sonst Netzwerk
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
