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

// Golden tests that pin TODAY's behaviour (docs/DESIGN.md section 1.6: Western digits in Hindi
// too). If formatPaise changes on purpose (for example to always show ".00"), update these.
describe("formatPaise: pinned output", () => {
  const DEVANAGARI_DIGITS = /[०-९]/;

  it.each(["en", "hi"] as const)(
    "%s: 105000 paise is ₹1,050 (no decimals for whole rupees)",
    (l) => {
      expect(norm(formatPaise(105000, l))).toBe("₹1,050");
    },
  );

  it.each(["en", "hi"] as const)("%s: 10500000000 paise uses lakh and crore grouping", (l) => {
    expect(norm(formatPaise(10500000000, l))).toBe("₹10,50,00,000");
  });

  it.each(["en", "hi"] as const)("%s: fractions always show two decimals", (l) => {
    expect(norm(formatPaise(1050050, l))).toBe("₹10,500.50");
    expect(norm(formatPaise(5, l))).toBe("₹0.05");
    expect(norm(formatPaise(99, l))).toBe("₹0.99");
  });

  it("hi uses Western digits (0-9), never Devanagari digits", () => {
    for (const paise of [0, 5, 105000, 1050050, 10500000000]) {
      expect(formatPaise(paise, "hi")).not.toMatch(DEVANAGARI_DIGITS);
    }
  });

  it("takes a JS number and rejects anything past 2^53 (RULES D4 asks for bigint paise)", () => {
    expect(() => formatPaise(2 ** 53, "en")).toThrow(RangeError);
    expect(() => formatPaise(10n as unknown as number, "en")).toThrow(RangeError);
  });
});
