import { describe, expect, it, vi } from "vitest";
import { csvField, parseCsv } from "./csv";
import {
  applyAttributes,
  buildCategoryTemplate,
  buildSampleSheet,
  buildTemplate,
  groupProducts,
  isValid,
  parseImport,
  type CategoryRef,
} from "./model";

const cats: CategoryRef[] = [
  { id: "c-pot", name: "Pottery" },
  { id: "c-cloth", name: "Clothing", slug: "clothing" },
  { id: "c-dup1", name: "Lamps" },
  { id: "c-dup2", name: "lamps" },
];
const HEAD =
  "product_ref,title,category,description,hsn_code,origin_country,made_by_me,sku_code,stock_type,lead_time_days,mrp,selling_price,stock_qty";

describe("csv", () => {
  it("reads quotes, commas and line breaks inside quotes, CRLF and a BOM", () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\r\n\r\nlast,');
    expect(rows).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
      ["last", ""],
    ]);
  });
  it("quotes a field only when it needs to be", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField('a,"b"')).toBe('"a,""b"""');
  });
});

describe("template", () => {
  it("is a sheet the importer accepts without a single problem", () => {
    const p = parseImport(buildTemplate(cats), cats);
    expect(p.fileError).toBeNull();
    expect(p.rows).toHaveLength(3);
    expect(p.rows.every(isValid)).toBe(true);
    expect(groupProducts(p.rows).map((g) => [g.ref, g.rows.length])).toEqual([
      ["P1", 2],
      ["P2", 1],
    ]);
  });
  it("uses the seller's first category, not a hardcoded name", () => {
    const p = parseImport(buildTemplate(cats), cats);
    expect(p.rows.every((r) => r.categoryId === cats[0]!.id)).toBe(true);
  });
  it("adds attribute columns", () => {
    expect(buildTemplate(cats, ["fabric"]).split("\r\n")[0]).toMatch(/attribute:fabric$/);
  });
});

describe("barcode column", () => {
  const withBarcode = (rows: string[]) => [`${HEAD},brand,barcode`, ...rows].join("\n");
  it("is in the sample sheet, empty", () => {
    expect(buildTemplate(cats).split("\r\n")[0]).toContain(",brand,barcode");
  });
  it("reads a good barcode and leaves an empty cell as none", () => {
    const p = parseImport(
      withBarcode([
        "P1,Name,Pottery,,6912,IN,yes,S1,ready,,10,9,1,,8901234567890",
        "P1,Name,Pottery,,6912,IN,yes,S2,ready,,10,9,1,,",
      ]),
      cats,
    );
    expect(p.rows.map((r) => r.barcode)).toEqual(["8901234567890", null]);
    expect(p.rows.every(isValid)).toBe(true);
  });
  it("refuses a barcode of the wrong length or with letters", () => {
    const p = parseImport(
      withBarcode([
        "P1,Name,Pottery,,6912,IN,yes,S1,ready,,10,9,1,,123",
        "P2,Name,Pottery,,6912,IN,yes,S2,ready,,10,9,1,,89012345678AB",
      ]),
      cats,
    );
    expect(p.rows.map((r) => r.errors.some((e) => e.code === "barcode"))).toEqual([true, true]);
  });
  it("refuses the same barcode twice in one product, but not in two products", () => {
    const p = parseImport(
      withBarcode([
        "P1,Name,Pottery,,6912,IN,yes,S1,ready,,10,9,1,,8901234567890",
        "P1,Name,Pottery,,6912,IN,yes,S2,ready,,10,9,1,,8901234567890",
        "P2,Other,Pottery,,6912,IN,yes,S3,ready,,10,9,1,,8901234567890",
      ]),
      cats,
    );
    expect(p.rows[1]!.errors).toContainEqual({ code: "barcodeDuplicate", param: "2" });
    expect(p.rows[2]!.errors).toEqual([]);
  });
  it("still reads a sheet that has no barcode column", () => {
    const p = parseImport(`${HEAD}\r\nP1,Name,Pottery,,6912,IN,yes,S1,ready,,10,9,1`, cats);
    expect(p.rows[0]!.barcode).toBeNull();
    expect(isValid(p.rows[0]!)).toBe(true);
  });
});

