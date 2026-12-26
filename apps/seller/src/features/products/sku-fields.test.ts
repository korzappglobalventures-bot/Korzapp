import { describe, expect, it } from "vitest";
import {
  BARCODE_PATTERN,
  VARIANT_VALUE_MAX,
  dimsInputsFrom,
  mergeVariant,
  parseDimsCm,
  variantInputsFrom,
} from "./sku-fields";

describe("mergeVariant", () => {
  it("writes the three boxes in order and drops the empty ones", () => {
    const out = mergeVariant({}, { size: " M ", colour: "Red", option: "" });
    expect(out).toEqual({ size: "M", colour: "Red" });
    expect(Object.keys(out)).toEqual(["size", "colour"]);
  });

  it("keeps keys it does not know and removes a known key whose box was cleared", () => {
    const out = mergeVariant(
      { size: "L", flavour: "Mango", weight: 500 },
      { size: "", colour: "", option: "Pack of 2" },
    );
    expect(out).toEqual({ flavour: "Mango", weight: 500, option: "Pack of 2" });
  });

  it("squeezes spaces and cuts a value at the limit", () => {
    const long = "x".repeat(VARIANT_VALUE_MAX + 20);
    const out = mergeVariant(undefined, { size: "extra   large", colour: long, option: "" });
    expect(out.size).toBe("extra large");
    expect(String(out.colour)).toHaveLength(VARIANT_VALUE_MAX);
  });

  it("gives an empty object when nothing is set", () => {
    expect(mergeVariant(undefined, { size: "", colour: "", option: "" })).toEqual({});
  });
});

describe("variantInputsFrom", () => {
  it("reads text and numbers, ignores anything else", () => {
    expect(variantInputsFrom({ size: "M", colour: 3, option: { a: 1 } })).toEqual({
      size: "M",
      colour: "3",
      option: "",
    });
    expect(variantInputsFrom(undefined)).toEqual({ size: "", colour: "", option: "" });
  });
});

describe("parseDimsCm", () => {
  it("is null when all three are empty", () => {
    expect(parseDimsCm("", " ", "")).toEqual({ ok: true, mm: null });
  });

  it("turns centimetres into millimetres, with a comma or a point", () => {
    expect(parseDimsCm("12.5", "8,5", "3")).toEqual({ ok: true, mm: [125, 85, 30] });
  });

  it("refuses one or two boxes, zero, text and absurd sizes", () => {
    expect(parseDimsCm("10", "", "")).toEqual({ ok: false });
    expect(parseDimsCm("10", "5", "")).toEqual({ ok: false });
    expect(parseDimsCm("0", "5", "5")).toEqual({ ok: false });
    expect(parseDimsCm("abc", "5", "5")).toEqual({ ok: false });
    expect(parseDimsCm("1001", "5", "5")).toEqual({ ok: false });
    expect(parseDimsCm("-2", "5", "5")).toEqual({ ok: false });
  });
});

describe("dimsInputsFrom", () => {
  it("shows saved millimetres as centimetres", () => {
    expect(dimsInputsFrom([125, 85, 30])).toEqual(["12.5", "8.5", "3"]);
  });

  it("gives empty boxes when nothing is saved", () => {
    expect(dimsInputsFrom(null)).toEqual(["", "", ""]);
    expect(dimsInputsFrom(undefined)).toEqual(["", "", ""]);
    expect(dimsInputsFrom([1, 2])).toEqual(["", "", ""]);
  });
});

describe("BARCODE_PATTERN", () => {
  it("takes 8 digits and 12 to 14 digits", () => {
    for (const ok of ["12345670", "036000291452", "8901234567890", "10012345678902"])
      expect(BARCODE_PATTERN.test(ok), ok).toBe(true);
  });
  it("refuses other lengths, letters and spaces", () => {
    for (const bad of [
      "",
      "1234567",
      "123456789",
      "1234567890123456",
      "8901234 567890",
      "89012345678AB",
    ])
      expect(BARCODE_PATTERN.test(bad), bad).toBe(false);
  });
});
