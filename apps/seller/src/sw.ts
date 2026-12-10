/// <reference lib="webworker" />
// Seller service worker (vite-plugin-pwa, strategy injectManifest). Basics only: precaches the app
// shell and serves it offline, plus a small same-origin image cache. Delivery mode, the Dexie
// outbox, background sync and push are M3 (docs/PHASES.md). The caching rules live in
// ./sw-policy.ts; everything it does not match goes to the network untouched.
import {
  IMAGE_CACHE_MAX_ENTRIES,
  isCacheableResponse,
  isFresh,
  routeFor,
  type SwRequest,
} from "./sw-policy";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

const SHELL_PREFIX = "korza-shell-";
const IMAGE_CACHE = "korza-images-v1";

const entries = self.__WB_MANIFEST.map((e) =>
  typeof e === "string" ? { url: e, revision: null } : e,
);
// The cache name changes whenever the build's file list or revisions change, so a new worker fills
// its own cache and the old one keeps serving until the user reloads.
const shellCache =
  SHELL_PREFIX + hash(entries.map((e) => `${e.url}@${e.revision ?? ""}`).join("|"));
const precachedPaths = new Set(entries.map((e) => new URL(e.url, self.location.origin).pathname));
const SHELL_URL = "/index.html";

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(shellCache);
      // "reload" bypasses the HTTP cache so a stale copy is never precached.
      await Promise.all(
        entries.map(async (entry) => {
          const response = await fetch(new Request(entry.url, { cache: "reload" }));
          if (!response.ok) throw new Error(`precache failed: ${entry.url}`);
          await cache.put(entry.url, response);
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(SHELL_PREFIX) && name !== shellCache) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

// The page asks for the new worker only after the user taps Reload in the update banner.
self.addEventListener("message", (event) => {
  if ((event.data as { type?: string } | null)?.type === "SKIP_WAITING") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const info: SwRequest = {
    method: request.method,
    url: request.url,
    mode: request.mode,
    destination: request.destination,
  };
  switch (routeFor(info, self.location.origin, precachedPaths)) {
    case "navigation":
      event.respondWith(serveShell(request));
      return;
    case "shell-asset":
      event.respondWith(serveFromShell(request));
      return;
    case "image":
      event.respondWith(serveImage(request));
      return;
    default:
      // Not ours: let the browser handle it. Nothing is read from or written to a cache.
      return;
  }
});

async function serveShell(request: Request): Promise<Response> {
  const cached = await (await caches.open(shellCache)).match(SHELL_URL);
  if (cached) return cached;
  return fetch(request);
}

async function serveFromShell(request: Request): Promise<Response> {
  const cached = await (await caches.open(shellCache)).match(new URL(request.url).pathname);
  return cached ?? fetch(request);
}

async function serveImage(request: Request): Promise<Response> {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached && isFresh(cached.headers.get("date"), Date.now())) return cached;
  try {
    const response = await fetch(request);
    if (isCacheableResponse(response)) {
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      // Oldest first: the cache lists entries in insertion order.
      for (const key of keys.slice(0, Math.max(0, keys.length - IMAGE_CACHE_MAX_ENTRIES))) {
        await cache.delete(key);
      }
    }
    return response;
  } catch (error) {
    if (cached) return cached;
    throw error;
  }
}
