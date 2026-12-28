// Offline-first Service Worker for Kharj iPhone Web App
const SHELL_CACHE = 'kharj-iphone-shell-v3';
const SHELL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './jalali.js',
  './parser.js',
  './worker.js',
  './asr.js',
  './fbank.js',
  './lm.js',
  './manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('kharj-iphone-shell-') && k !== SHELL_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests for the app shell (never hijack file downloads like .xlsx!)
  if (req.mode === 'navigate' && !url.pathname.endsWith('.xlsx')) {
    event.respondWith(
      caches.match('./index.html').then((cached) =>
        cached || fetch(req).catch(() => caches.match('./'))
      )
    );
    return;
  }

  // Runtime ORT files & shell assets: cache-first, update cache on miss
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && (url.pathname.includes('/ort/') || !url.pathname.includes('/models/'))) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
