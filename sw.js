const CACHE = "mealplan-v041-r1";
const ASSETS = [
  "./",
  "./index.html",
  "./sync.js",
  "./cloud.js",
  "./vendor/supabase.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./ingredients.json",
  "./recipes.json",
  "./meal-plan.json",
];
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) =>
        c.addAll(ASSETS.map((url) => new Request(url, { cache: "reload" }))),
      )
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("mealplan-") && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
// Keep this release's HTML and scripts together until the next install succeeds.
// Never put arbitrary navigations, OAuth responses or account data in Cache Storage.
const shell = new Set(
  ASSETS.map((path) => new URL(path, self.registration.scope).href),
);
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !shell.has(request.url)) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then(async (cache) => (await cache.match(request)) || fetch(request)),
  );
});

