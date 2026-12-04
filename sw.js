// Simple cache-first service worker for offline PWA use
const CACHE = 'slovesa-v264';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './cloud.js',
  './install.js',
  './celebrate.js',
  './data/verbs.json',
  './manifest.json',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  // Polská mutace (docs/i18n.md) — ?v musí odpovídat script tagu v pl/index.html
  './pl/',
  './pl/index.html',
  './pl/manifest.json',
  './pl/icon-180.png',
  './pl/icon-192.png',
  './pl/icon-512.png',
  './lang/pl.js?v=31',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  // Administrace se nikdy necachuje (vždy čerstvá data i kód)
  const url = new URL(request.url);
  if (url.pathname.startsWith('/admin')) return;
  // Cizí domény (Firestore long-poll, Firebase, Plausible, Stripe…) nechat prohlížeči.
  // Dlouhé spojení přes SW drželo starý worker „zaneprázdněný", takže nová verze
  // appky čekala (waiting) a aktivovala se až po zavření všech oken.
  if (url.origin !== location.origin) return;
  // Network-first: když je síť, vždy čerstvá verze (appka se tak sama aktualizuje,
  // stejně jako appka Yellow Fish). Bez sítě nebo při pomalé síti (>4 s) se použije
  // uložená kopie, takže offline režim zůstává.
  const fallback = () => caches.match(request).then((hit) => hit ||
    caches.match(url.pathname.startsWith('/pl/') ? './pl/index.html' : './index.html'));
  // cache: 'no-cache' = vždy se zeptat serveru (ETag → 304, levné). Bez toho
  // prohlížeč klidně vrátí z HTTP cache starý app.js k novému index.html.
  const fresh = request.mode === 'navigate'
    ? new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(request, { cache: 'no-cache' });
  const network = fetch(fresh).then((resp) => {
    if (resp.ok) {
      const copy = resp.clone();
      caches.open(CACHE).then((c) => c.put(request, copy));
    }
    return resp;
  });
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      fallback().then((hit) => { if (hit && !done) { done = true; resolve(hit); } });
    }, 4000);
    network.then((resp) => { clearTimeout(timer); if (!done) { done = true; resolve(resp); } })
      .catch(() => { clearTimeout(timer); fallback().then((hit) => { if (!done) { done = true; resolve(hit || Response.error()); } }); });
  }));
});
