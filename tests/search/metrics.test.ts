import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helpers without types
import { dcg, evaluate, gain, ndcgAtK, reciprocalRank } from "./metrics.mjs";
// @ts-expect-error plain .mjs helpers without types
import { buildSql, loadGolden, parseResults } from "./score.mjs";

const exp = [
  { slug: "a", grade: 3 },
  { slug: "b", grade: 1 },
];

describe("search metrics", () => {
  it("gain is 2^g - 1", () => {
    expect([gain(0), gain(1), gain(2), gain(3)]).toEqual([0, 1, 3, 7]);
  });

  it("reciprocal rank", () => {
    expect(reciprocalRank(["a", "x"], exp)).toBe(1);
    expect(reciprocalRank(["x", "b"], exp)).toBe(0.5);
    expect(reciprocalRank(["x", "y"], exp)).toBe(0);
    expect(reciprocalRank([], exp)).toBe(0);
  });

  it("reciprocal rank respects k and ignores repeated slugs", () => {
    expect(reciprocalRank(["x", "x", "a"], exp)).toBe(1 / 2); // duplicate x collapses
    expect(reciprocalRank(["x", "y", "a"], exp, 2)).toBe(0);
  });

  it("dcg discounts by log2(rank + 1)", () => {
    expect(dcg([7, 1])).toBeCloseTo(7 + 1 / Math.log2(3), 10);
  });

  it("ndcg is 1 for the ideal order and lower otherwise", () => {
    expect(ndcgAtK(["a", "b"], exp)).toBeCloseTo(1, 10);
    const swapped = ndcgAtK(["b", "a"], exp);
    expect(swapped).toBeCloseTo((1 + 7 / Math.log2(3)) / (7 + 1 / Math.log2(3)), 10);
    expect(swapped).toBeLessThan(1);
  });

  it("ndcg is 0 with no hits, 0 with nothing expected, and does not double count duplicates", () => {
    expect(ndcgAtK(["x"], exp)).toBe(0);
    expect(ndcgAtK(["a"], [])).toBe(0);
    expect(ndcgAtK(["a", "a", "a"], [{ slug: "a", grade: 3 }])).toBeCloseTo(1, 10);
  });

  it("ndcg only counts the top k", () => {
    expect(ndcgAtK(["x", "y", "a"], [{ slug: "a", grade: 3 }], 2)).toBe(0);
  });

  it("evaluate: MRR/NDCG skip expected-zero queries; zero rate and flags are reported", () => {
    const queries = [
      { q: "one", lang: "en", expected: [{ slug: "a", grade: 3 }] },
      { q: "two", lang: "hi", expected: [{ slug: "a", grade: 3 }] },
      { q: "none", lang: "zero", expected: [] },
      { q: "leak", lang: "zero", expected: [] },
    ];
    const r = evaluate(queries, { one: ["a"], two: ["x", "a"], none: [], leak: ["z"] });
    expect(r.mrr).toBeCloseTo((1 + 0.5) / 2, 10);
    expect(r.zeroResultRate).toBe(0.25 * 1); // only "none" returned nothing
    expect(r.unexpectedResults.map((x: { q: string }) => x.q)).toEqual(["leak"]);
    expect(r.unexpectedZero).toEqual([]);
    expect(r.byLang.en.n).toBe(1);
    expect(r.missing).toEqual([]);
  });

  it("evaluate: a query with no recorded result scores 0 and is listed as missing", () => {
    const r = evaluate([{ q: "q", lang: "en", expected: [{ slug: "a", grade: 3 }] }], {});
    expect(r.mrr).toBe(0);
    expect(r.missing).toEqual(["q"]);
    expect(r.unexpectedZero).toHaveLength(1);
  });
});

describe("score.mjs helpers", () => {
  it("parseResults reads api.search_products output and the bare slugs form", () => {
    const runs = parseResults(
      JSON.stringify([
        { q: "a", result: { items: [{ slug: "s1" }, { slug: "s2" }] } },
        { q: "b", slugs: ["s3"] },
      ]),
    );
    expect(runs.get("a")).toEqual(["s1", "s2"]);
    expect(runs.get("b")).toEqual(["s3"]);
  });

  it("buildSql escapes quotes and numbers the rows", () => {
    const sql = buildSql([{ q: "it's", lang: "en", expected: [] }]);
    expect(sql).toContain("(1, 'it''s')");
    expect(sql).toContain("api.search_products(q)");
  });

  it("the committed golden file is well formed, with unique queries and 5+ zero-result entries", () => {
    const golden = loadGolden(fileURLToPath(new URL("./golden-queries.json", import.meta.url)));
    expect(golden.length).toBeGreaterThanOrEqual(50);
    const langs = new Set(golden.map((g: { lang: string }) => g.lang));
    expect([...langs].sort()).toEqual(["en", "hi", "hinglish", "typo", "zero"]);
    const zero = golden.filter((g: { expected: unknown[] }) => g.expected.length === 0);
    expect(zero.length).toBeGreaterThanOrEqual(5);
    for (const g of golden) {
      for (const e of g.expected) {
        expect([1, 2, 3]).toContain(e.grade);
        expect(e.slug).toMatch(/^demo-/);
      }
    }
  });
});
