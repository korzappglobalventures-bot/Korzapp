import { describe, expect, it } from "vitest";
import {
  attributeName,
  choiceName,
  buildAttributes,
  rawFromStored,
  sameAttributes,
  unusedStoredCodes,
  validateAttributes,
} from "./attributes";
import type { CategoryAttribute } from "./detail-schema";

const defs: CategoryAttribute[] = [
  {
    code: "fabric",
    label: "Fabric",
    type: "enum",
    enum_values: ["cotton", "silk"],
    required: true,
  },
  { code: "length_cm", label: "Length", type: "number", enum_values: null, required: false },
  { code: "handmade", label: "Handmade", type: "bool", enum_values: null, required: false },
  { code: "pattern", label: "Pattern", type: "text", enum_values: null, required: false },
];

describe("attributes", () => {
  it("reads stored values into strings and ignores odd shapes", () => {
    expect(rawFromStored({ a: "x", b: 3, c: true, d: { n: 1 }, e: null })).toEqual({
      a: "x",
      b: "3",
      c: "true",
    });
  });

  it("flags a missing required value and a bad enum, number or bool", () => {
    expect(validateAttributes(defs, {})).toEqual({ fabric: "required" });
    expect(
      validateAttributes(defs, { fabric: "nylon", length_cm: "abc", handmade: "maybe" }),
    ).toEqual({
      fabric: "invalid",
      length_cm: "invalid",
      handmade: "invalid",
    });
    expect(
      validateAttributes(defs, { fabric: "silk", length_cm: "12.5", handmade: "false" }),
    ).toEqual({});
  });

  it("builds typed values, drops emptied ones and keeps values the category does not define", () => {
    const out = buildAttributes({ title_hi: "x", pattern: "old", length_cm: 5 }, defs, {
      fabric: "silk",
      length_cm: "",
      handmade: "true",
      pattern: " stripe ",
    });
    expect(out).toEqual({ title_hi: "x", fabric: "silk", handmade: true, pattern: "stripe" });
  });

  it("compares without caring about key order", () => {
    expect(sameAttributes({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameAttributes({ a: 1 }, { a: 2 })).toBe(false);
  });

  it("lists stored codes the category does not use", () => {
    expect(unusedStoredCodes({ fabric: "silk", title_hi: "x", gone: 1 }, defs)).toEqual([
      "title_hi",
      "gone",
    ]);
  });
});

describe("attributeName", () => {
  it("uses the Hindi label only in Hindi and only when one is set", () => {
    const def = { label: "Fabric", label_hi: "कपड़ा" };
    expect(attributeName(def, "hi")).toBe("कपड़ा");
    expect(attributeName(def, "en")).toBe("Fabric");
    expect(attributeName({ label: "Fabric", label_hi: null }, "hi")).toBe("Fabric");
    expect(attributeName({ label: "Fabric" }, "hi")).toBe("Fabric");
  });
});

describe("choiceName", () => {
  const def = {
    enum_values: ["Vegetarian", "Non-vegetarian"],
    enum_values_hi: ["शाकाहारी", "मांसाहारी"],
  };
  it("gives the Hindi word in Hindi, and the stored choice everywhere else", () => {
    expect(choiceName(def, "Non-vegetarian", "hi")).toBe("मांसाहारी");
    expect(choiceName(def, "Non-vegetarian", "en")).toBe("Non-vegetarian");
  });
  it("falls back to the choice when there is no Hindi list or the choice is not in the list", () => {
    expect(choiceName({ enum_values: ["A"], enum_values_hi: null }, "A", "hi")).toBe("A");
    expect(choiceName({ enum_values: ["A"] }, "A", "hi")).toBe("A");
    expect(choiceName(def, "Egg", "hi")).toBe("Egg");
  });
});
