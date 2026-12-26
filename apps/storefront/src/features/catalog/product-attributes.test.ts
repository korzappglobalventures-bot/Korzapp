import { describe, expect, it } from "vitest";
import { attributeRows, parseProductAttributes } from "./product-attributes";

describe("parseProductAttributes", () => {
  it("reads text, number and true/false rows", () => {
    const rows = parseProductAttributes({
      attributes: [
        {
          code: "fssai_number",
          label: "FSSAI number",
          label_hi: "FSSAI नंबर",
          type: "text",
          value: " 10012345678901 ",
        },
        {
          code: "diet",
          label: "Veg or non-veg",
          type: "enum",
          value: "Vegetarian",
          value_hi: "शाकाहारी",
        },
        { code: "pieces", label: "Pieces", type: "number", value: 12 },
        { code: "organic", label: "Organic", type: "bool", value: false },
      ],
    });
    expect(rows).toEqual([
      {
        code: "fssai_number",
        label: "FSSAI number",
        labelHi: "FSSAI नंबर",
        valueHi: null,
        value: "10012345678901",
      },
      {
        code: "diet",
        label: "Veg or non-veg",
        labelHi: null,
        valueHi: "शाकाहारी",
        value: "Vegetarian",
      },
      { code: "pieces", label: "Pieces", labelHi: null, valueHi: null, value: 12 },
      { code: "organic", label: "Organic", labelHi: null, valueHi: null, value: false },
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
    expect(rows).toEqual([
      { code: "ok", label: "Fine", labelHi: null, valueHi: null, value: "yes" },
    ]);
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
  const a = (
    code: string,
    label: string,
    value: string | number | boolean,
    labelHi: string | null = null,
  ) => ({ code, label, labelHi, valueHi: null, value });

  it("words true and false and keeps text as it is", () => {
    expect(
      attributeRows(
        [
          a("organic", "Organic", true),
          a("framed", "Comes framed", false),
          a("diet", "Veg or non-veg", "Vegetarian"),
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
    const rows = attributeRows([a("w", "Weight", 1234.5)], words, "en");
    expect(rows).toEqual([{ code: "w", label: "Weight", value: "1,234.5" }]);
  });

  it("uses the Hindi label in Hindi when there is one, else the English label", () => {
    const rows = attributeRows(
      [a("x", "Fabric", "Cotton", "कपड़ा"), a("y", "Fit", "Slim")],
      words,
      "hi",
    );
    expect(rows.map((r) => r.label)).toEqual(["कपड़ा", "Fit"]);
    expect(attributeRows([a("x", "Fabric", "Cotton", "कपड़ा")], words, "en")[0]?.label).toBe(
      "Fabric",
    );
  });

  it("shows the Hindi word of a dropdown choice in Hindi only, and the stored choice otherwise", () => {
    const diet = {
      code: "diet",
      label: "Veg or non-veg",
      labelHi: null,
      valueHi: "शाकाहारी",
      value: "Vegetarian",
    };
    expect(attributeRows([diet], words, "hi")[0]?.value).toBe("शाकाहारी");
    expect(attributeRows([diet], words, "en")[0]?.value).toBe("Vegetarian");
    expect(attributeRows([{ ...diet, valueHi: null }], words, "hi")[0]?.value).toBe("Vegetarian");
  });

  it("gives no rows for no attributes", () => {
    expect(attributeRows([], words, "hi")).toEqual([]);
  });
});
