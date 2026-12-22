import { describe, expect, it, vi } from "vitest";
import {
  catalogSlugFromPath,
  createLookupGuard,
  createSlugGuard,
  restSlugLookup,
} from "./catalog-404";

function setup(lists: (string[] | Error)[]) {
  let t = 1_000_000;
  const fetchSlugs = vi.fn(async () => {
    const next = lists.shift();
    if (!next) throw new Error("no more lists in this test");
    if (next instanceof Error) throw next;
    return next;
  });
  const guard = createSlugGuard({ fetchSlugs, now: () => t, ttlMs: 60_000, missRefreshMs: 10_000 });
  return { guard, fetchSlugs, advance: (ms: number) => (t += ms) };
}

describe("createSlugGuard", () => {
  it("answers from one read while the list is fresh", async () => {
    const { guard, fetchSlugs } = setup([["pottery", "textiles"]]);
    expect(await guard.isKnown("pottery")).toBe(true);
    expect(await guard.isKnown("textiles")).toBe(true);
    expect(fetchSlugs).toHaveBeenCalledTimes(1);
  });

  it("shares one read between requests that arrive together", async () => {
    const { guard, fetchSlugs } = setup([["pottery"]]);
    const answers = await Promise.all([guard.isKnown("pottery"), guard.isKnown("nope")]);
    expect(answers).toEqual([true, false]);
    expect(fetchSlugs).toHaveBeenCalledTimes(1);
  });

  it("reads again on a miss only after 10 seconds, so a new category is found", async () => {
    const { guard, fetchSlugs, advance } = setup([["pottery"], ["pottery", "brass"]]);
    expect(await guard.isKnown("brass")).toBe(false);
    advance(5_000);
    expect(await guard.isKnown("brass")).toBe(false); // too soon: no second read
    expect(fetchSlugs).toHaveBeenCalledTimes(1);
    advance(5_000);
    expect(await guard.isKnown("brass")).toBe(true);
    expect(fetchSlugs).toHaveBeenCalledTimes(2);
  });

  it("reads again after a minute, so a removed category stops being known", async () => {
    const { guard, advance } = setup([["pottery"], []]);
    expect(await guard.isKnown("pottery")).toBe(true);
    advance(60_000);
    expect(await guard.isKnown("pottery")).toBe(false);
  });

  it("answers null when it has never read a list, and does not retry at once", async () => {
    const { guard, fetchSlugs, advance } = setup([new Error("down"), ["pottery"]]);
    expect(await guard.isKnown("pottery")).toBeNull();
    expect(await guard.isKnown("pottery")).toBeNull();
    expect(fetchSlugs).toHaveBeenCalledTimes(1);
    advance(10_000);
    expect(await guard.isKnown("pottery")).toBe(true);
  });

  it("keeps the older list when a later read fails", async () => {
    const { guard, advance } = setup([["pottery"], new Error("down")]);
    expect(await guard.isKnown("pottery")).toBe(true);
    advance(60_000);
    expect(await guard.isKnown("pottery")).toBe(true);
    expect(await guard.isKnown("nope")).toBe(false);
  });
});

describe("catalogSlugFromPath", () => {
  it.each([
    ["/c/pottery", { kind: "category", slug: "pottery" }],
    ["/hi/c/pottery", { kind: "category", slug: "pottery" }],
    ["/c/pottery/", { kind: "category", slug: "pottery" }],
    ["/c/%E0%A4%95", { kind: "category", slug: "क" }],
    ["/shop/rangoli-home", { kind: "shop", slug: "rangoli-home" }],
    ["/hi/shop/rangoli-home", { kind: "shop", slug: "rangoli-home" }],
    ["/p/brass-diya", { kind: "product", slug: "brass-diya" }],
    ["/hi/p/brass-diya", { kind: "product", slug: "brass-diya" }],
    ["/c/%E0%A4", null],
    ["/c/", null],
    ["/c/a/b", null],
    ["/p/a/invoice", null],
    ["/en/c/pottery", null],
    ["/search", null],
  ])("%s gives %o", (path, want) => {
    expect(catalogSlugFromPath(path)).toEqual(want);
  });
});

describe("createLookupGuard", () => {
  function setup(answer: (slug: string) => Promise<boolean | null>, maxEntries = 5000) {
    let t = 1_000_000;
    const lookup = vi.fn(answer);
    const guard = createLookupGuard({ lookup, now: () => t, maxEntries });
    return { guard, lookup, advance: (ms: number) => (t += ms) };
  }

  it("remembers a known slug for 10 minutes", async () => {
    const { guard, lookup, advance } = setup(async () => true);
    expect(await guard.isKnown("a")).toBe(true);
    advance(599_000);
    expect(await guard.isKnown("a")).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);
    advance(1_000);
    await guard.isKnown("a");
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("remembers an unknown slug for 1 minute, so a newly published one is found", async () => {
    let live = false;
    const { guard, advance } = setup(async () => live);
    expect(await guard.isKnown("new")).toBe(false);
    live = true;
    advance(59_000);
    expect(await guard.isKnown("new")).toBe(false);
    advance(1_000);
    expect(await guard.isKnown("new")).toBe(true);
  });

  it("answers null on a failed lookup and retries after 10 seconds", async () => {
    let calls = 0;
    const { guard, advance } = setup(async () => {
      calls += 1;
      if (calls === 1) throw new Error("timeout");
      return true;
    });
    expect(await guard.isKnown("a")).toBeNull();
    expect(await guard.isKnown("a")).toBeNull();
    expect(calls).toBe(1);
    advance(10_000);
    expect(await guard.isKnown("a")).toBe(true);
  });

  it("shares one lookup between requests for the same slug", async () => {
    const { guard, lookup } = setup(async () => true);
    await Promise.all([guard.isKnown("a"), guard.isKnown("a"), guard.isKnown("a")]);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("forgets the oldest answers beyond the cap", async () => {
    const { guard, lookup } = setup(async () => true, 2);
    await guard.isKnown("a");
    await guard.isKnown("b");
    await guard.isKnown("c"); // pushes out "a"
    await guard.isKnown("b");
    expect(lookup).toHaveBeenCalledTimes(3);
    await guard.isKnown("a");
    expect(lookup).toHaveBeenCalledTimes(4);
  });
});

describe("restSlugLookup", () => {
  const reply = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it.each([
    [200, { name: "x" }, true],
    [400, { code: "P0001", message: "not_found" }, false],
    [400, { code: "P0001", message: "invalid_input" }, null],
    [500, { message: "boom" }, null],
    [503, "not json", null],
  ])("status %i with %o gives %s", async (status, body, want) => {
    vi.stubGlobal("fetch", reply(status, body));
    try {
      expect(await restSlugLookup("https://x.test", "key", "get_shop")("a-shop")).toBe(want);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends the slug to the named RPC in the api schema", async () => {
    const fetchMock = reply(200, {});
    vi.stubGlobal("fetch", fetchMock);
    try {
      await restSlugLookup("https://x.test", "key", "get_product_by_slug")("brass-diya");
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://x.test/rest/v1/rpc/get_product_by_slug");
      expect(init.body).toBe(JSON.stringify({ p_slug: "brass-diya" }));
      expect((init.headers as Record<string, string>)["content-profile"]).toBe("api");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
