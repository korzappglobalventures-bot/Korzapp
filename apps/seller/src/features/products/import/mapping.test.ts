import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { applyAttributes, isValid, parseImport, type CategoryRef } from "./model";
import {
  buildMappedCsv,
  cleanNumber,
  choiceFor,
  distinctValues,
  emptyMapping,
  matchChoice,
  norm,
  guessCategories,
  guessColumns,
  initialMapping,
  loadMapping,
  mappingProblems,
  saveMapping,
  type Mapping,
} from "./mapping";

const cats = [
  { id: "c-snack", name: "Snacks and namkeen", slug: "snacks-and-namkeen" },
  { id: "c-men", name: "Men's clothing" },
  { id: "c-women", name: "Women's clothing" },
  { id: "c-pot", name: "Pottery and terracotta" },
];
const asRefs: CategoryRef[] = cats;

const table = [
  ["Product Name", "Price", "MRP", "Qty", "Type", "HSN", "Notes"],
  ["Masala peanuts", "₹ 90", "100", "25", "Namkeen", "2008", "x"],
  ["", "", "", "", "", "", ""],
  ["Cotton kurta", "1,200", "1500", "4", "Women's clothing", "6104", ""],
  ["Clay pot", "300", "350", "0", "pottery", "6912", ""],
  ["", "", "", "", "", "", ""],
];

describe("guessing", () => {
  it("matches the column names a seller usually uses", () => {
    const c = guessColumns(table[0]!);
    expect(c["title"]).toBe(0);
    expect(c["selling_price"]).toBe(1);
    expect(c["mrp"]).toBe(2);
    expect(c["stock_qty"]).toBe(3);
    expect(c["category"]).toBe(4);
    expect(c["hsn_code"]).toBe(5);
    expect(c["description"]).toBeNull();
  });
  it("guesses Hindi headers (vowel signs are kept)", () => {
    const c = guessColumns(["नाम", "श्रेणी", "कीमत", "एमआरपी", "स्टॉक", "HSN"]);
    expect(c["title"]).toBe(0);
    expect(c["category"]).toBe(1);
    expect(c["selling_price"]).toBe(2);
    expect(c["mrp"]).toBe(3);
    expect(c["stock_qty"]).toBe(4);
    expect(c["hsn_code"]).toBe(5);
  });
  it("a detail called like a base word (Product type) is not taken by the category", () => {
    const header = ["Name", "", "Price", "Product type"];
    const c = guessColumns(header, [{ code: "product_type", label: "Product type" }], true);
    expect(c["attribute:product_type"]).toBe(3);
    expect(c["category"]).toBeUndefined();
  });
  it("uses a column for one field only", () => {
    const c = guessColumns(["Price", "Selling price"]);
    expect(c["selling_price"]).toBe(1);
    expect(Object.values(c).filter((v) => v === 0)).toHaveLength(1);
  });
  it("matches an attribute by its label", () => {
    const c = guessColumns(["Name", "Diet"], [{ code: "diet", label: "Diet" }]);
    expect(c["attribute:diet"]).toBe(1);
  });
  it("matches category words only when exactly one category fits", () => {
    const g = guessCategories(["Women's clothing", "pottery", "Namkeen", "Clothing", "Toys"], cats);
    expect(g["womensclothing"]).toBe("c-women");
    expect(g["pottery"]).toBe("c-pot");
    expect(g["namkeen"]).toBe("c-snack");
    expect(g["clothing"]).toBeUndefined(); // two clothing categories: the seller chooses
    expect(g["toys"]).toBeUndefined();
  });
});

