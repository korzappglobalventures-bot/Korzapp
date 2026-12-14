import { describe, expect, it } from "vitest";
import {
  checkCustomisation,
  parseChoices,
  parseCustomisationInput,
  type CustomisationField,
} from "./customisation";

const ENGRAVING: CustomisationField = {
  code: "engraving",
  label: "Name to engrave",
  type: "text",
  required: true,
  maxLen: 10,
  priceDeltaPaise: 5000,
  options: [],
};
const COLOUR: CustomisationField = {
  code: "colour",
  label: "Colour",
  type: "choice",
  required: false,
  maxLen: null,
  priceDeltaPaise: 0,
  options: [
    { value: "red", label: "Red", priceDeltaPaise: 0 },
    { value: "gold", label: "Gold", priceDeltaPaise: 10000 },
  ],
};
const FIELDS = [ENGRAVING, COLOUR];

describe("checkCustomisation (mirrors catalog.customisation_check)", () => {
  it("needs a required field, and treats blanks as empty", () => {
    expect(checkCustomisation(FIELDS, {}).problems).toEqual({ engraving: "required" });
    expect(checkCustomisation(FIELDS, { engraving: "   " }).problems).toEqual({
      engraving: "required",
    });
  });

  it("adds the text price when filled in and the option price when chosen", () => {
    const r = checkCustomisation(FIELDS, { engraving: "  Asha ", colour: "gold" });
    expect(r.problems).toEqual({});
    expect(r.deltaPaise).toBe(15000);
    expect(r.values).toEqual({ engraving: "Asha", colour: "gold" });
  });

  it("charges nothing for an optional field left empty", () => {
    const r = checkCustomisation(FIELDS, { engraving: "Asha" });
    expect(r.deltaPaise).toBe(5000);
    expect(r.values).toEqual({ engraving: "Asha" });
  });

  it("limits the length by characters, not bytes", () => {
    expect(checkCustomisation(FIELDS, { engraving: "a".repeat(11) }).problems).toEqual({
      engraving: "tooLong",
    });
    expect(checkCustomisation(FIELDS, { engraving: "आशा".repeat(3) }).problems).toEqual({});
  });

  it("refuses a choice that is not an option and does not price it", () => {
    const r = checkCustomisation(FIELDS, { engraving: "Asha", colour: "blue" });
    expect(r.problems).toEqual({ colour: "invalidChoice" });
    expect(r.deltaPaise).toBe(5000);
  });

  it("is a no-op for a product without fields", () => {
    expect(checkCustomisation([], { anything: "x" })).toEqual({
      problems: {},
      deltaPaise: 0,
      values: {},
    });
  });
});

describe("parseCustomisationInput (Server Action shape check)", () => {
  it("treats a missing value as no customisation", () => {
    expect(parseCustomisationInput(null)).toEqual({});
    expect(parseCustomisationInput("")).toEqual({});
  });
  it("accepts an object of strings", () => {
    expect(parseCustomisationInput('{"engraving":"Asha"}')).toEqual({ engraving: "Asha" });
  });
  it("rejects anything else", () => {
    expect(parseCustomisationInput("not json")).toBeNull();
    expect(parseCustomisationInput("[]")).toBeNull();
    expect(parseCustomisationInput('{"engraving":5}')).toBeNull();
    expect(parseCustomisationInput('{"Bad Key":"x"}')).toBeNull();
    expect(parseCustomisationInput(`{"a":"${"x".repeat(501)}"}`)).toBeNull();
    expect(parseCustomisationInput(new File([], "x") as unknown as FormDataEntryValue)).toBeNull();
    const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, "v"]));
    expect(parseCustomisationInput(JSON.stringify(many))).toBeNull();
  });
});

describe("parseChoices", () => {
  it("turns the server snapshot into an ordered list", () => {
    expect(
      parseChoices({
        colour: { label: "Colour", value: "gold", value_label: "Gold", price_delta_paise: 10000 },
        engraving: { label: "Name", value: "Asha", price_delta_paise: 5000 },
      }),
    ).toEqual([
      { code: "colour", label: "Colour", valueLabel: "Gold", priceDeltaPaise: 10000 },
      { code: "engraving", label: "Name", valueLabel: "Asha", priceDeltaPaise: 5000 },
    ]);
  });
  it("is empty for a plain line", () => {
    expect(parseChoices({})).toEqual([]);
    expect(parseChoices(null)).toEqual([]);
    expect(parseChoices([])).toEqual([]);
  });
});
