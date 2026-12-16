import { describe, expect, it } from "vitest";
import { parseRankDisclosure } from "./ranking";

describe("parseRankDisclosure", () => {
  it("reads no signals", () => {
    expect(
      parseRankDisclosure({ signals: [], rating_min_reviews: null, recency_days: null }),
    ).toEqual({
      signals: [],
      ratingMinReviews: null,
      recencyDays: null,
    });
  });
  it("reads active signals with their numbers", () => {
    const d = parseRankDisclosure({
      signals: [
        { key: "stock", weight: 10 },
        { key: "rating", weight: 20 },
        { key: "recency", weight: 5 },
      ],
      rating_min_reviews: 5,
      recency_days: 90,
    });
    expect(d.signals.map((s) => s.key)).toEqual(["stock", "rating", "recency"]);
    expect(d.ratingMinReviews).toBe(5);
    expect(d.recencyDays).toBe(90);
  });
  it("drops a signal with weight 0 (it does not order anything)", () => {
    expect(parseRankDisclosure({ signals: [{ key: "stock", weight: 0 }] }).signals).toEqual([]);
  });
  it.each([
    null,
    "x",
    {},
    { signals: "no" },
    { signals: [{ key: "paid", weight: 5 }] },
    { signals: [{ key: "stock", weight: -1 }] },
    { signals: [{ key: "stock", weight: 1.5 }] },
    { signals: [{ key: "rating", weight: 5 }], rating_min_reviews: null },
    { signals: [{ key: "recency", weight: 5 }], recency_days: 0 },
  ])("refuses a shape it does not know: %j", (v) => {
    expect(() => parseRankDisclosure(v)).toThrow();
  });
});
