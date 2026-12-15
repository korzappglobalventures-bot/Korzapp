import { describe, expect, it } from "vitest";
import { markLabelFor, parseCardMarks } from "./card-mark";

describe("card marks", () => {
  it("keeps only well-formed slugs", () => {
    expect([...parseCardMarks(["a-shop", "", 3, null, { x: 1 }, "b-shop"])]).toEqual([
      "a-shop",
      "b-shop",
    ]);
  });
  it("gives an empty set for anything that is not an array", () => {
    for (const v of [null, undefined, {}, "a-shop", 5]) expect(parseCardMarks(v).size).toBe(0);
  });
  it("shows the label only for a verified seller", () => {
    const marks = new Set(["a-shop"]);
    expect(markLabelFor(marks, "a-shop", "Verified Maker")).toBe("Verified Maker");
    expect(markLabelFor(marks, "b-shop", "Verified Maker")).toBeUndefined();
    expect(markLabelFor(undefined, "a-shop", "Verified Maker")).toBeUndefined();
  });
});