describe("building the sheet", () => {
  const mapping = (): Mapping => {
    const m = initialMapping(table, cats);
    m.defaults["stock_qty"] = "";
    return m;
  };

  it("cleans money as sellers type it", () => {
    expect(cleanNumber("₹ 1,200")).toBe("1200");
    expect(cleanNumber("Rs. 99")).toBe("99");
    expect(cleanNumber("10.0")).toBe("10");
  });

  it("lists what still stops the seller", () => {
    const m = initialMapping(table, cats);
    m.columns["hsn_code"] = null;
    expect(mappingProblems(table, m)).toEqual(["hsn_code"]);
    m.defaults["hsn_code"] = "6912";
    expect(mappingProblems(table, m)).toEqual([]);
    m.columns["mrp"] = null;
    expect(mappingProblems(table, m)).toEqual(["mrp"]);
    m.mrpSameAsPrice = true;
    expect(mappingProblems(table, m)).toEqual([]);
    delete m.categoryByValue["womensclothing"];
    expect(mappingProblems(table, m)).toEqual(["categoryWords"]);
  });

  it("makes a sheet the importer accepts, with the rows of the seller's own file", () => {
    const m = mapping();
    const { csv, lines } = buildMappedCsv(table, m);
    // the blank row in the middle and at the end are left out; lines are the seller's row numbers
    expect(lines).toEqual([2, 4, 5]);
    const p = parseImport(csv, asRefs, [], lines);
    expect(p.fileError).toBeNull();
    expect(p.rows).toHaveLength(3);
    expect(p.rows.map((r) => r.line)).toEqual([2, 4, 5]);
    expect(p.rows.every(isValid)).toBe(true);
    expect(p.rows.map((r) => r.categoryId)).toEqual(["c-snack", "c-women", "c-pot"]);
    expect(p.rows[0]).toMatchObject({
      sellingPaise: 9000,
      mrpPaise: 10000,
      stockQty: 25,
      stockType: "ready",
      origin: "IN",
    });
    expect(p.rows[1]!.sellingPaise).toBe(120000);
    // no product or variant code in the sheet: every row is its own product with its own code
    expect(new Set(p.rows.map((r) => r.ref)).size).toBe(3);
    expect(new Set(p.rows.map((r) => r.skuCode)).size).toBe(3);
  });

  it("uses one value for every row when the sheet has no such column", () => {
    const m = mapping();
    m.columns["hsn_code"] = null;
    m.defaults["hsn_code"] = "1905";
    m.columns["stock_qty"] = null;
    m.defaults["stock_qty"] = "7";
    m.defaults["made_by_me"] = "yes";
    const { csv, lines } = buildMappedCsv(table, m);
    const p = parseImport(csv, asRefs, [], lines);
    expect(p.rows.every((r) => r.hsn === "1905" && r.stockQty === 7 && r.maker)).toBe(true);
  });

  it("a category column with no category word matched gives the row a clear problem, not a guess", () => {
    const m = mapping();
    m.categoryByValue = {};
    const { csv, lines } = buildMappedCsv(table, m);
    const p = parseImport(csv, asRefs, [], lines);
    expect(p.rows[0]!.errors.map((e) => e.code)).toContain("categoryMissing");
  });

  it("one category for all rows when the sheet has no category column", () => {
    const m = mapping();
    m.columns["category"] = null;
    m.categoryAll = "c-pot";
    const { csv, lines } = buildMappedCsv(table, m);
    const p = parseImport(csv, asRefs, [], lines);
    expect(p.rows.every((r) => r.categoryId === "c-pot")).toBe(true);
  });

  it("carries attribute columns and defaults, checked by the usual attribute rules", () => {
    const m = mapping();
    m.columns["attribute:diet"] = 6; // the Notes column, only to prove the value is carried
    const { csv, lines } = buildMappedCsv(table, m, ["diet", "net_qty"]);
    m.defaults["attribute:net_qty"] = "200";
    const second = buildMappedCsv(table, m, ["diet", "net_qty"]);
    const p = parseImport(second.csv, asRefs, [], second.lines);
    applyAttributes(
      p.rows,
      new Map([
        [
          "c-snack",
          [
            {
              code: "diet",
              label: "Diet",
              type: "text" as const,
              enum_values: null,
              required: false,
            },
            {
              code: "net_qty",
              label: "Net",
              type: "number" as const,
              enum_values: null,
              required: true,
            },
          ],
        ],
      ]),
    );
    expect(p.rows[0]!.attributes).toEqual({ diet: "x", net_qty: 200 });
    expect(csv.split("\r\n")[0]).toMatch(/attribute:diet,attribute:net_qty$/);
    expect(lines).toEqual([2, 4, 5]);
  });

  it("lists the different words of a column once", () => {
    expect(distinctValues(table, 4)).toEqual(["Namkeen", "Women's clothing", "pottery"]);
  });
});

