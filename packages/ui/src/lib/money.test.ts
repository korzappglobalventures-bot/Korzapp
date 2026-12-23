import { describe, expect, it } from "vitest";
import { formatMoney, groupRupees, parseRupeesToPaise, plainRupees, sanitizeRupees } from "./money";

describe("formatMoney", () => {
  it("uses ₹ and Indian grouping", () => {
    expect(formatMoney(10_500_000, "en")).toBe("₹1,05,000");
    expect(formatMoney(1250, "en")).toBe("₹12.50");
  });
  it("keeps Western digits in Hindi", () => {
    expect(formatMoney(10_500_000, "hi")).toBe("₹1,05,000");
  });
  it("prints a minus for negative amounts and nothing for bad values", () => {
    expect(formatMoney(-5000, "en")).toBe("-₹50");
    expect(formatMoney(1.5, "en")).toBe("");
    expect(formatMoney(Number.NaN, "en")).toBe("");
  });
});

describe("rupee entry helpers", () => {
  it("sanitises to digits and one point with two decimals", () => {
    expect(sanitizeRupees("₹1,25,0.505")).toBe("1250.50");
    expect(sanitizeRupees("1e5+-")).toBe("15");
    expect(sanitizeRupees("1.2.3")).toBe("1.23");
  });
  it("parses rupees to paise without float error", () => {
    expect(parseRupeesToPaise("1250.5")).toBe(125050);
    expect(parseRupeesToPaise("0.29")).toBe(29);
    expect(parseRupeesToPaise("12.")).toBe(1200);
    expect(parseRupeesToPaise(".5")).toBe(50);
    expect(parseRupeesToPaise("")).toBeNull();
    expect(parseRupeesToPaise(".")).toBeNull();
  });
  it("formats paise for editing and for display", () => {
    expect(plainRupees(125050)).toBe("1250.50");
    expect(plainRupees(125000)).toBe("1250");
    expect(groupRupees(10_500_050)).toBe("1,05,000.50");
    expect(groupRupees(-1)).toBe("");
  });
});