describe("parseImport", () => {
  it("refuses a file without the required columns", () => {
    const p = parseImport("title,category\r\nx,y", cats);
    expect(p.fileError).toEqual({
      code: "missingColumns",
      param: expect.stringContaining("sku_code"),
    });
    expect(p.rows).toHaveLength(0);
  });
  it("refuses an empty file and one with too many rows", () => {
    expect(parseImport("", cats).fileError?.code).toBe("empty");
    const many = [
      HEAD,
      ...Array.from(
        { length: 501 },
        (_, i) => `P${i},Name ${i},Pottery,,6912,IN,yes,S${i},ready,,10,9,1`,
      ),
    ].join("\n");
    expect(parseImport(many, cats).fileError?.code).toBe("tooManyRows");
  });
  it("mirrors the server stock rules: no stock for made-to-order, at most 1 for one-of-a-kind", () => {
    const sheet = [
      HEAD,
      "A,Good name,Pottery,,6912,IN,yes,S1,made_to_order,7,10,9,3",
      "B,Good name2,Pottery,,6912,IN,yes,S2,one_of_a_kind,,10,9,2",
      "C,Good name3,Pottery,,6912,IN,yes,S3,one_of_a_kind,,10,9,1",
      "D,Good name4,Pottery,,6912,IN,yes,S4,made_to_order,7,10,9,0",
    ].join("\n");
    const rows = parseImport(sheet, cats).rows;
    expect(rows.map((r) => r.errors.map((e) => e.code))).toEqual([
      ["stockMadeToOrder"],
      ["stockOneOfAKind"],
      [],
      [],
    ]);
  });
  it("reports each problem of a row in its own words", () => {
    const sheet = [HEAD, ",ab,Nowhere,,12,India,maybe,bad/code,fast,,abc,0,-1"].join("\n");
    const codes = parseImport(sheet, cats).rows[0]!.errors.map((e) => e.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "title",
        "categoryUnknown",
        "hsn",
        "origin",
        "maker",
        "ref",
        "sku",
        "stockType",
        "mrp",
        "selling",
        "stockQty",
      ]),
    );
  });
  it("matches a category by name, slug or id, case-insensitively, and refuses an ambiguous name", () => {
    const sheet = [
      HEAD,
      "A,Good name,POTTERY,,6912,IN,yes,S1,ready,,10,9,1",
      "B,Good name,clothing,,6912,IN,yes,S2,ready,,10,9,1",
      "C,Good name,Lamps,,6912,IN,yes,S3,ready,,10,9,1",
    ].join("\n");
    const rows = parseImport(sheet, cats).rows;
    expect(rows[0]!.categoryId).toBe("c-pot");
    expect(rows[1]!.categoryId).toBe("c-cloth");
    expect(rows[2]!.errors.map((e) => e.code)).toContain("categoryAmbiguous");
  });
  it("catches a duplicate variant code in the file and points at the first row", () => {
    const sheet = [
      HEAD,
      "A,Good name,Pottery,,6912,IN,yes,SKU-1,ready,,10,9,1",
      "B,Other name,Pottery,,6912,IN,yes,sku-1,ready,,10,9,1",
    ].join("\n");
    const rows = parseImport(sheet, cats).rows;
    expect(rows[0]!.errors).toEqual([]);
    expect(rows[1]!.errors).toEqual([{ code: "skuDuplicate", param: "2" }]);
  });
  it("needs a lead time of 1 to 21 days for made-to-order and a price not above the MRP", () => {
    const sheet = [
      HEAD,
      "A,Good name,Pottery,,6912,IN,yes,S1,made_to_order,22,10,9,0",
      "B,Good name2,Pottery,,6912,IN,yes,S2,ready,,10,11,1",
    ].join("\n");
    const rows = parseImport(sheet, cats).rows;
    expect(rows[0]!.errors.map((e) => e.code)).toEqual(["leadTime"]);
    expect(rows[1]!.errors.map((e) => e.code)).toEqual(["sellingAboveMrp"]);
  });
  it("reads rupees into paise and keeps product fields that disagree inside one product_ref as an error", () => {
    const sheet = [
      HEAD,
      "A,Good name,Pottery,,6912,IN,yes,S1,ready,,1000.50,799,5",
      "A,Another name,Pottery,,6912,IN,yes,S2,ready,,10,9,1",
    ].join("\n");
    const rows = parseImport(sheet, cats).rows;
    expect(rows[0]!.mrpPaise).toBe(100050);
    expect(rows[1]!.errors.map((e) => e.code)).toEqual(["productMismatch"]);
  });
});

