import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// public/sw.js is a classic script, so the test runs it in a sandbox (no `self`, so it registers
// no listeners) and reads back the policy object.
interface Policy {
  PRECACHE: string[];
  IMAGE_MAX_ENTRIES: number;
  routeFor(r: Req, origin: string): string;
  isCacheable(r: Res): boolean;
  isFresh(date: string | null, now: number): boolean;
}
interface Req {
  method: string;
  url: string;
  mode: string;
  destination: string;
}
interface Res {
  status: number;
  type: string;
  headers: { get(name: string): string | null };
}

const source = readFileSync(path.join(__dirname, "../../../public/sw.js"), "utf8");
const policy = vm.runInNewContext(`${source}\n;SwPolicy`, { URL, Date }) as Policy;

const ORIGIN = "https://korza.example";
const req = (over: Partial<Req> & { url: string }): Req => ({
  method: "GET",
  mode: "cors",
  destination: "",
  ...over,
});
const route = (r: Req) => policy.routeFor(r, ORIGIN);
const res = (over: Partial<Res> = {}, cacheControl: string | null = null): Res => ({
  status: 200,
  type: "basic",
  headers: { get: (n) => (n === "cache-control" ? cacheControl : null) },
  ...over,
});

describe("routeFor: what the worker may answer", () => {
  it("lets navigations through to the network path (with offline fallback only)", () => {
    expect(route(req({ url: `${ORIGIN}/p/rice`, mode: "navigate" }))).toBe("navigation");
    expect(route(req({ url: `${ORIGIN}/cart`, mode: "navigate" }))).toBe("navigation");
  });

  it("caches hashed build files and the icons", () => {
    expect(route(req({ url: `${ORIGIN}/_next/static/chunks/a.js`, destination: "script" }))).toBe(
      "static",
    );
    expect(route(req({ url: `${ORIGIN}/pwa-192x192.png`, destination: "image" }))).toBe("static");
  });

  it("caches same-origin images", () => {
    expect(route(req({ url: `${ORIGIN}/demo/rice.jpg`, destination: "image" }))).toBe("image");
  });

  it("never touches pages' data: RSC, fetch, API, cart, prices", () => {
    // An RSC or data fetch is a non-navigation request with no image destination.
    expect(route(req({ url: `${ORIGIN}/p/rice?_rsc=abc` }))).toBe("network");
    expect(route(req({ url: `${ORIGIN}/cart?_rsc=abc` }))).toBe("network");
    expect(route(req({ url: `${ORIGIN}/api/search?q=rice` }))).toBe("network");
    expect(route(req({ url: `${ORIGIN}/api/x.png`, destination: "image" }))).toBe("network");
    expect(route(req({ url: `${ORIGIN}/rest/v1/rpc/get_cart` }))).toBe("network");
  });

  it("never touches other origins (Supabase) or non-GET requests", () => {
    expect(route(req({ url: "https://abc.supabase.co/rest/v1/x", destination: "image" }))).toBe(
      "network",
    );
    expect(route(req({ url: `${ORIGIN}/cart`, method: "POST", mode: "navigate" }))).toBe("network");
    expect(route(req({ url: "not a url" }))).toBe("network");
  });

  it("does not serve the offline page as a normal file", () => {
    expect(route(req({ url: `${ORIGIN}/offline.html` }))).toBe("network");
    expect(policy.PRECACHE).toContain("/offline.html");
  });
});

describe("isCacheable", () => {
  it("stores only complete same-origin 200s that are not private", () => {
    expect(policy.isCacheable(res())).toBe(true);
    expect(policy.isCacheable(res({ status: 206 }))).toBe(false);
    expect(policy.isCacheable(res({ type: "opaque" }))).toBe(false);
    expect(policy.isCacheable(res({}, "no-store"))).toBe(false);
    expect(policy.isCacheable(res({}, "private, max-age=60"))).toBe(false);
    expect(policy.isCacheable(res({}, "public, max-age=3600"))).toBe(true);
  });
});

describe("isFresh", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  it("expires an image after 30 days", () => {
    expect(policy.isFresh("Wed, 02 Dec 2026 00:00:00 GMT", now)).toBe(true);
    expect(policy.isFresh("Mon, 02 Nov 2026 00:00:00 GMT", now)).toBe(false);
    expect(policy.isFresh(null, now)).toBe(false);
    expect(policy.isFresh("garbage", now)).toBe(false);
  });
});
