import { describe, expect, it } from "vitest";
import { formatPaise } from "./format";

const norm = (s: string) => s.replaceAll(String.fromCharCode(160), " ");

describe("formatPaise", () => {
  it("formats whole rupees without decimals", () => {
    expect(norm(formatPaise(19900, "en"))).toBe("₹199");
  });
  it("uses Indian digit grouping and two decimals for fractions", () => {
    expect(norm(formatPaise(12999950, "en"))).toBe("₹1,29,999.50");
  });
  it("formats zero", () => {
    expect(norm(formatPaise(0, "en"))).toBe("₹0");
  });
  it("supports hi locale", () => {
    expect(formatPaise(19900, "hi")).toContain("199");
  });
  it("rejects non-integer, negative and non-finite input", () => {
    for (const bad of [1.5, -1, NaN, Infinity, -Infinity]) {
      expect(() => formatPaise(bad, "en")).toThrow(RangeError);
    }
  });
});
