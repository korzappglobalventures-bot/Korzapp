// What the service worker may answer from a cache. Pure, so it can be unit tested.
//
// The rule (docs/05-system-design.md section 8.5, RULES): the worker caches the app shell (the
// precache list) and same-origin images, and NOTHING else. Anything not matched here goes to the
// network untouched: Supabase and every other API host are cross-origin, mutations are not GET,
// and same-origin API-looking paths are denied outright. Authenticated responses are never stored.

export type SwRoute = "navigation" | "shell-asset" | "image" | "network";

export interface SwRequest {
  method: string;
  url: string;
  mode: string;
  destination: string;
}

/** Same-origin paths that are never served from or written to a cache. */
export const DENIED_PATH_PREFIXES = [
  "/auth/",
  "/rest/",
  "/functions/",
  "/storage/",
  "/realtime/",
  "/rpc/",
  "/api/",
] as const;

export const IMAGE_CACHE_MAX_ENTRIES = 60;
export const IMAGE_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function isDeniedPath(pathname: string): boolean {
  return DENIED_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/** Decides how the worker answers one request. `precached` holds the shell's URL paths. */
export function routeFor(
  request: SwRequest,
  origin: string,
  precached: ReadonlySet<string>,
): SwRoute {
  if (request.method !== "GET") return "network";
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return "network";
  }
  if (url.origin !== origin) return "network";
  if (isDeniedPath(url.pathname)) return "network";
  if (request.mode === "navigate") return "navigation";
  if (precached.has(url.pathname)) return "shell-asset";
  if (request.destination === "image") return "image";
  return "network";
}

/** Only a complete, same-origin, cacheable 200 may be stored. */
export function isCacheableResponse(response: {
  status: number;
  type: string;
  headers: { get(name: string): string | null };
}): boolean {
  if (response.status !== 200 || response.type !== "basic") return false;
  const control = (response.headers.get("cache-control") ?? "").toLowerCase();
  return !control.includes("no-store") && !control.includes("private");
}

/** A cached image older than the max age is fetched again. */
export function isFresh(dateHeader: string | null, now: number): boolean {
  if (!dateHeader) return false;
  const stored = Date.parse(dateHeader);
  return Number.isFinite(stored) && now - stored < IMAGE_CACHE_MAX_AGE_MS;
}
