import { describe, expect, it } from "vitest";
import { parseGrievancePrefill } from "./prefill";

describe("parseGrievancePrefill", () => {
  it("accepts a known category and free text", () => {
    expect(
      parseGrievancePrefill({ category: "seller", about: 'Shop "A" (https://x.test/shop/a):' }),
    ).toEqual({
      category: "seller",
      message: 'Shop "A" (https://x.test/shop/a):\n\n',
    });
  });
  it("drops an unknown category and empty text", () => {
    expect(parseGrievancePrefill({ category: "admin", about: "   " })).toEqual({});
    expect(parseGrievancePrefill({})).toEqual({});
  });
  it("uses the first value of a repeated param, strips control characters and cuts to 500", () => {
    const r = parseGrievancePrefill({
      category: ["other", "seller"],
      about: ["a\u0000b\u0007c" + "x".repeat(600), "z"],
    });
    expect(r.category).toBe("other");
    expect(r.message).toBe("abc" + "x".repeat(497) + "\n\n");
  });
});
