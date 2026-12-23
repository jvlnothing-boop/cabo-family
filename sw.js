// Keeps a copy of the app on the phone so "One phone" mode opens without internet.
// Network first, so a new version is picked up as soon as you are online.
const CACHE = 'cabo-v1';
const FILES = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png',
  'js/main.js', 'js/ui.js', 'js/rules.js', 'js/engine.js', 'js/room.js', 'js/config.js',
  'js/net-firebase.js', 'vendor/qrcode.js', 'vendor/firebase/firebase-app.js',
  'vendor/firebase/firebase-auth.js', 'vendor/firebase/firebase-database.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const cached = () => caches.match(request, { ignoreSearch: true });
  const network = fetch(request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then((c) => c.put(new URL(request.url).pathname, copy));
    }
    return response;
  });
  // Weak signal: fall back to the saved copy after 4 seconds.
  const slow = new Promise((resolve) => setTimeout(resolve, 4000)).then(cached).then((hit) => hit || network);
  event.respondWith(Promise.race([network, slow]).catch(async () => (await cached()) || Response.error()));
});
