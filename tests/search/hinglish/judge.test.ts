import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helpers without types
import { buildFullSql, buildJudgeSql, loadSpec, parseRun } from "./eval.mjs";
// @ts-expect-error plain .mjs helpers without types
import {
  compile,
  countGrades,
  evaluateRun,
  grade,
  idealGains,
  scoreQuery,
  wordsRegex,
} from "./judge.mjs";

const spec = {
  concepts: {
    diya: { words: ["diya", "deepak"], exclude: ["diya stand"] },
    kurta: { words: ["kurta", "kurti"], related: ["pathani suit"] },
    ghee: { words: ["ghee"], categories: ["food"] },
  },
  modifiers: { brass: ["brass"], men: ["men"], cotton: ["cotton"] },
  queries: [
    { q: "pital diya", lang: "hinglish", kind: "phrase", concept: "diya", mods: ["brass"] },
    {
      q: "mens cotton kurta",
      lang: "hinglish",
      kind: "phrase",
      concept: "kurta",
      mods: ["men", "cotton"],
    },
    { q: "ghee", lang: "hinglish", kind: "noun", concept: "ghee" },
    { q: "nothing here", lang: "hinglish", kind: "noun", concept: "kurta", mods: ["brass"] },
  ],
};
const compiled = compile(spec);
const item = (title: string, category = "x") => ({ title, category });
const q = (i: number) => spec.queries[i];

describe("wordsRegex", () => {
  it("matches whole words and phrases only, case-insensitively", () => {
    const re = wordsRegex(["diya", "oil lamp"]);
    expect(re.test("Brass Diya Set")).toBe(true);
    expect(re.test("Handmade OIL   LAMP")).toBe(true);
    expect(re.test("Diyas for puja")).toBe(false);
    expect(re.test("Pandiya")).toBe(false);
    expect(wordsRegex([])).toBeNull();
    expect(wordsRegex(["t-shirt"]).test("Cotton T-Shirt for Men")).toBe(true);
    expect(wordsRegex(["men"]).test("Women Kurta")).toBe(false);
  });
});

describe("grade", () => {
  it("one modifier: the right thing in the right material is 3, the right thing in another material is 1, the wrong thing is 0", () => {
    expect(grade(item("Brass Diya Set"), q(0), compiled)).toBe(3);
    expect(grade(item("Clay Deepak"), q(0), compiled)).toBe(1);
    expect(grade(item("Brass Bowl"), q(0), compiled)).toBe(0);
  });
  it("an exclude phrase removes a product that merely contains the word", () => {
    expect(grade(item("Brass Diya Stand"), q(0), compiled)).toBe(0);
  });
  it("two modifiers: 3, 2 or 1 by how many match", () => {
    expect(grade(item("Cotton Kurta for Men"), q(1), compiled)).toBe(3);
    expect(grade(item("Cotton Kurti"), q(1), compiled)).toBe(2);
    expect(grade(item("Silk Kurta"), q(1), compiled)).toBe(1);
  });
  it("a related word alone is grade 1, whatever the modifiers", () => {
    expect(grade(item("Pathani Suit"), q(1), compiled)).toBe(1);
  });
  it("a category restriction keeps look-alikes out", () => {
    expect(grade(item("Desi Ghee Ladoo", "sweets"), q(2), compiled)).toBe(0);
    expect(grade(item("Pure Ghee", "food"), q(2), compiled)).toBe(3);
  });
  it("an unknown concept or modifier is an error, never a silent zero", () => {
    expect(() => grade(item("x"), { q: "x", concept: "nope" }, compiled)).toThrow();
    expect(() =>
      grade(item("Kurta"), { q: "x", concept: "kurta", mods: ["nope"] }, compiled),
    ).toThrow();
  });
});

describe("scoring", () => {
  const corpus = [item("Brass Diya"), item("Brass Deepak"), item("Clay Diya"), item("Steel Bowl")];
  it("counts grades over the corpus and builds the ideal ranking", () => {
    const n = countGrades(corpus, q(0), compiled);
    expect(n).toEqual({ 3: 2, 2: 0, 1: 1 });
    expect(idealGains(n, 10)).toEqual([7, 7, 1]);
    expect(idealGains(n, 2)).toEqual([7, 7]);
  });
  it("a perfect ranking scores NDCG 1, a reversed one less, an empty one 0", () => {
    const n = { 3: 2, 2: 0, 1: 1 };
    expect(scoreQuery([3, 3, 1], n).ndcg).toBeCloseTo(1, 10);
    expect(scoreQuery([1, 3, 3], n).ndcg).toBeLessThan(1);
    const empty = scoreQuery([], n);
    expect(empty.ndcg).toBe(0);
    expect(empty.rr).toBe(0);
    expect(empty.returned).toBe(0);
  });
  it("reciprocal rank, rank-1 hit and precision of the best grade", () => {
    const s = scoreQuery([0, 0, 3, 3], { 3: 5, 2: 0, 1: 0 });
    expect(s.rr).toBeCloseTo(1 / 3, 10);
    expect(s.atOne).toBe(0);
    expect(s.precision).toBeCloseTo(0.5, 10);
  });
  it("a query nothing in the corpus answers is reported, not scored as a failure", () => {
    const run = evaluateRun(spec, [{ q: "pital diya", items: [item("Brass Diya")] }], corpus, 10);
    expect(run.unjudgeable).toContain("nothing here");
    expect(run.rows.find((r: { q: string }) => r.q === "pital diya")?.ndcg).toBeGreaterThan(0.5);
    expect(run.unjudgeable).toContain("ghee"); // no ghee in this tiny corpus
    expect(run.missing).toEqual([]);
  });
});

describe("the real query file", () => {
  const real = loadSpec();
  it("loads, has no duplicates and uses only known concepts and modifiers", () => {
    expect(real.queries.length).toBeGreaterThan(200);
    const langs = new Set(real.queries.map((x: { lang: string }) => x.lang));
    expect([...langs].sort()).toEqual(["hi", "hinglish", "typo"]);
  });
  it("prints a judge statement that runs every query once and dumps the corpus", () => {
    const sql = buildJudgeSql(real);
    expect((sql.match(/^\s+\(\d+, '/gm) ?? []).length).toBe(real.queries.length);
    expect(sql).toContain("search.product_doc");
    expect(sql.trim().endsWith(";")).toBe(true);
    expect(buildFullSql(real)).toContain("rollback;");
  });
  it("parses a run file", () => {
    const run = parseRun(
      JSON.stringify({ results: [{ q: "a", items: [] }], corpus: [["Brass Diya", "zz"]] }),
    );
    expect(run.corpus).toEqual([{ title: "Brass Diya", category: "zz" }]);
    expect(() => parseRun("{}")).toThrow();
  });
});
