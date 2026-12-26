// Cache identifier and core static assets that make up the offline app shell
const CACHE_NAME = "clean-player-shell-v54";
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
  "./custom-skin.js",
  "./js/install-hook.js",
  "./js/install-page.js",
  "./styles.css?v=50",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/logo-suite.png",
  "./icons/logo-ai.png",
  "./icons/logo-music.png",
  "./icons/logo-browser.png",
  "./icons/logo-code.png",
  "./js/state.js?v=48",
  "./js/auth.js?v=48",
  "./js/lyrics.js?v=48",
  "./js/karaoke.js?v=48",
  "./js/autoscan.js?v=48",
  "./js/genre.js?v=48",
  "./js/rss.js?v=48",
  "./js/spotify.js?v=48",
  "./js/browse.js?v=48",
  "./js/app.js?v=50"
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
