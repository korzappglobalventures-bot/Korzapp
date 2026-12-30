import { describe, expect, it } from "vitest";
import {
  applyAttributes,
  buildCategoryTemplate,
  isValid,
  parseImport,
  type CategoryRef,
} from "./model";
import { csvToXlsx, isXlsxFile, xlsxToCsv } from "./xlsx";

const grocery: CategoryRef = { id: "c-g", name: "Packaged snacks" };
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
  { code: "organic", label: "Organic", type: "bool" as const, enum_values: null, required: false },
];

describe("excel sheets", () => {
  it("recognises an .xlsx file by its name or type", () => {
    expect(isXlsxFile({ name: "Products.XLSX", type: "" })).toBe(true);
    expect(
      isXlsxFile({
        name: "x",
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ).toBe(true);
    expect(isXlsxFile({ name: "sheet.csv", type: "text/csv" })).toBe(false);
  });

  it("a downloaded Excel template reads back as the same sheet and imports without a problem", async () => {
    const csv = buildCategoryTemplate(grocery, attrs);
    const blob = await csvToXlsx(csv, {
      name: "How to fill",
      rows: [
        ["Column", "Needed", "What to write"],
        ["attribute:diet", "required", "Veg, Non-veg"],
      ],
    });
    const back = await xlsxToCsv(await blob.arrayBuffer());
    const p = parseImport(back, [grocery]);
    expect(p.fileError).toBeNull();
    applyAttributes(p.rows, new Map([[grocery.id, attrs]]));
    expect(p.rows).toHaveLength(3);
    expect(p.rows.every(isValid)).toBe(true);
    expect(p.rows[0]!.attributes).toEqual({ diet: "Veg", net_qty: 1, organic: true });
  });

  it("keeps a code with a leading zero as text", async () => {
    const csv = "product_ref,hsn_code\r\nP1,0910\r\n";
    const back = await xlsxToCsv(await (await csvToXlsx(csv)).arrayBuffer());
    expect(back.split("\r\n")[1]).toBe("P1,0910");
  });

  it("refuses a file that is not an Excel file", async () => {
    await expect(
      xlsxToCsv(new TextEncoder().encode("a,b\n1,2").buffer as ArrayBuffer),
    ).rejects.toThrow();
  });
});
