import { describe, expect, it } from "vitest";
import { maskPhone, normaliseIndianMobile } from "./phone.ts";

describe("normaliseIndianMobile", () => {
  it.each([
    ["+919876543210", "919876543210"],
    ["919876543210", "919876543210"],
    ["+916000000000", "916000000000"],
    ["+919999900001", "919999900001"],
  ])("accepts %s", (input, expected) => {
    expect(normaliseIndianMobile(input)).toBe(expected);
  });

  it.each([
    ["non-Indian country code", "+14155552671"],
    ["UK number", "+447911123456"],
    ["too short", "+91987654321"],
    ["too long", "+9198765432100"],
    ["landline-style leading 5", "+915876543210"],
    ["leading 0 after 91", "+910876543210"],
    ["spaces", "+91 98765 43210"],
    ["dashes", "+91-9876543210"],
    ["double plus", "++919876543210"],
    ["letters", "+91987654321a"],
    ["empty", ""],
    ["10 digits without country code", "9876543210"],
  ])("rejects %s", (_label, input) => {
    expect(normaliseIndianMobile(input)).toBeNull();
  });

  it.each([undefined, null, 919876543210, {}, []])("rejects non-string %p", (input) => {
    expect(normaliseIndianMobile(input)).toBeNull();
  });
});

describe("maskPhone", () => {
  it("keeps only the last four digits", () => {
    expect(maskPhone("919876543210")).toBe("+91******3210");
  });
  it("never contains the middle digits", () => {
    expect(maskPhone("919876543210")).not.toContain("98765");
  });
});
