import { describe, expect, it } from "vitest";
import { attributeRows, parseProductAttributes } from "./product-attributes";

describe("parseProductAttributes", () => {
  it("reads text, number and true/false rows", () => {
    const rows = parseProductAttributes({
      attributes: [
        { code: "fssai_number", label: "FSSAI number", type: "text", value: " 10012345678901 " },
        { code: "pieces", label: "Pieces", type: "number", value: 12 },
        { code: "organic", label: "Organic", type: "bool", value: false },
      ],
    });
    expect(rows).toEqual([
      { code: "fssai_number", label: "FSSAI number", value: "10012345678901" },
      { code: "pieces", label: "Pieces", value: 12 },
      { code: "organic", label: "Organic", value: false },
    ]);
  });

  it("skips a malformed row instead of throwing", () => {
    const rows = parseProductAttributes({
      attributes: [
        null,
        "text",
        [1],
        { code: 1, label: "Bad code", value: "x" },
        { code: "a", label: "", value: "empty label" },
        { code: "b", label: "Empty value", value: "   " },
        { code: "c", label: "Object value", value: { x: 1 } },
        { code: "d", label: "Not a number", value: Number.NaN },
        { code: "ok", label: "Fine", value: "yes" },
      ],
    });
    expect(rows).toEqual([{ code: "ok", label: "Fine", value: "yes" }]);
  });

  it("gives an empty list for anything that is not the documented answer", () => {
    expect(parseProductAttributes(null)).toEqual([]);
    expect(parseProductAttributes([])).toEqual([]);
    expect(parseProductAttributes({})).toEqual([]);
    expect(parseProductAttributes({ attributes: "x" })).toEqual([]);
  });
});

describe("attributeRows", () => {
  const words = { yes: "Yes", no: "No" };

  it("words true and false and keeps text as it is", () => {
    expect(
      attributeRows(
        [
          { code: "organic", label: "Organic", value: true },
          { code: "framed", label: "Comes framed", value: false },
          { code: "diet", label: "Veg or non-veg", value: "Vegetarian" },
        ],
        words,
        "en",
      ),
    ).toEqual([
      { code: "organic", label: "Organic", value: "Yes" },
      { code: "framed", label: "Comes framed", value: "No" },
      { code: "diet", label: "Veg or non-veg", value: "Vegetarian" },
    ]);
  });

  it("writes a number in the visitor's number format", () => {
    const rows = attributeRows([{ code: "w", label: "Weight", value: 1234.5 }], words, "en");
    expect(rows).toEqual([{ code: "w", label: "Weight", value: "1,234.5" }]);
  });

  it("gives no rows for no attributes", () => {
    expect(attributeRows([], words, "hi")).toEqual([]);
  });
});
