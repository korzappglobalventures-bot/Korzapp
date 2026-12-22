import { describe, expect, it, vi } from "vitest";
import { categorySlugFromPath, createSlugGuard } from "./category-guard";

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

describe("categorySlugFromPath", () => {
  it.each([
    ["/c/pottery", "pottery"],
    ["/hi/c/pottery", "pottery"],
    ["/c/pottery/", "pottery"],
    ["/c/%E0%A4%95", "क"],
    ["/c/%E0%A4", null],
    ["/c/", null],
    ["/c/a/b", null],
    ["/p/pottery", null],
    ["/en/c/pottery", null],
  ])("%s gives %s", (path, slug) => {
    expect(categorySlugFromPath(path)).toBe(slug);
  });
});
