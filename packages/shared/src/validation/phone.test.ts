import { describe, expect, it } from "vitest";
import { isIndianMobile, maskIndianMobile, toE164India, toNationalDigits } from "./phone";

describe("toNationalDigits", () => {
  it.each([
    ["9876543210", "9876543210"],
    ["98765 43210", "9876543210"],
    ["98765-43210", "9876543210"],
    ["+91 98765 43210", "9876543210"],
    ["919876543210", "9876543210"],
    ["09876543210", "9876543210"],
    ["(987) 654-3210", "9876543210"],
    ["", ""],
    ["abc", ""],
  ])("normalises %j to %j", (input, expected) => {
    expect(toNationalDigits(input)).toBe(expected);
  });

  it("leaves over-long input alone so validation can reject it", () => {
    expect(toNationalDigits("98765432101234")).toBe("98765432101234");
  });
});

describe("isIndianMobile", () => {
  it.each(["6000000000", "7123456789", "8123456789", "9876543210"])("accepts %s", (n) => {
    expect(isIndianMobile(n)).toBe(true);
  });
  it.each(["5876543210", "0876543210", "987654321", "98765432100", "98765abcde", ""])(
    "rejects %j",
    (n) => {
      expect(isIndianMobile(n)).toBe(false);
    },
  );
});

describe("toE164India", () => {
  it("prefixes +91", () => expect(toE164India("9876543210")).toBe("+919876543210"));
  it("throws on an invalid number instead of building a bad one", () => {
    expect(() => toE164India("12345")).toThrow(RangeError);
  });
});

describe("maskIndianMobile", () => {
  it("shows only the last four digits", () => {
    expect(maskIndianMobile("+919876543210")).toBe("+91 ******3210");
    expect(maskIndianMobile("9876543210")).toBe("+91 ******3210");
  });
  it("returns an empty string for something that is not a number", () => {
    expect(maskIndianMobile("nope")).toBe("");
  });
});
