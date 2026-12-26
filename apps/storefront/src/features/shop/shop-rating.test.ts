import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
import { parseShopRating } from "./api";

describe("parseShopRating", () => {
  it("reads count and average", () => {
    expect(parseShopRating({ count: 3, average: 4.33 })).toEqual({ count: 3, average: 4.33 });
  });
  it("zero reviews has no average", () => {
    expect(parseShopRating({ count: 0, average: null })).toEqual({ count: 0, average: null });
  });
  it("refuses malformed answers instead of guessing", () => {
    expect(parseShopRating(null)).toBeNull();
    expect(parseShopRating({ count: "3", average: 4 })).toBeNull();
    expect(parseShopRating({ count: 2, average: 9 })).toBeNull();
    expect(parseShopRating({ count: 2, average: null })).toBeNull();
    expect(parseShopRating({ count: -1, average: 4 })).toBeNull();
  });
});
