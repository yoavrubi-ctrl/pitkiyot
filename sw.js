const CACHE_NAME = 'pitkiyot-v5';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/app.js',
  './src/state.js',
  './src/config/firebaseConfig.js',
  './src/data/words.js',
  './src/utils/audio.js',
  './src/utils/wakeLock.js',
  './src/utils/roomSync.js',
  './src/views/roomViews.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Network-first עם גיבוי אופליין כדי שעדכונים תמיד יגיעו מיד ועדיין יעבוד בלי אינטרנט.
// בקשות חיצוניות (Firestore / Firebase CDN / Google Fonts) מוחרגות אוטומטית ע״י בדיקת origin.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