describe("applyAttributes", () => {
  const defs = new Map([
    [
      "c-pot",
      [
        {
          code: "fabric",
          label: "Fabric",
          type: "enum" as const,
          enum_values: ["cotton", "silk"],
          required: true,
        },
        {
          code: "length_cm",
          label: "Length",
          type: "number" as const,
          enum_values: null,
          required: false,
        },
        {
          code: "handmade",
          label: "Handmade",
          type: "bool" as const,
          enum_values: null,
          required: false,
        },
      ],
    ],
  ]);
  const sheet = (cells: string) =>
    `${HEAD},attribute:fabric,attribute:length_cm,attribute:handmade,attribute:colour\nA,Good name,Pottery,,6912,IN,yes,S1,ready,,10,9,1,${cells}`;
  it("types the values the way the product form does", () => {
    const p = parseImport(sheet("Silk,12.5,yes,"), cats);
    applyAttributes(p.rows, defs);
    expect(p.rows[0]!.errors).toEqual([]);
    expect(p.rows[0]!.attributes).toEqual({ fabric: "silk", length_cm: 12.5, handmade: true });
  });
  it("reports a missing required value, a wrong type and a code the category does not have", () => {
    const p = parseImport(sheet(",abc,maybe,red"), cats);
    applyAttributes(p.rows, defs);
    expect(p.rows[0]!.errors.map((e) => `${e.code}:${e.param}`)).toEqual([
      "attributeRequired:fabric",
      "attributeInvalid:length_cm",
      "attributeInvalid:handmade",
      "attributeUnknown:colour",
    ]);
  });
});

describe("applyAttributes: the ways a seller really fills the details", () => {
  const defs = new Map([
    [
      "c-pot",
      [
        {
          code: "net_quantity",
          label: "Net quantity",
          label_hi: "शुद्ध मात्रा",
          type: "text" as const,
          enum_values: null,
          required: true,
        },
        {
          code: "diet",
          label: "Diet",
          type: "enum" as const,
          enum_values: ["Vegetarian", "Vegan"],
          enum_values_hi: ["शाकाहारी", "वीगन"],
          required: true,
        },
      ],
    ],
  ]);
  const row = (id: string, sku: string, cells: string) =>
    `${id},Good name,Pottery,,6912,IN,yes,${sku},ready,,10,9,1,${cells}`;
  const run = (header: string, ...rows: string[]) => {
    const p = parseImport([`${HEAD},${header}`, ...rows].join("\n"), cats);
    applyAttributes(p.rows, defs);
    return p.rows;
  };

  it("reads the header in any case and with spaces around the colon", () => {
    const rows = run("Attribute: Net_Quantity,ATTRIBUTE:DIET", row("A", "S1", "500 g,Vegan"));
    expect(rows[0]!.errors).toEqual([]);
    expect(rows[0]!.attributes).toEqual({ net_quantity: "500 g", diet: "Vegan" });
  });
  it("finds a detail by its label, its Hindi label, or a bare column with that name", () => {
    expect(run("attribute:Net quantity,diet", row("A", "S1", "1 kg,vegan"))[0]!.errors).toEqual([]);
    expect(run("attribute:शुद्ध मात्रा,Diet", row("A", "S1", "1 kg,Vegan"))[0]!.errors).toEqual([]);
  });
  it("ignores an unrelated bare column instead of calling it an error", () => {
    const rows = run(
      "notes,attribute:net_quantity,attribute:diet",
      row("A", "S1", "remember,1 kg,Vegan"),
    );
    expect(rows[0]!.errors).toEqual([]);
  });
  it("accepts the Hindi word of a choice and stores the English one", () => {
    const rows = run("attribute:net_quantity,attribute:diet", row("A", "S1", "1 kg,शाकाहारी"));
    expect(rows[0]!.errors).toEqual([]);
    expect(rows[0]!.attributes.diet).toBe("Vegetarian");
  });
  it("still refuses a choice that is not in the list, and a code the category lacks", () => {
    const rows = run(
      "attribute:net_quantity,attribute:diet,attribute:colour",
      row("A", "S1", "1 kg,Halal,red"),
    );
    expect(rows[0]!.errors.map((e) => `${e.code}:${e.param}`)).toEqual([
      "attributeInvalid:diet",
      "attributeUnknown:colour",
    ]);
  });
  it("lets the variant rows of one product share the details typed on the first row", () => {
    const rows = run(
      "attribute:net_quantity,attribute:diet",
      row("A", "S1", "500 g,Vegan"),
      row("A", "S2", ","),
    );
    expect(rows.every(isValid)).toBe(true);
    expect(rows[1]!.attributes).toEqual({ net_quantity: "500 g", diet: "Vegan" });
  });
  it("does not share details between two different products, and still asks for a missing one", () => {
    const rows = run(
      "attribute:net_quantity,attribute:diet",
      row("A", "S1", "500 g,Vegan"),
      row("B", "S2", ","),
    );
    expect(rows[1]!.errors.map((e) => `${e.code}:${e.param}`)).toEqual([
      "attributeRequired:net_quantity",
      "attributeRequired:diet",
    ]);
  });
  it("is a round trip: the category sheet we build reads back without a problem", () => {
    const sheet = buildCategoryTemplate({ id: "c-pot", name: "Pottery" }, defs.get("c-pot")!);
    const p = parseImport(sheet, cats);
    applyAttributes(p.rows, defs);
    expect(p.rows.every(isValid)).toBe(true);
  });
});

