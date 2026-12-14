import { describe, expect, it } from "vitest";
import {
  isShopSlug,
  parseShopCursor,
  parseShopSort,
  shopPath,
  shopTitle,
  trimDescription,
} from "./params";

describe("isShopSlug", () => {
  it("matches the seller slug shape only", () => {
    expect(isShopSlug("asha-crafts")).toBe(true);
    for (const bad of ["", "ab", "A-Shop", "a b c", "x".repeat(61), "../etc", "shop%20x", "shop_x"])
      expect(isShopSlug(bad), bad).toBe(false);
  });
});

describe("parseShopSort / parseShopCursor", () => {
  it("falls back to newest for anything unknown", () => {
    expect(parseShopSort("price_asc")).toBe("price_asc");
    expect(parseShopSort("cheapest")).toBe("newest");
    expect(parseShopSort(undefined)).toBe("newest");
    expect(parseShopSort(["price_desc", "x"])).toBe("price_desc");
  });
  it("accepts only the database cursor shape", () => {
    const ok = "1765000000000000:5b0e0000-0000-7000-8000-000000000001";
    expect(parseShopCursor(ok)).toBe(ok);
    expect(parseShopCursor("20000:5b0e0000-0000-7000-8000-000000000001")).toBe(
      "20000:5b0e0000-0000-7000-8000-000000000001",
    );
    for (const bad of [
      "",
      "abc",
      "1:not-a-uuid",
      "1:5B0E0000-0000-7000-8000-000000000001",
      "'; drop",
    ])
      expect(parseShopCursor(bad), bad).toBeUndefined();
    expect(parseShopCursor(undefined)).toBeUndefined();
  });
});

describe("shopPath", () => {
  it("keeps English unprefixed, Hindi under /hi, and omits default params", () => {
    expect(shopPath("en", "asha-crafts")).toBe("/shop/asha-crafts");
    expect(shopPath("hi", "asha-crafts")).toBe("/hi/shop/asha-crafts");
    expect(shopPath("en", "asha-crafts", { sort: "newest" })).toBe("/shop/asha-crafts");
    expect(shopPath("en", "asha-crafts", { sort: "price_asc", after: "1:x" })).toBe(
      "/shop/asha-crafts?sort=price_asc&after=1%3Ax",
    );
  });
});

describe("shopTitle / trimDescription", () => {
  it("builds '{name} - {city}' and never adds a handmade claim", () => {
    expect(shopTitle("Asha Crafts", "Jaipur")).toBe("Asha Crafts - Jaipur");
    expect(shopTitle("Asha Crafts", null)).toBe("Asha Crafts");
    expect(shopTitle("Asha Crafts", "Jaipur")).not.toMatch(/handmade|made locally/i);
  });
  it("trims the seller's description to about 155 characters on a word boundary", () => {
    expect(trimDescription("  We   weave\ncotton. ")).toBe("We weave cotton.");
    expect(trimDescription("")).toBeNull();
    expect(trimDescription(null)).toBeNull();
    const long = trimDescription("word ".repeat(80)) as string;
    expect(long.length).toBeLessThanOrEqual(155);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/wor…$/);
  });
});
