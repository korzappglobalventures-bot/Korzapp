import { describe, expect, it } from "vitest";
import { applyAttributes, isValid, parseImport, type CategoryRef } from "./model";
import { mergeParts } from "./multi";

const cats: CategoryRef[] = [
  { id: "c-pot", name: "Pottery" },
  { id: "c-snack", name: "Snacks" },
];
const HEAD =
  "product_ref,title,category,description,hsn_code,origin_country,made_by_me,sku_code,stock_type,lead_time_days,mrp,selling_price,stock_qty";
const row = (ref: string, title: string, cat: string, sku: string, extra = "") =>
  `${ref},${title},${cat},,6912,IN,yes,${sku},ready,,1000,799,5${extra}`;

const potFile = [
  HEAD,
  row("P1", "Blue pot", "Pottery", "POT-S"),
  row("P2", "Plate", "Pottery", "PLATE"),
].join("\r\n");
const snackFile = [
  `${HEAD},brand,barcode,attribute:diet`,
  row("P1", "Masala nuts", "Snacks", "NUTS", ",,,Veg"),
].join("\r\n");

describe("several files in one import", () => {
  it("a single file is passed on as it is", () => {
    const m = mergeParts([{ name: "a.csv", csv: potFile }]);
    expect(m).toEqual({ csv: potFile, lines: undefined, sources: null });
  });

  it("puts the files under one another, with every file's own columns", () => {
    const m = mergeParts([
      { name: "pots.csv", csv: potFile },
      { name: "snacks.csv", csv: snackFile },
    ]);
    expect(m.sources).toEqual(["pots.csv", "pots.csv", "snacks.csv"]);
    expect(m.lines).toEqual([2, 3, 2]);
    const p = parseImport(m.csv, cats, []);
    expect(p.fileError).toBeNull();
    expect(p.rows).toHaveLength(3);
    applyAttributes(
      p.rows,
      new Map([
        ["c-pot", []],
        [
          "c-snack",
          [
            {
              code: "diet",
              label: "Diet",
              type: "text" as const,
              enum_values: null,
              required: true,
            },
          ],
        ],
      ]),
    );
    expect(p.rows.every(isValid)).toBe(true);
    expect(p.rows[2]!.attributes).toEqual({ diet: "Veg" });
    expect(p.rows[0]!.attributes).toEqual({});
  });

  it("a product code that two files use is two products, never one that gets mixed up", () => {
    const m = mergeParts([
      { name: "pots.csv", csv: potFile },
      { name: "snacks.csv", csv: snackFile },
    ]);
    const p = parseImport(m.csv, cats, []);
    expect(p.rows.map((r) => r.ref)).toEqual(["P1@1", "P2", "P1@2"]);
    // not flagged as one product whose rows disagree
    expect(p.rows.flatMap((r) => r.errors.map((e) => e.code))).not.toContain("productMismatch");
  });

  it("finds a variant code used in two files", () => {
    const other = [HEAD, row("Q1", "Other pot", "Pottery", "POT-S")].join("\r\n");
    const m = mergeParts([
      { name: "a.csv", csv: potFile },
      { name: "b.csv", csv: other },
    ]);
    const p = parseImport(m.csv, cats, []);
    expect(p.rows[2]!.errors.map((e) => e.code)).toContain("skuDuplicate");
  });

  it("keeps the line numbers of a matched file", () => {
    const m = mergeParts([
      { name: "a.csv", csv: potFile },
      { name: "b.csv", csv: snackFile, lines: [7] },
    ]);
    expect(m.lines).toEqual([2, 3, 7]);
    expect(parseImport(m.csv, cats, [], m.lines).rows.map((r) => r.line)).toEqual([2, 3, 7]);
  });
});
