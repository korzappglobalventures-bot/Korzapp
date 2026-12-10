import { describe, expect, it } from "vitest";
import {
  IMAGE_CACHE_MAX_AGE_MS,
  isCacheableResponse,
  isFresh,
  routeFor,
  type SwRequest,
} from "./sw-policy";

const ORIGIN = "https://seller.example";
const SHELL = new Set(["/index.html", "/assets/app-abc123.js"]);

const req = (over: Partial<SwRequest> & { url: string }): SwRequest => ({
  method: "GET",
  mode: "cors",
  destination: "",
  ...over,
});
const route = (r: SwRequest) => routeFor(r, ORIGIN, SHELL);

describe("routeFor", () => {
  it("serves the shell for same-origin navigations", () => {
    expect(route(req({ url: `${ORIGIN}/orders/12`, mode: "navigate" }))).toBe("navigation");
    expect(route(req({ url: `${ORIGIN}/`, mode: "navigate" }))).toBe("navigation");
  });

  it("serves precached files from the shell cache", () => {
    expect(route(req({ url: `${ORIGIN}/assets/app-abc123.js`, destination: "script" }))).toBe(
      "shell-asset",
    );
  });

  it("caches same-origin images only", () => {
    expect(route(req({ url: `${ORIGIN}/pics/a.png`, destination: "image" }))).toBe("image");
    expect(route(req({ url: "https://cdn.example/a.png", destination: "image" }))).toBe("network");
  });

  it.each([
    "https://abcd.supabase.co/rest/v1/rpc/seller_orders",
    "https://abcd.supabase.co/auth/v1/token?grant_type=password",
    "https://abcd.supabase.co/functions/v1/anything",
    "https://abcd.supabase.co/storage/v1/object/public/p/a.png",
    "http://127.0.0.1:54321/rest/v1/orders",
  ])("never touches the cross-origin API call %s", (url) => {
    expect(route(req({ url }))).toBe("network");
    expect(route(req({ url, destination: "image" }))).toBe("network");
  });

  it.each(["/auth/v1/user", "/rest/v1/x", "/functions/v1/x", "/storage/v1/x", "/rpc/x", "/api/x"])(
    "denies the same-origin API-looking path %s, even as a navigation or image",
    (path) => {
      expect(route(req({ url: ORIGIN + path, mode: "navigate" }))).toBe("network");
      expect(route(req({ url: ORIGIN + path, destination: "image" }))).toBe("network");
    },
  );

  it.each(["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])(
    "never touches a %s request",
    (method) => {
      expect(route(req({ method, url: `${ORIGIN}/assets/app-abc123.js` }))).toBe("network");
      expect(route(req({ method, url: `${ORIGIN}/x`, mode: "navigate" }))).toBe("network");
    },
  );

  it("sends anything unmatched and malformed URLs to the network", () => {
    expect(route(req({ url: `${ORIGIN}/data.json`, destination: "empty" }))).toBe("network");
    expect(route(req({ url: "not a url" }))).toBe("network");
  });
});

describe("isCacheableResponse", () => {
  const response = (status: number, type: string, cc?: string) => ({
    status,
    type,
    headers: { get: (n: string) => (n === "cache-control" ? (cc ?? null) : null) },
  });
  it("accepts a plain same-origin 200", () => {
    expect(isCacheableResponse(response(200, "basic"))).toBe(true);
    expect(isCacheableResponse(response(200, "basic", "public, max-age=60"))).toBe(true);
  });
  it.each([
    response(404, "basic"),
    response(206, "basic"),
    response(0, "opaque"),
    response(200, "cors"),
    response(200, "basic", "no-store"),
    response(200, "basic", "private, max-age=60"),
  ])("rejects %j", (r) => {
    expect(isCacheableResponse(r)).toBe(false);
  });
});

describe("isFresh", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  it("is fresh inside the max age and stale after it", () => {
    expect(isFresh(new Date(now - 1000).toUTCString(), now)).toBe(true);
    expect(isFresh(new Date(now - IMAGE_CACHE_MAX_AGE_MS - 1000).toUTCString(), now)).toBe(false);
  });
  it("treats a missing or invalid date as stale", () => {
    expect(isFresh(null, now)).toBe(false);
    expect(isFresh("garbage", now)).toBe(false);
  });
});
