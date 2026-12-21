// Cache identifier and core static assets that make up the offline app shell
const CACHE_NAME = "clean-player-shell-v6";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.json",
  "./js/state.js",
  "./js/auth.js",
  "./js/lyrics.js",
  "./js/rss.js",
  "./js/spotify.js",
  "./js/app.js"
];

// Install phase: precache the app shell and activate the new worker immediately
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_URLS))
  );
  self.skipWaiting();
});

// Activate phase: delete outdated caches from older versions and take control of open tabs
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

// Fetch interceptor: serve fresh app shell files when online, falling back to cache offline
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Let Spotify API, auth, lyrics, RSS proxies, and Web Playback SDK bypass service worker caching
  if (
    url.origin !== self.location.origin ||
    url.hostname.includes("spotify.com") ||
    url.hostname.includes("scdn.co")
  ) {
    return;
  }

  // Network-first for same-origin shell files, falling back to cache when offline
  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.ok) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return networkRes;
      })
      .catch(() =>
        caches.match(req).then((cached) => cached || caches.match("./index.html"))
      )
  );
});
