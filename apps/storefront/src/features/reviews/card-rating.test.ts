import { describe, expect, it } from "vitest";
import { parseCardRatings, toCardRatingProps } from "./card-rating";
import { reviewsT } from "./reviews-t";

describe("parseCardRatings", () => {
  it("keeps only well-formed rows with at least one review", () => {
    const m = parseCardRatings([
      { product_id: "p1", count: 12, average: 4.25 },
      { product_id: "p2", count: 0, average: null },
      { product_id: 7, count: 3, average: 4 },
      null,
      { product_id: "p3", count: "x", average: 4 },
    ]);
    expect([...m.keys()]).toEqual(["p1"]);
    expect(m.get("p1")).toEqual({ average: 4.25, count: 12 });
  });
  it("answers nothing for anything that is not a list", () => {
    expect(parseCardRatings(null).size).toBe(0);
    expect(parseCardRatings({ product_id: "p1" }).size).toBe(0);
  });
});

describe("toCardRatingProps", () => {
  it("has nothing for a product without reviews (never '0 stars')", () => {
    const t = reviewsT("en");
    expect(toCardRatingProps(t, undefined)).toBeUndefined();
    expect(toCardRatingProps(t, { average: 0, count: 0 })).toBeUndefined();
  });
  it("writes the accessible name in words, in English and Hindi", () => {
    expect(toCardRatingProps(reviewsT("en"), { average: 4.25, count: 12 })).toEqual({
      average: "4.3",
      count: "12",
      label: "4.3 out of 5 stars, 12 reviews",
    });
    expect(toCardRatingProps(reviewsT("en"), { average: 5, count: 1 })?.label).toBe(
      "5.0 out of 5 stars, 1 review",
    );
    expect(toCardRatingProps(reviewsT("hi"), { average: 4, count: 2 })?.label).toContain("स्टार");
  });
});
