import { describe, expect, it } from "vitest";
import {
  hasSessionHint,
  pageHasPincodeBox,
  parsePincode,
  readPincodeFlag,
  safeReturnTo,
  withPincodeError,
} from "./pincode";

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
  it.each([
    "/search?q=diya&deliver=1",
    "/hi/search?q=%E0%A4%A6%E0%A4%BF%E0%A4%AF%E0%A4%BE",
    "/search",
    "/",
    "/hi",
    "/cart",
    "/hi/orders",
    "/account/wishlist",
    "/hi/account/wishlist?before_at=2026-12-01T00%3A00%3A00Z&before_id=x",
    "/c/home-decor?page=2",
    "/hi/shop/brass-house?sort=price_asc&after=abc-_.",
    "/p/brass-diya",
    "/hi/p/brass-diya?pinerr=1",
    "/p/%E0%A4%A6%E0%A4%BF%E0%A4%AF%E0%A4%BE",
    "/?pinerr=1",
  ])("keeps a page of this site: %s", (v) => expect(safeReturnTo(v)).toBe(v));

  it.each([
    "https://evil.example/search",
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "/search/../cart",
    "/p/..",
    "/p/../cart",
    "/c/../../x",
    "/shop/%2e%2e/cart",
    "/p//evil.example",
    "/c//evil.example",
    "/p/",
    "/hi/",
    "/cart/",
    "/hi//evil.example",
    "/_next/static/x.js",
    "/api/anything",
    "/hi/api/anything",
    "/auth/callback?code=1",
    "javascript:alert(1)",
    "evil.example/search",
    "/search?q=a b",
    "/search?q=a\tb",
    "/search#x",
    "/p/x#y",
    "/p/a b",
    "",
    null,
    5,
  ])("%s goes to the search page", (v) => expect(safeReturnTo(v)).toBe("/search"));
});

describe("pageHasPincodeBox", () => {
  it.each([
    "/search",
    "/hi/search",
    "/p/brass-diya",
    "/c/home-decor",
    "/shop/brass-house",
    "/account/wishlist",
  ])("%s has its own box", (p) => expect(pageHasPincodeBox(p)).toBe(true));
  it.each(["/", "/hi", "/cart", "/orders", "/p", "/c", "/p/a/b", "/how-we-rank"])(
    "%s has none",
    (p) => expect(pageHasPincodeBox(p)).toBe(false),
  );
});

describe("readPincodeFlag", () => {
  it("reads the readable copy of the chosen pincode", () => {
    expect(readPincodeFlag("a=1; korza_pin=560001; b=2")).toBe("560001");
    expect(readPincodeFlag("korza_pin=110001")).toBe("110001");
  });
  it.each([
    "",
    "a=1",
    "korza_pin=1",
    "korza_pin=",
    "korza_pin=012345",
    "xkorza_pin=560001",
    "korza_pincode=560001",
  ])("%s is not a pincode", (c) => expect(readPincodeFlag(c)).toBeNull());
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

describe("hasSessionHint", () => {
  it.each([
    ["a=1; sb-abcd-auth-token=xyz", true],
    ["sb-abcd-auth-token.0=xyz; sb-abcd-auth-token.1=rest", true],
    ["korza_pin=560001", false],
    ["sb-abcd-auth-token=", false],
    ["xsb-abcd-auth-token-code-verifier=1", false],
    ["", false],
  ])("%s -> %s", (cookie, want) => {
    expect(hasSessionHint(cookie)).toBe(want);
  });
});
