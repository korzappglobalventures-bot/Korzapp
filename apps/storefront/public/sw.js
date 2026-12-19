// Korza storefront service worker. Hand-written Cache API code, no dependency (the same approach
// as apps/seller/src/sw.ts, minus the app-shell precache: this is a server-rendered site).
//
// THE RULE: a stale price, stock number or cart is a business bug, so the worker caches static
// files only:
//   - /_next/static/*  hashed, immutable build files (cache first)
//   - the PWA icons and /offline.html (precached at install)
//   - same-origin images, max 60 entries and 30 days (same limits as the seller app)
// It NEVER stores or answers from a cache: pages (HTML), RSC payloads, /api/*, Supabase or any
// other cross-origin host, non-GET requests, or anything with Cache-Control no-store/private.
// Navigations always go to the network; only when the network fails does the customer see the
// static /offline.html (it holds no product data).
// The rules live in SwPolicy so src/pwa/sw-policy.test.ts can test them.

const SwPolicy = (() => {
  const VERSION = "v1";
  const STATIC_CACHE = "korza-static-" + VERSION;
  const IMAGE_CACHE = "korza-images-" + VERSION;
  const OFFLINE_URL = "/offline.html";
  const PRECACHE = [
    OFFLINE_URL,
    "/pwa-192x192.png",
    "/pwa-512x512.png",
    "/maskable-icon-512x512.png",
    "/apple-touch-icon-180x180.png",
    "/logo.png",
  ];
  const IMAGE_MAX_ENTRIES = 60;
  const IMAGE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  // Same-origin paths that are never read from or written to a cache.
  const DENIED_PREFIXES = [
    "/api/",
    "/auth/",
    "/rest/",
    "/functions/",
    "/storage/",
    "/realtime/",
    "/rpc/",
  ];

  /** "navigation" | "static" | "image" | "network". `request` is { method, url, mode, destination }. */
  function routeFor(request, origin) {
    if (request.method !== "GET") return "network";
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return "network";
    }
    if (url.origin !== origin) return "network";
    if (DENIED_PREFIXES.some((p) => url.pathname.startsWith(p))) return "network";
    if (request.mode === "navigate") return "navigation";
    if (url.pathname.startsWith("/_next/static/")) return "static";
    if (PRECACHE.includes(url.pathname) && url.pathname !== OFFLINE_URL) return "static";
    if (request.destination === "image") return "image";
    return "network";
  }

  /** Only a complete, same-origin 200 that the server did not mark private may be stored. */
  function isCacheable(response) {
    if (response.status !== 200 || response.type !== "basic") return false;
    const control = (response.headers.get("cache-control") || "").toLowerCase();
    return !control.includes("no-store") && !control.includes("private");
  }

  function isFresh(dateHeader, now) {
    if (!dateHeader) return false;
    const stored = Date.parse(dateHeader);
    return Number.isFinite(stored) && now - stored < IMAGE_MAX_AGE_MS;
  }

  return {
    STATIC_CACHE,
    IMAGE_CACHE,
    OFFLINE_URL,
    PRECACHE,
    IMAGE_MAX_ENTRIES,
    IMAGE_MAX_AGE_MS,
    routeFor,
    isCacheable,
    isFresh,
  };
})();

if (typeof self !== "undefined" && typeof self.addEventListener === "function") {
  self.addEventListener("install", (event) => {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(SwPolicy.STATIC_CACHE);
        // "reload" bypasses the HTTP cache so a stale copy is never precached.
        await Promise.all(
          SwPolicy.PRECACHE.map(async (path) => {
            const response = await fetch(new Request(path, { cache: "reload" }));
            if (!response.ok) throw new Error("precache failed: " + path);
            await cache.put(path, response);
          }),
        );
        // Only static files are cached, so a new version can take over at once.
        await self.skipWaiting();
      })(),
    );
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        const keep = [SwPolicy.STATIC_CACHE, SwPolicy.IMAGE_CACHE];
        for (const name of await caches.keys()) {
          if (name.startsWith("korza-") && !keep.includes(name)) await caches.delete(name);
        }
        await self.clients.claim();
      })(),
    );
  });

  self.addEventListener("fetch", (event) => {
    const request = event.request;
    const route = SwPolicy.routeFor(
      {
        method: request.method,
        url: request.url,
        mode: request.mode,
        destination: request.destination,
      },
      self.location.origin,
    );
    if (route === "navigation") event.respondWith(navigate(request));
    else if (route === "static") event.respondWith(cacheFirst(request));
    else if (route === "image") event.respondWith(image(request));
    // Anything else: not ours. The browser handles it and nothing is read from or written to a cache.
  });

  async function navigate(request) {
    try {
      return await fetch(request);
    } catch (error) {
      const offline = await (await caches.open(SwPolicy.STATIC_CACHE)).match(SwPolicy.OFFLINE_URL);
      if (offline) return offline;
      throw error;
    }
  }

  async function cacheFirst(request) {
    const cache = await caches.open(SwPolicy.STATIC_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (SwPolicy.isCacheable(response)) await cache.put(request, response.clone());
    return response;
  }

  async function image(request) {
    const cache = await caches.open(SwPolicy.IMAGE_CACHE);
    const cached = await cache.match(request);
    if (cached && SwPolicy.isFresh(cached.headers.get("date"), Date.now())) return cached;
    try {
      const response = await fetch(request);
      if (SwPolicy.isCacheable(response)) {
        await cache.put(request, response.clone());
        const keys = await cache.keys();
        // Oldest first: the cache lists entries in insertion order.
        for (const key of keys.slice(0, Math.max(0, keys.length - SwPolicy.IMAGE_MAX_ENTRIES))) {
          await cache.delete(key);
        }
      }
      return response;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  }
}
