import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../../auth/access";
import { renderApp } from "../../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setSession,
  supabaseMock,
} from "../../../test/supabase-mock";
import { alreadyInShop, titleKey } from "./existing";
import { DESCRIPTION_MAX, parseImport } from "./model";
import { csvToXlsx } from "./xlsx";

vi.mock("../../../lib/supabase", async () => ({
  supabase: (await import("../../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56710000-0000-7000-8000-0000000000b1";
const HEAD =
  "product_ref,title,category,description,hsn_code,origin_country,made_by_me,sku_code,stock_type,lead_time_days,mrp,selling_price,stock_qty";
const SHEET = [
  HEAD,
  "P1,Blue clay pot,Pottery,,6912,IN,yes,POT-S,ready,,1000,799,0",
  "P2,Painted lamp,Pottery,,6913,IN,yes,LAMP-1,ready,,2500,2200,0",
].join("\n");

let hasAddress = true;
let existing: string[] = ["Blue Clay  Pot"];
let productsFail = false;
let categoryAttrs: unknown[] = [];
function serve() {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "list_categories")
      return {
        data: { categories: [{ id: "cat-1", parent_id: null, name: "Pottery", depth: 0 }] },
        error: null,
      };
    if (name === "list_category_attributes")
      return { data: { attributes: categoryAttrs }, error: null };
    if (name === "seller_brands") return { data: [], error: null };
    if (name === "get_pickup_address")
      return {
        data: {
          seller_id: SELLER,
          label: null,
          address: null,
          pincode: null,
          version: 0,
          has_address: hasAddress,
          can_edit: true,
          updated_at: null,
        },
        error: null,
      };
    if (name === "seller_products")
      return productsFail
        ? { data: null, error: { message: "boom" } }
        : {
            data: {
              items: existing.map((title, i) => ({
                product_id: `p${i}`,
                title,
                status: "draft",
                listing_status: null,
                category: { id: "cat-1", name: "Pottery" },
                image: null,
                sku_count: 1,
                price_min_paise: null,
                price_max_paise: null,
                stock_available: 0,
                has_made_to_order: false,
                low_stock: false,
                updated_at: "2026-12-01T00:00:00Z",
              })),
              next: null,
              counts: {},
            },
            error: null,
          };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  hasAddress = true;
  existing = ["Blue Clay  Pot"];
  productsFail = false;
  categoryAttrs = [];
  serve();
});

async function upload(text: string) {
  const user = userEvent.setup();
  renderApp("/products/import");
  const button = await screen.findByLabelText(/Your sheet/);
  const input = button.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  await user.upload(input, new File([text], "sheet.csv", { type: "text/csv" }));
  return user;
}

describe("sheet checks", () => {
  it("refuses a description longer than the server keeps", () => {
    const long = "x".repeat(DESCRIPTION_MAX + 1);
    const p = parseImport(
      [HEAD, `P1,Pot,Pottery,${long},6912,IN,yes,S1,ready,,10,9,0`].join("\n"),
      [{ id: "cat-1", name: "Pottery" }],
    );
    expect(p.rows[0]!.errors).toContainEqual({ code: "description", param: "5000" });
  });

  it("finds sheet products whose name is already a product of the shop", () => {
    const refs = alreadyInShop(
      [
        { ref: "P1", title: "Blue clay pot" },
        { ref: "P2", title: "Lamp" },
      ],
      new Set([titleKey("  BLUE  clay pot ")]),
    );
    expect([...refs]).toEqual(["P1"]);
  });
});

describe("bulk upload screen", () => {
  it("leaves out a product already in the shop unless the seller asks for it", async () => {
    const user = await upload(SHEET);
    expect(
      await screen.findByText(/already have a product with the same name|already has a product/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import 1 row" })).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Import them anyway as new products" }));
    expect(screen.getByRole("button", { name: "Import 2 rows" })).toBeTruthy();
  });

  it("says when the check for names already in the shop could not run, and still imports", async () => {
    productsFail = true;
    await upload(SHEET);
    expect(await screen.findByText(/Could not check which products are already/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import 2 rows" })).toBeTruthy();
  });

  it("points at the pickup address when the shop has none", async () => {
    hasAddress = false;
    existing = [];
    renderApp("/products/import");
    expect(await screen.findByText(/no pickup address yet/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Add the pickup address in Delivery settings" }),
    ).toBeTruthy();
  });

  it("puts rows with problems first and folds the ready ones away", async () => {
    existing = [];
    await upload([SHEET, "P3,X,Pottery,,6912,IN,yes,BAD-1,ready,,10,9,0"].join("\n"));
    const problems = await screen.findByRole("list", { name: "1 row with problems" });
    expect(problems.textContent).toContain("Row 4");
    expect(screen.getByText("Show the 2 ready rows").closest("details")?.open).toBe(false);
  });
});

describe("sheet for one category", () => {
  it("lists the columns of the chosen category, required first, and offers its sheet", async () => {
    categoryAttrs = [
      {
        code: "diet",
        label: "Diet",
        type: "enum",
        enum_values: ["Veg", "Non-veg"],
        required: true,
      },
      {
        code: "net_qty",
        label: "Net quantity",
        type: "number",
        enum_values: null,
        required: false,
      },
    ];
    const user = userEvent.setup();
    renderApp("/products/import");
    const select = await screen.findByLabelText("Category of the sheet");
    await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "Download sheet for this category" })).toBeNull();
    await user.selectOptions(select, "cat-1");
    expect(await screen.findByText("attribute:diet")).toBeTruthy();
    expect(screen.getByText(/Choices \(type one exactly\): Veg, Non-veg/)).toBeTruthy();
    expect(screen.getByText("attribute:net_qty")).toBeTruthy();
    const button = await screen.findByRole("button", { name: "Download sheet for this category" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Excel upload", () => {
  it("reads an .xlsx sheet like a CSV one", async () => {
    const blob = await csvToXlsx(SHEET);
    const bytes = await blob.arrayBuffer();
    const user = userEvent.setup();
    renderApp("/products/import");
    const button = await screen.findByLabelText(/Your sheet/);
    const input = button.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.accept).toContain(".xlsx");
    await user.upload(input, new File([bytes], "sheet.xlsx", { type: "" }));
    expect(await screen.findByText(/Row 2/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import 1 row" })).toBeTruthy();
  });

  it("says so when a file named .xlsx is not an Excel file", async () => {
    const user = userEvent.setup();
    renderApp("/products/import");
    const button = await screen.findByLabelText(/Your sheet/);
    const input = button.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    await user.upload(input, new File(["not a zip"], "fake.xlsx"));
    expect(await screen.findByText(/could not be read as an Excel/)).toBeTruthy();
  });

  it("offers the Excel sample sheet", async () => {
    renderApp("/products/import");
    const b = await screen.findByRole("button", { name: "Download Excel sample (.xlsx)" });
    await waitFor(() => expect((b as HTMLButtonElement).disabled).toBe(false));
  });
});

describe("a sheet the seller made on their own", () => {
  const OWN = [
    "Name,Price,Qty,Type",
    "Blue pot,₹ 799,10,Pottery",
    "Painted lamp,2200,3,Pottery",
  ].join("\n");

  it("is matched column by column, then checked like any other sheet", async () => {
    const user = await upload(OWN);
    expect(await screen.findByText("Match your columns")).toBeTruthy();
    // what is still missing is said in words, and the check button waits
    expect(screen.getByText(/Match the MRP column, or tick/)).toBeTruthy();
    expect(screen.getByText(/Match the HSN code column, or type/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Check my sheet" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(
      screen.getByRole("checkbox", {
        name: "My sheet has no MRP: use the selling price as the MRP",
      }),
    );
    await user.type(screen.getByLabelText("HSN code for every product"), "6912");
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Check my sheet" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "Check my sheet" }));
    expect(await screen.findByText("2 rows are ready, 0 rows have problems.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import 2 rows" })).toBeTruthy();
    // the seller can go back and change the matching without choosing the file again
    await user.click(screen.getByRole("button", { name: "Change column matching" }));
    expect(await screen.findByText("Match your columns")).toBeTruthy();
    expect(
      (
        screen.getByRole("checkbox", {
          name: "My sheet has no MRP: use the selling price as the MRP",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
  });

  it("goes back to choosing a file", async () => {
    const user = await upload(OWN);
    await screen.findByText("Match your columns");
    await user.click(screen.getByRole("button", { name: "Upload a different file" }));
    expect(await screen.findByLabelText(/Your sheet/)).toBeTruthy();
    expect(screen.queryByText("Match your columns")).toBeNull();
  });
});

describe("photos chosen with the sheet", () => {
  it("are matched to the products by file name before anything is imported", async () => {
    existing = [];
    const user = await upload(SHEET);
    await screen.findByText("2 rows are ready, 0 rows have problems.");
    const input = document.querySelector("input[type=file][multiple]") as HTMLInputElement;
    const jpg = (n: string) => new File(["x"], n, { type: "image/jpeg" });
    await user.upload(input, [jpg("P1.jpg"), jpg("P1-2.jpg"), jpg("nothing.jpg")]);
    expect(await screen.findByText("2 photos match 1 product in your sheet.")).toBeTruthy();
    expect(screen.getByText(/1 product has no photo yet/)).toBeTruthy();
    expect(screen.getByText(/1 photo matches no product/)).toBeTruthy();
  });
});

describe("several files at once", () => {
  const own = (name: string) =>
    new File(["Name,Price,Qty,Type\nClay diya,50,10,Pottery"], name, { type: "text/csv" });

  it("puts a sheet in our format and a sheet of the seller's own together, then checks them as one", async () => {
    existing = [];
    const user = userEvent.setup();
    renderApp("/products/import");
    const label = await screen.findByLabelText(/Your sheets/);
    const input = label.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.multiple).toBe(true);
    await user.upload(input, [
      new File([SHEET], "ours.csv", { type: "text/csv" }),
      own("shop.csv"),
    ]);
    // the file in our format needs nothing; the other one is matched, and the screen says which file it is
    expect(await screen.findByText("File 2 of 2: shop.csv")).toBeTruthy();
    await user.click(
      screen.getByRole("checkbox", {
        name: "My sheet has no MRP: use the selling price as the MRP",
      }),
    );
    await user.type(screen.getByLabelText("HSN code for every product"), "6912");
    await user.click(screen.getByRole("button", { name: "Check my sheet" }));
    expect(await screen.findByText("3 rows are ready, 0 rows have problems.")).toBeTruthy();
    // every row says which file it came from, with the row number of that file
    expect(screen.getByText(/ours\.csv · Row 2/)).toBeTruthy();
    expect(screen.getByText(/shop\.csv · Row 2/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import 3 rows" })).toBeTruthy();
  });

  it("names the file that cannot be read", async () => {
    const user = userEvent.setup();
    renderApp("/products/import");
    const label = await screen.findByLabelText(/Your sheets/);
    const input = label.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    await user.upload(input, [new File([SHEET], "ours.csv"), new File(["not a zip"], "fake.xlsx")]);
    expect(await screen.findByText(/fake\.xlsx: .*could not be read as an Excel/)).toBeTruthy();
  });

  it("refuses more than 500 rows in all", async () => {
    const user = userEvent.setup();
    renderApp("/products/import");
    const label = await screen.findByLabelText(/Your sheets/);
    const input = label.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    const big = (name: string) =>
      new File(
        [
          [
            HEAD,
            ...Array.from(
              { length: 300 },
              (_, i) => `R${i},Pot ${i},Pottery,,6912,IN,yes,S${i},ready,,1000,799,0`,
            ),
          ].join("\n"),
        ],
        name,
      );
    await user.upload(input, [big("a.csv"), big("b.csv")]);
    expect(await screen.findByText(/more than 500 rows/)).toBeTruthy();
  });
});