describe("runImport", () => {
  it("creates one product per ref, one variant per row, sets price and stock, and carries on after a failing row", async () => {
    const calls: string[] = [];
    vi.resetModules();
    vi.doMock("../api", () => {
      let n = 0;
      const prod = (skus: { sku_id: string; seller_sku: string }[]) => ({
        product_id: "prod-1",
        skus,
      });
      const skus: { sku_id: string; seller_sku: string }[] = [];
      return {
        createProduct: vi.fn(
          async (a: { fields: { title: string } }) => (
            calls.push("create:" + a.fields.title),
            prod(skus)
          ),
        ),
        saveSku: vi.fn(async (a: { sku: { seller_sku: string } }) => {
          calls.push("sku:" + a.sku.seller_sku);
          if (a.sku.seller_sku === "BAD") throw new Error("duplicate_sku");
          skus.push({ sku_id: "k" + ++n, seller_sku: a.sku.seller_sku });
          return prod(skus);
        }),
        setPrice: vi.fn(
          async (a: { skuId: string; sellingPaise: number }) => (
            calls.push(`price:${a.skuId}:${a.sellingPaise}`),
            prod(skus)
          ),
        ),
        setStock: vi.fn(
          async (a: { skuId: string; onHand: number }) => (
            calls.push(`stock:${a.skuId}:${a.onHand}`),
            prod(skus)
          ),
        ),
      };
    });
    const { runImport } = await import("./run");
    const sheet = [
      HEAD,
      "P1,Blue pot,Pottery,,6912,IN,yes,OK-1,ready,,10,9,3",
      "P1,Blue pot,Pottery,,6912,IN,yes,BAD,ready,,10,9,3",
      "P1,Blue pot,Pottery,,6912,IN,yes,OK-2,ready,,20,18,4",
      "P2,Bad,Nowhere,,6912,IN,yes,X-1,ready,,10,9,1",
    ].join("\n");
    const rows = parseImport(sheet, cats).rows;
    const progress: number[] = [];
    const out = await runImport({
      rows,
      sellerId: "s1",
      importId: "imp",
      onProgress: (d) => progress.push(d),
    });
    expect(calls.filter((c) => c.startsWith("create:"))).toEqual(["create:Blue pot"]);
    expect(out).toMatchObject({
      products: 1,
      imported: 2,
      failed: 1,
      skipped: 1,
      cancelled: false,
    });
    expect(out.outcomes.find((o) => o.line === 3)).toMatchObject({
      status: "failed",
      error: "duplicateSku",
    });
    expect(out.outcomes.find((o) => o.line === 5)).toMatchObject({
      status: "skipped",
      reason: "invalid",
    });
    expect(calls).toContain("price:k1:900");
    expect(calls).toContain("stock:k2:4");
    expect(progress).toEqual([1, 2, 3, 4]);
  });
  it("does not call setStock for a made-to-order row (the server refuses it)", async () => {
    const calls: string[] = [];
    vi.resetModules();
    vi.doMock("../api", () => {
      const skus: { sku_id: string; seller_sku: string }[] = [];
      const prod = () => ({ product_id: "prod-1", skus });
      return {
        createProduct: vi.fn(async () => prod()),
        saveSku: vi.fn(async (a: { sku: { seller_sku: string } }) => {
          skus.push({ sku_id: "k" + (skus.length + 1), seller_sku: a.sku.seller_sku });
          return prod();
        }),
        setPrice: vi.fn(async () => prod()),
        setStock: vi.fn(async (a: { skuId: string }) => (calls.push("stock:" + a.skuId), prod())),
      };
    });
    const { runImport } = await import("./run");
    const sheet = [
      HEAD,
      "P2,Painted lamp,Pottery,,6913,IN,yes,LAMP-1,made_to_order,7,2500,2200,0",
      "P3,Plain pot,Pottery,,6913,IN,yes,POT-1,ready,,2500,2200,2",
    ].join("\n");
    const out = await runImport({
      rows: parseImport(sheet, cats).rows,
      sellerId: "s1",
      importId: "imp",
    });
    expect(out).toMatchObject({ imported: 2, failed: 0 });
    expect(calls).toEqual(["stock:k2"]);
  });
  it("stops between rows when cancelled", async () => {
    vi.resetModules();
    vi.doMock("../api", () => ({
      createProduct: vi.fn(async () => ({ product_id: "p", skus: [] })),
      saveSku: vi.fn(async (a: { sku: { seller_sku: string } }) => ({
        product_id: "p",
        skus: [{ sku_id: "k", seller_sku: a.sku.seller_sku }],
      })),
      setPrice: vi.fn(async () => ({ product_id: "p", skus: [] })),
      setStock: vi.fn(async () => ({ product_id: "p", skus: [] })),
    }));
    const { runImport } = await import("./run");
    const ctl = new AbortController();
    const rows = parseImport(
      [
        HEAD,
        "P1,Blue pot,Pottery,,6912,IN,yes,A1,ready,,10,9,3",
        "P1,Blue pot,Pottery,,6912,IN,yes,A2,ready,,10,9,3",
      ].join("\n"),
      cats,
    ).rows;
    const out = await runImport({
      rows,
      sellerId: "s1",
      importId: "imp",
      signal: ctl.signal,
      onProgress: (d) => {
        if (d === 1) ctl.abort();
      },
    });
    expect(out.cancelled).toBe(true);
    expect(out.imported).toBe(1);
  });
});