describe("remembering a matching", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };
  it("gives the same matching back for a sheet with the same column names, even when columns move", () => {
    const store = memory();
    const m = initialMapping(table, cats);
    m.defaults["hsn_code"] = "1111";
    saveMapping(table[0]!, m, store);
    // same names in another order: the signature differs, so nothing is applied (never a wrong match)
    expect(loadMapping(["Price", ...table[0]!.filter((h) => h !== "Price")], store)).toBeNull();
    const back = loadMapping(table[0]!, store)!;
    expect(back.columns["title"]).toBe(0);
    expect(back.defaults["hsn_code"]).toBe("1111");
    expect(back.categoryByValue).toEqual(m.categoryByValue);
  });
});

describe("details of other categories", () => {
  it("fills a category detail only for rows of a category that has it", () => {
    const m = initialMapping(table, cats);
    m.categoryByValue["namkeen"] = "c-snack";
    m.defaults["attribute:diet"] = "Veg";
    const allowed = new Map([
      ["c-snack", new Set(["diet"])],
      ["c-women", new Set<string>()],
      ["c-pot", new Set<string>()],
    ]);
    const { csv } = buildMappedCsv(table, m, ["diet"], allowed);
    const lines = csv.split("\r\n");
    expect(lines[1]!.endsWith(",Veg")).toBe(true); // the snack row
    expect(lines[2]!.endsWith(",")).toBe(true); // the clothing row gets nothing
    expect(lines[3]!.endsWith(",")).toBe(true);
  });
});

describe("dropdown value matching", () => {
  const diet = {
    values: ["Vegetarian", "Non-vegetarian", "Contains egg"],
    hi: ["शाकाहारी", "मांसाहारी", "अंडा शामिल"],
  };
  it("matches the choice, its Hindi word, or a clear start", () => {
    expect(matchChoice("vegetarian", diet)).toBe("Vegetarian");
    expect(matchChoice(" NON-VEGETARIAN ", diet)).toBe("Non-vegetarian");
    expect(matchChoice("शाकाहारी", diet)).toBe("Vegetarian");
    expect(matchChoice("मांसाहारी", diet)).toBe("Non-vegetarian");
    expect(matchChoice("veg", diet)).toBe("Vegetarian");
    expect(matchChoice("contains egg", diet)).toBe("Contains egg");
    expect(matchChoice("egg", diet)).toBeNull(); // 3 letters inside a choice is too loose a guess
  });
  it("gives no guess when nothing or several fit", () => {
    expect(matchChoice("maybe", diet)).toBeNull();
    expect(matchChoice("", diet)).toBeNull();
    expect(matchChoice("non", { values: ["Non-veg", "Non-dairy"] })).toBeNull();
  });
  it("a hand pick beats the guess, an unknown word stays as written", () => {
    expect(choiceFor("Pure veg", diet, { [norm("Pure veg")]: "Vegetarian" })).toBe("Vegetarian");
    expect(choiceFor("Pure veg", diet, undefined)).toBe("Pure veg");
    expect(choiceFor("anything", undefined, undefined)).toBe("anything");
  });
  it("buildMappedCsv writes the choice into the sheet", () => {
    const table = [
      ["Name", "Diet"],
      ["Mala", "शाकाहारी"],
      ["Cake", "Pure veg"],
    ];
    const m = {
      ...emptyMapping(),
      columns: { title: 0, "attribute:diet": 1 },
      valueByAttr: { "attribute:diet": { [norm("Pure veg")]: "Vegetarian" } },
    };
    const { csv } = buildMappedCsv(table, m, ["diet"], undefined, "", new Map([["diet", diet]]));
    const rows = parseCsv(csv);
    expect(rows[1]!.at(-1)).toBe("Vegetarian");
    expect(rows[2]!.at(-1)).toBe("Vegetarian");
  });
});
