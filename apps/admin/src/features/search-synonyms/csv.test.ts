import { describe, expect, it } from "vitest";
import { buildSheet, countPlan, csvField, parseCsv, planSheet } from "./csv";
import type { Synonym } from "./schema";

const syn = (
  id: number,
  term: string,
  equivalents: string[],
  reviewed = false,
  locale: "hi" | "en" = "hi",
): Synonym => ({
  id,
  term,
  equivalents,
  locale,
  term_key: term,
  equivalent_keys: [],
  source: "seed",
  reviewed,
  version: 1,
  updated_at: "2026-01-01T00:00:00Z",
});
const existing = [
  syn(1, "badam", ["almond"]),
  syn(2, "kaju", ["cashew"], true),
  syn(3, "tea", ["chai"], false, "en"),
];
const H = "term,equivalents,language,checked,verdict,suggestion\r\n";
const items = (csv: string) => {
  const p = planSheet(csv, existing);
  if (!p.ok) throw new Error(p.error);
  return p.items;
};

describe("csv reading and writing", () => {
  it("reads quotes, doubled quotes, line breaks in quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,"b,1","c""d"\r\n"x\ny",z\r\n\r\n')).toEqual([
      ["a", "b,1", 'c"d'],
      ["x\ny", "z"],
    ]);
  });
  it("marks a formula-looking cell as text and the sheet reads it back", () => {
    expect(csvField("=1+1")).toBe("'=1+1");
    const rows = parseCsv(buildSheet([syn(9, "x", ["a | b".replace(" | ", "")])]));
    expect(rows[0]).toEqual([
      "term",
      "equivalents",
      "language",
      "checked",
      "verdict",
      "suggestion",
    ]);
    expect(rows[1]).toEqual(["x", "ab", "hi", "no", "", ""]);
  });
  it("round-trips an exported sheet to no changes", () => {
    const p = planSheet(buildSheet(existing), existing);
    expect(p.ok && countPlan(p.items).skip).toBe(3);
  });
});

describe("planning a reviewed sheet", () => {
  it("rejects a sheet without the needed columns or too big", () => {
    expect(planSheet("", existing)).toEqual({ ok: false, error: "empty" });
    expect(planSheet("a,b\n1,2", existing)).toEqual({ ok: false, error: "noHeader" });
    expect(planSheet("x".repeat(1_000_001), existing)).toEqual({ ok: false, error: "tooBig" });
  });
  it("leaves empty verdicts alone and marks ok rows once", () => {
    const r = items(
      `${H}badam,almond,,no,,\r\nkaju,cashew,,yes,ok,\r\nbadam,almond,,no,OK,\r\nbadam,,,,ok,`,
    );
    expect(r.map((i) => i.action)).toEqual(["skip", "skip", "check", "error"]);
    expect(r[3]!.error).toBe("duplicateRow");
    expect(items(`${H}badam,almond,,no,ok,`)[0]!.action).toBe("check");
  });
  it("changes words from the suggestion, and treats an equal suggestion as just checked", () => {
    const [a, b, c] = items(
      `${H}badam,almond,,no,change,"almond | बादाम"\r\nbadam,,,,change,\r\nkaju,,,,change,CASHEW`,
    );
    expect(a).toMatchObject({ action: "change", equivalents: ["almond", "बादाम"] });
    expect(b!.error).toBe("duplicateRow");
    expect(c!.action).toBe("skip");
    expect(items(`${H}badam,,,,change,`)[0]!.error).toBe("noSuggestion");
  });
  it("removes and adds only when asked, and reads language", () => {
    const r = items(
      `${H}tea,,en,,remove,\r\nnew,,hi,,add,"a;b"\r\nbadam,,,,add,x\r\nghost,,,,ok,\r\nkaju,,fr,,ok,\r\nkaju,,,,maybe,`,
    );
    expect(r.map((i) => i.action)).toEqual(["remove", "add", "error", "error", "error", "error"]);
    expect(r[1]!.equivalents).toEqual(["a", "b"]);
    expect(r.slice(2).map((i) => i.error)).toEqual([
      "duplicateRow",
      "notFound",
      "unknownLanguage",
      "unknownVerdict",
    ]);
  });
  it("applies the server limits before any call", () => {
    expect(items(`${H}a b c d,,,,add,x`)[0]!.error).toBe("termWords");
    expect(items(`${H}new,,,,add,`)[0]!.error).toBe("noEquivalents");
  });
});