describe("brand column", () => {
  const brands = [
    { id: "b-clay", name: "Clay House" },
    { id: "b-wood", name: "Wood Works" },
  ];
  const sheet = (...rows: string[]) => [`${HEAD},brand`, ...rows].join("\r\n");
  const row = (ref: string, sku: string, brand: string) =>
    `${ref},Blue pot,Pottery,,6912,IN,yes,${sku},ready,,1000,799,5,${brand}`;

  it("is optional: an old sheet without it still imports", () => {
    const p = parseImport(buildTemplate(cats), cats, brands);
    expect(p.fileError).toBeNull();
    expect(p.rows.every((r) => r.brandId === null)).toBe(true);
    expect(buildTemplate(cats).split("\r\n")[0]).toContain(",stock_qty,brand");
  });
  it("matches a brand by name, ignoring case and spacing", () => {
    const p = parseImport(sheet(row("P1", "A", "  clay   house ")), cats, brands);
    expect(p.rows[0]!.brandId).toBe("b-clay");
    expect(p.rows[0]!.errors).toEqual([]);
  });
  it("treats an empty cell as no brand", () => {
    expect(parseImport(sheet(row("P1", "A", "")), cats, brands).rows[0]!.brandId).toBeNull();
  });
  it("names an unknown brand instead of creating it", () => {
    const p = parseImport(sheet(row("P1", "A", "Nike")), cats, brands);
    expect(p.rows[0]!.errors).toEqual([{ code: "brandUnknown", param: "Nike" }]);
  });
  it("cannot check a brand before the list has loaded", () => {
    const p = parseImport(sheet(row("P1", "A", "Clay House"), row("P2", "B", "")), cats, null);
    expect(p.rows[0]!.errors).toEqual([{ code: "brandsNotLoaded" }]);
    expect(p.rows[1]!.errors).toEqual([]);
  });
  it("rows of one product must agree on the brand", () => {
    const p = parseImport(
      sheet(row("P1", "A", "Clay House"), row("P1", "B", "Wood Works")),
      cats,
      brands,
    );
    expect(p.rows[1]!.errors.map((e) => e.code)).toContain("productMismatch");
  });
});

