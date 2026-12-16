import { describe, expect, it } from "vitest";
import { parsePincode, safeReturnTo, withPincodeError } from "./pincode";

describe("parsePincode", () => {
  it.each([
    ["560001", "560001"],
    [" 560 001 ", "560001"],
    ["110001", "110001"],
  ])("%s -> %s", (input, out) => expect(parsePincode(input)).toBe(out));
  it.each([
    "",
    "56000",
    "5600011",
    "060001",
    "abcdef",
    "56a001",
    "٥٦٠٠٠١",
    "560001.0",
    null,
    undefined,
    560001,
  ])("%s is not a pincode", (input) => expect(parsePincode(input)).toBeNull());
});

describe("safeReturnTo", () => {
  it("keeps a search page of this site, English or Hindi, with its query", () => {
    expect(safeReturnTo("/search?q=diya&deliver=1")).toBe("/search?q=diya&deliver=1");
    expect(safeReturnTo("/hi/search?q=%E0%A4%A6%E0%A4%BF%E0%A4%AF%E0%A4%BE")).toBe(
      "/hi/search?q=%E0%A4%A6%E0%A4%BF%E0%A4%AF%E0%A4%BE",
    );
    expect(safeReturnTo("/search")).toBe("/search");
  });
  it("keeps a category or shop page of this site with its paging and sort", () => {
    expect(safeReturnTo("/c/home-decor?page=2")).toBe("/c/home-decor?page=2");
    expect(safeReturnTo("/hi/shop/brass-house?sort=price_asc&after=abc-_.")).toBe(
      "/hi/shop/brass-house?sort=price_asc&after=abc-_.",
    );
    expect(safeReturnTo("/shop/brass-house")).toBe("/shop/brass-house");
  });
  it("keeps the wishlist page with its cursor", () => {
    expect(safeReturnTo("/account/wishlist")).toBe("/account/wishlist");
    expect(
      safeReturnTo("/hi/account/wishlist?before_at=2026-12-01T00%3A00%3A00Z&before_id=x"),
    ).toBe("/hi/account/wishlist?before_at=2026-12-01T00%3A00%3A00Z&before_id=x");
  });
  it("keeps a product page of this site, English or Hindi, with the error flag", () => {
    expect(safeReturnTo("/p/brass-diya")).toBe("/p/brass-diya");
    expect(safeReturnTo("/hi/p/brass-diya?pinerr=1")).toBe("/hi/p/brass-diya?pinerr=1");
    expect(safeReturnTo("/p/%E0%A4%A6%E0%A4%BF%E0%A4%AF%E0%A4%BE")).toBe(
      "/p/%E0%A4%A6%E0%A4%BF%E0%A4%AF%E0%A4%BE",
    );
  });
  it.each([
    "https://evil.example/search",
    "//evil.example",
    "/\\evil.example",
    "/cart",
    "/search/../cart",
    "javascript:alert(1)",
    "/search?q=a b",
    "/p/..",
    "/account/wishlist/../cart",
    "/account/orders",
    "/c/..",
    "/shop/../cart",
    "/c//evil.example",
    "/shop/a/b",
    "/x/home-decor",
    "/p/../cart",
    "/p//evil.example",
    "/p/a/b",
    "/p/",
    "/p/x#y",
    "/search#x",
    "",
    null,
    5,
  ])("%s goes to the search page", (v) => expect(safeReturnTo(v)).toBe("/search"));
});

describe("withPincodeError", () => {
  it("sets and clears the flag and keeps the rest", () => {
    expect(withPincodeError("/search?q=diya", true)).toBe("/search?q=diya&pinerr=1");
    expect(withPincodeError("/search?q=diya&pinerr=1", false)).toBe("/search?q=diya");
    expect(withPincodeError("/search", true)).toBe("/search?pinerr=1");
    expect(withPincodeError("/search?pinerr=1", false)).toBe("/search");
    expect(withPincodeError("/p/brass-diya", true)).toBe("/p/brass-diya?pinerr=1");
    expect(withPincodeError("/p/brass-diya?pinerr=1", false)).toBe("/p/brass-diya");
  });
});
