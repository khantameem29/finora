// Offline support: on install the service worker saves every file of the demo
// (page, scripts, styles, icons) in a versioned cache. After one visit with
// internet, the app opens and works with no connection at all, as a home-screen
// app on iPhone/Android or inside the Android wrapper app.
/* global __PRECACHE__, __VERSION__ */
const FILES = __PRECACHE__; // relative paths, filled in by build.js
const CACHE = `demo-${__VERSION__}`;

function offline(base) {
  const urls = FILES.map((f) => `${base}/${f}`);
  const shell = `${base}/index.html`;

  self.addEventListener('install', (e) => {
    e.waitUntil(caches.open(CACHE).then((c) => c.addAll(urls)).then(() => self.skipWaiting()));
  });
  self.addEventListener('activate', (e) => {
    e.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(keys.filter((k) => k.startsWith('demo-') && k !== CACHE).map((k) => caches.delete(k))))
        .then(() => self.clients.claim())
    );
  });

  // Saved copy first: the files of one version never change, and a new
  // version arrives as a new service worker with a new cache.
  const fromCache = async (request) => (await caches.match(request, { ignoreSearch: true })) || fetch(request);
  const page = async () => (await caches.match(shell)) || fetch(shell);
  return { fromCache, page };
}

module.exports = offline;