describe("category sheet", () => {
  const attrs = [
    {
      code: "diet",
      label: "Diet",
      type: "enum" as const,
      enum_values: ["Veg", "Non-veg"],
      required: true,
    },
    {
      code: "net_qty",
      label: "Net quantity",
      type: "number" as const,
      enum_values: null,
      required: true,
    },
    {
      code: "organic",
      label: "Organic",
      type: "bool" as const,
      enum_values: null,
      required: false,
    },
    {
      code: "flavour",
      label: "Flavour",
      type: "text" as const,
      enum_values: null,
      required: false,
    },
  ];
  const grocery: CategoryRef = { id: "c-g", name: "Packaged snacks", slug: "snacks" };

  it("has only that category's attribute columns, in the server's order", () => {
    const head = buildCategoryTemplate(grocery, attrs).split("\r\n")[0]!;
    expect(
      head.endsWith("attribute:diet,attribute:net_qty,attribute:organic,attribute:flavour"),
    ).toBe(true);
  });
  it("is a sheet the importer accepts: examples fit the type of each column", () => {
    const sheet = buildCategoryTemplate(grocery, attrs);
    const p = parseImport(sheet, [grocery]);
    expect(p.fileError).toBeNull();
    applyAttributes(p.rows, new Map([[grocery.id, attrs]]));
    expect(p.rows).toHaveLength(3);
    expect(p.rows.every((r) => r.categoryId === grocery.id)).toBe(true);
    expect(p.rows.every(isValid)).toBe(true);
    expect(p.rows[0]!.attributes).toEqual({
      diet: "Veg",
      net_qty: 1,
      organic: true,
      flavour: "Example",
    });
  });
  it("works for a category with no attributes", () => {
    const p = parseImport(buildCategoryTemplate(grocery, []), [grocery]);
    expect(p.rows.every(isValid)).toBe(true);
  });
});

describe("generic sample sheet", () => {
  const first: CategoryRef = { id: "c-food", name: "Food and snacks" };
  const second: CategoryRef = { id: "c-home", name: "Home decor" };
  const needed = [
    { code: "diet", label: "Diet", type: "enum" as const, enum_values: ["Veg"], required: true },
  ];
  const optional = [
    { code: "care", label: "Care", type: "text" as const, enum_values: null, required: false },
  ];

  it("uses the first category a bare row is valid in, with the base columns only", () => {
    const sheet = buildSampleSheet([first, second], [needed, optional]);
    const p = parseImport(sheet, [first, second]);
    expect(p.rows.every((r) => r.categoryId === "c-home")).toBe(true);
    expect(sheet.split("\r\n")[0]).not.toContain("attribute:");
    applyAttributes(p.rows, new Map([["c-home", optional]]));
    expect(p.rows.every(isValid)).toBe(true);
  });
  it("falls back to the first category with its details filled, still a sheet that imports", () => {
    const sheet = buildSampleSheet([first, second], [needed, needed]);
    const p = parseImport(sheet, [first, second]);
    applyAttributes(p.rows, new Map([["c-food", needed]]));
    expect(p.rows.every(isValid)).toBe(true);
    expect(sheet.split("\r\n")[0]).toContain("attribute:diet");
  });
  it("skips a category whose details could not be read", () => {
    const sheet = buildSampleSheet([first, second], [null, []]);
    expect(parseImport(sheet, [first, second]).rows[0]!.categoryId).toBe("c-home");
  });
});
