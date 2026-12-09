import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safe-next";

const FALLBACK = "/account";

describe("safeNextPath", () => {
  it.each(["/account", "/hi/account", "/checkout?step=2", "/orders/123#top", "/"])(
    "keeps the same-origin path %s",
    (path) => {
      expect(safeNextPath(path, FALLBACK)).toBe(path);
    },
  );

  it.each([
    ["absolute http URL", "http://evil.test/"],
    ["absolute https URL", "https://evil.test/account"],
    ["protocol-relative", "//evil.test/account"],
    ["backslash host trick", "/\\evil.test"],
    ["encoded protocol-relative", "/%2F%2Fevil.test"],
    ["encoded backslash", "/%5Cevil.test"],
    ["javascript scheme", "javascript:alert(1)"],
    ["no leading slash", "account"],
    ["newline injection", "/account\nSet-Cookie: x=1"],
    ["tab", "/acc\tount"],
    ["bad percent-encoding", "/%E0%A4%A"],
    ["empty", ""],
  ])("falls back for %s", (_label, raw) => {
    expect(safeNextPath(raw, FALLBACK)).toBe(FALLBACK);
  });

  it("falls back for null, undefined and absurdly long values", () => {
    expect(safeNextPath(null, FALLBACK)).toBe(FALLBACK);
    expect(safeNextPath(undefined, FALLBACK)).toBe(FALLBACK);
    expect(safeNextPath(`/${"a".repeat(600)}`, FALLBACK)).toBe(FALLBACK);
  });
});
