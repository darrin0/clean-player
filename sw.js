// Cache identifier and core static assets that make up the offline app shell
const CACHE_NAME = "clean-player-shell-v46";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./install.html",
  "./install.css",
  "./bug-report.css",
  "./bug-report.js",
  "./parent-allowlist.css",
  "./parent-allowlist.js",
  "./link-gate.css",
  "./link-gate.js",
  "./studio-sync.js",
  "./js/install-hook.js",
  "./js/install-page.js",
  "./styles.css?v=43",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/logo-music.png",
  "./js/state.js?v=43",
  "./js/auth.js?v=43",
  "./js/lyrics.js?v=43",
  "./js/karaoke.js?v=43",
  "./js/autoscan.js?v=43",
  "./js/genre.js?v=43",
  "./js/rss.js?v=43",
  "./js/spotify.js?v=43",
  "./js/app.js?v=43"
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

  // Let same-origin /api/*, Spotify API, auth, lyrics, RSS proxies, and Web Playback SDK bypass service worker caching
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.hostname.includes("spotify.com") ||
    url.hostname.includes("scdn.co")
  ) {
    return;
  }

  // Network-first with HTTP revalidation so CSS/JS updates appear immediately on mobile PWAs
  event.respondWith(
    fetch(req, { cache: "no-cache" })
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
