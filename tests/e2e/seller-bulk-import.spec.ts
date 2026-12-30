import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  SELLER_A_PHONE,
  SELLER_B_PHONE,
  SELLER_URL,
  SellerApi,
  countRpcCalls,
  newPrefix,
  sheet,
  signInSeller,
  tinyPng,
  type SheetRow,
} from "./helpers/seller-bulk";

// Seller bulk upload, in a real browser against hosted DEV (seller app 5174, migrations 0057, 0060, 0075, 0081; DBSCHEMA C-77).
// Signs in with the sandbox seller numbers: 9999900001 and 9999900002 (Annapurna Pantry, only for the isolation test, which writes nothing).
// The seller app works as the FIRST seller of the login (current_seller_ids()[0]). On hosted dev 9999900001 owns two sellers (Rangoli Home Studio
// and a second one); the app picks the second, da309289, which therefore needs an active pickup address, or every stock step fails with no_warehouse
// (beforeAll checks it). Annapurna's demo owner is not the login, so seller_delete_product answers forbidden there: never import as 9999900002.
// Run with: pnpm run test:e2e:cod -- seller-bulk-import. It is a dev-project spec: it is NOT part of CI, which must not depend on hosted dev.
//
// Everything this run creates has a title starting "E2E-BULK-<8 hex>". afterAll deletes it with the seller's own RPC (seller_delete_product, then the
// photo files). Rows that never had stock are deleted. The three products of flow (a) carry stock, and a variant whose stock was ever set cannot
// be deleted (0081 has_stock_history), so those drafts are ARCHIVED instead; the afterAll prints them. No SQL, no admin, no schema_migrations.
//
// Behaviours pinned here on purpose (see docs/STOREFRONT-BACKLOG.md, seller bulk upload):
//   * a sheet imported twice always creates its products twice (importId is new on every file pick);
//   * a row can pass the sheet check and still be refused by the server (a description over 5000 characters), and the next rows still run.

const PREFIX = newPrefix();
const title = (s: string) => `${PREFIX} ${s}`;

test.describe.serial("seller bulk upload", () => {
  test.slow();
  test.setTimeout(240_000);

  let ctxA: BrowserContext;
  let a: Page;
  let api: SellerApi;
  let calls: ReturnType<typeof countRpcCalls>;
  let category = "";
  let templateText = "";
  let zeroStockProductId = "";

  test.beforeAll(async ({ browser }) => {
    ctxA = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    a = await ctxA.newPage();
    api = new SellerApi(a);
    calls = countRpcCalls(a);
    await signInSeller(a, SELLER_A_PHONE);
    await api.ready();
    category = await api.plainCategoryName();
    const ids = (await api.rpc<string[]>("current_seller_ids")).data;
    // a cold hosted database can answer the first call with a statement timeout: ask up to three times
    let pickup = await api.rpc<{ has_address: boolean }>("get_pickup_address", {
      p_seller_id: ids[0],
    });
    for (let n = 0; n < 2 && pickup.error; n++) {
      pickup = await api.rpc<{ has_address: boolean }>("get_pickup_address", {
        p_seller_id: ids[0],
      });
    }
    // fail only on a definite "no": a database that cannot answer is not a missing address
    if (!pickup.error) {
      expect(
        pickup.data.has_address,
        "the seller this login works as has no pickup address: every import row would fail at the stock step",
      ).toBe(true);
    }
  });

  test.afterAll(async () => {
    try {
      const r = await api.cleanup(PREFIX);
      console.log(`[bulk-e2e cleanup ${PREFIX}] ${JSON.stringify(r)}`);
      expect(r.stuck, "products that could not be removed").toEqual([]);
      // archived products are hidden from the list: nothing of this run may be left as a draft
      expect((await api.listByPrefix(PREFIX)).filter((p) => p.status !== "archived")).toEqual([]);
    } finally {
      await ctxA.close();
    }
  });

  const open = async (page: Page = a) => {
    await page.goto(`${SELLER_URL}/products/import`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  };
  const pick = (text: string, name = "sheet.csv", page: Page = a) =>
    page
      .locator("input[type=file]")
      .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf-8") });
  const summaryOf = async (page: Page = a) => {
    await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible({
      timeout: 180_000,
    });
    return page.getByText(/imported into/).innerText();
  };

  const row = (ref: string, name: string, over: Partial<SheetRow> = {}): SheetRow => ({
    ref,
    title: title(name),
    category,
    sku: `${ref}-1`,
    ...over,
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(a) a clean sheet imports its rows as drafts with the right price and stock", async () => {
    await open();
    await pick(
      sheet([
        row("A1", "Pot", { sku: "POT-S", mrp: "1000", selling: "799", qty: "5" }),
        row("A1", "Pot", { sku: "POT-L", mrp: "1500", selling: "1199", qty: "3" }),
        row("A2", "Plate", { mrp: "400", selling: "350", qty: "2" }),
        row("A3", "Statue", { stockType: "one_of_a_kind", mrp: "9000", selling: "8000", qty: "1" }),
      ]),
    );
    await expect(a.getByText("4 rows are ready, 0 rows have problems.")).toBeVisible();
    await expect(a.getByText("Ready to import.")).toHaveCount(4);
    // nothing has been sent before the seller presses Import
    expect(calls.byName.get("seller_create_product") ?? 0).toBe(0);

    await a.getByRole("button", { name: "Import 4 rows" }).click();
    expect(await summaryOf()).toBe(
      "4 variants imported into 3 new draft products. 0 skipped, 0 failed.",
    );

    const listed = await api.listByPrefix(PREFIX);
    expect(listed).toHaveLength(3);
    const by = (n: string) => listed.find((p) => p.title === title(n))!;
    expect(listed.every((p) => p.status === "draft")).toBe(true);
    expect(by("Pot")).toMatchObject({
      sku_count: 2,
      price_min_paise: 79900,
      price_max_paise: 119900,
      stock_available: 8,
    });
    expect(by("Plate")).toMatchObject({
      sku_count: 1,
      price_min_paise: 35000,
      price_max_paise: 35000,
      stock_available: 2,
    });
    // the list counts only "ready" stock, so a one-of-a-kind variant shows no stock here: price and variant only
    expect(by("Statue")).toMatchObject({ price_min_paise: 800000, sku_count: 1 });

    // and the seller's own list shows the same thing
    await a.goto(`${SELLER_URL}/products?q=${encodeURIComponent(PREFIX)}`, {
      waitUntil: "networkidle",
    });
    const card = a.getByRole("row").filter({ hasText: title("Pot") });
    await expect(card).toContainText("Draft");
    await expect(card).toContainText("799");
    await expect(card).toContainText("1,199");
    await expect(card).toContainText("8 in stock");
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(b) bad rows show per-row errors and only the valid row is imported", async () => {
    await open();
    const before = (await api.listByPrefix(PREFIX)).length;
    const text = sheet([
      row("B1", "Good", { sku: "GOOD-1" }),
      row("B2", "WrongCat", { category: "Nowhere-xyz" }),
      row("B3", "NoPrice", { selling: "" }),
      row("B4", "DupCode", { sku: "GOOD-1" }),
      row("B5", "Pricey", { mrp: "100", selling: "150" }),
    ]);
    await pick(text);
    await expect(a.getByText("1 row is ready, 4 rows have problems.")).toBeVisible();
    await expect(a.getByText("Category not found: Nowhere-xyz.")).toBeVisible();
    await expect(a.getByText("Selling price must be an amount in rupees.")).toBeVisible();
    await expect(a.getByText("The same variant code is already used in row 2.")).toBeVisible();
    await expect(a.getByText("Selling price cannot be more than the MRP.")).toBeVisible();
    await a.getByRole("button", { name: "Import 1 row" }).click();
    expect(await summaryOf()).toBe(
      "1 variant imported into 1 new draft product. 4 skipped, 0 failed.",
    );
    const after = await api.listByPrefix(PREFIX);
    expect(after).toHaveLength(before + 1);
    expect(after.filter((p) => /WrongCat|NoPrice|DupCode|Pricey/.test(p.title))).toEqual([]);
    expect(after.some((p) => p.title === title("Good"))).toBe(true);
    zeroStockProductId = after.find((p) => p.title === title("Good"))!.product_id;
    // zero stock: no stock row, so this one can really be deleted
    expect(after.find((p) => p.title === title("Good"))).toMatchObject({ stock_available: 0 });
  });

  test("(b) a sheet that is refused whole: too many rows, too big, wrong columns, empty", async () => {
    // 501 rows: refused before any row is read
    await open();
    const many = sheet(Array.from({ length: 501 }, (_, i) => row(`M${i}`, `Many ${i}`)));
    await pick(many);
    await expect(a.getByText("The sheet has more than 500 rows.")).toBeVisible();
    // over 512 KB
    await pick(sheet([row("BIG", "Big", { description: "x".repeat(520 * 1024) })]));
    await expect(a.getByText("The file is too large.")).toBeVisible();
    // not our format: nothing is refused, the seller is asked to match the columns (and nothing is sent)
    await pick("product_ref,title\r\nX,Some name");
    await expect(a.getByRole("heading", { name: "Match your columns" })).toBeVisible();
    await a.getByRole("button", { name: "Upload a different file" }).click();
    // empty
    await pick("");
    await expect(a.getByText("The file is empty.")).toBeVisible();
    expect(calls.byName.get("seller_create_product")).toBe(4); // (a) 3 and (b) 1: the refused sheets sent nothing
    expect(await api.listByPrefix(PREFIX)).toHaveLength(4);
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(c) a row the server refuses does not stop the next rows", async () => {
    await open();
    // The sheet check now stops a too long description itself, so the server's refusal of one row is made here: the create call of the row
    // titled "TooLong" is answered with invalid_input (what the server says to a value it will not keep), every other call goes through.
    await a.route("**/rest/v1/rpc/seller_create_product", async (route) => {
      const body = route.request().postDataJSON() as { p_title?: string };
      if (body.p_title?.includes("TooLong")) {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({
            code: "P0001",
            message: "invalid_input",
            details: null,
            hint: null,
          }),
        });
      } else await route.continue();
    });
    try {
      await pick(sheet([row("C1", "First"), row("C2", "TooLong"), row("C3", "Third")]));
      await expect(a.getByText("3 rows are ready, 0 rows have problems.")).toBeVisible();
      await a.getByRole("button", { name: "Import 3 rows" }).click();
      expect(await summaryOf()).toBe(
        "2 variants imported into 2 new draft products. 0 skipped, 1 failed.",
      );
    } finally {
      await a.unroute("**/rest/v1/rpc/seller_create_product");
    }
    await expect(a.getByText(/Row 3 ·/)).toBeVisible();
    const titles = (await api.listByPrefix(PREFIX)).map((p) => p.title);
    expect(titles).toContain(title("First"));
    expect(titles).toContain(title("Third"));
    expect(titles).not.toContain(title("TooLong"));
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(d) stopping in the middle leaves whole products and a clear message", async () => {
    await open();
    const before = (await api.listByPrefix(PREFIX)).length;
    const rows = Array.from({ length: 8 }, (_, i) => row(`D${i}`, `Stop ${i}`));
    await pick(sheet(rows));
    await expect(a.getByText("8 rows are ready, 0 rows have problems.")).toBeVisible();
    // slow each variant save so the Stop button is reachable
    await a.route("**/rpc/seller_save_sku", async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.continue();
    });
    await a.getByRole("button", { name: "Import 8 rows" }).click();
    await expect(a.getByText(/Importing [1-9] of 8 rows/)).toBeVisible({ timeout: 60_000 });
    await a.getByRole("button", { name: "Stop" }).click();
    await expect(a.getByRole("heading", { name: "Import finished" })).toBeVisible({
      timeout: 60_000,
    });
    await a.unroute("**/rpc/seller_save_sku");
    await expect(a.getByText("You stopped the import.")).toBeVisible();
    const made = (await api.listByPrefix(PREFIX)).filter((p) => p.title.includes("Stop "));
    expect(made.length).toBeGreaterThanOrEqual(1);
    expect(made.length).toBeLessThan(8);
    expect(made.length).toBe((await api.listByPrefix(PREFIX)).length - before);
    // the row in flight when Stop was pressed was finished: every product has its variant and its price
    for (const p of made) {
      expect(p).toMatchObject({ status: "draft", sku_count: 1, price_min_paise: 79900 });
    }
    const text = await a.getByText(/imported into/).innerText();
    expect(text).toContain(
      `${made.length} variants imported into ${made.length} new draft products`,
    );
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(e) an imported draft needs a photo before it can be sent for review", async () => {
    expect(zeroStockProductId).not.toBe("");
    await a.goto(`${SELLER_URL}/products/${zeroStockProductId}`, { waitUntil: "networkidle" });
    const send = a.getByRole("button", { name: "Send for review" });
    await expect(send).toBeDisabled();
    await expect(a.getByText("Add at least one photo")).toBeVisible();
    // the normal photo screen
    await a.locator("input[type=file][multiple]").setInputFiles({
      name: "tiny.png",
      mimeType: "image/png",
      buffer: tinyPng(),
    });
    await a.getByRole("button", { name: "Upload photo" }).click();
    await expect(a.getByText("Add at least one photo")).toHaveCount(0, { timeout: 60_000 });
    await expect(send).toBeEnabled();
    // NOT pressed: nothing may be left "in review" on the dev database
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(f) the sample sheet a seller downloads can be uploaded again and imported", async () => {
    await open();
    const download = a.waitForEvent("download");
    await a.getByRole("button", { name: "Download sample sheet" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("korza-products-template.csv");
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    const pristine = Buffer.concat(chunks)
      .toString("utf-8")
      .replace(/^\uFEFF/, "");

    // the file exactly as downloaded: a clean preview (nothing is imported from it: the sample titles are not ours)
    await pick(pristine, "template.csv");
    await expect(a.getByText("3 rows are ready, 0 rows have problems.")).toBeVisible();
    expect(pristine).toContain("made_to_order");

    // The same sheet, only with our titles and zero stock (so the rows can be deleted again), is imported: the made-to-order row included.
    templateText = pristine
      .replace(/Blue clay pot/g, title("Template pot"))
      .replace(/Painted lamp/g, title("Template lamp"))
      .replace(/,799,10,/, ",799,0,")
      .replace(/,1199,4,/, ",1199,0,");
    await a.getByRole("button", { name: "Upload a different file" }).click();
    await pick(templateText, "template.csv");
    await expect(a.getByText("3 rows are ready, 0 rows have problems.")).toBeVisible();
    await a.getByRole("button", { name: "Import 3 rows" }).click();
    expect(await summaryOf()).toBe(
      "3 variants imported into 2 new draft products. 0 skipped, 0 failed.",
    );
    const lamp = (await api.listByPrefix(PREFIX)).find((p) => p.title === title("Template lamp"));
    expect(lamp).toMatchObject({ status: "draft", sku_count: 1, price_min_paise: 220000 });
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(g) importing the same sheet again leaves out the products already in the shop, unless the seller asks", async () => {
    const count = async () =>
      (await api.listByPrefix(PREFIX)).filter((p) => p.title === title("Template pot")).length;
    expect(await count()).toBe(1);
    // same page: "Import another sheet", same file. Both products already exist by name, so nothing is offered.
    await a.getByRole("button", { name: "Import another sheet" }).click();
    await pick(templateText, "template.csv");
    await expect(
      a.getByText(/2 products in this sheet already have a product with the same name/),
    ).toBeVisible();
    await expect(a.getByRole("button", { name: /^Import \d+ rows?$/ })).toHaveCount(0);
    // asked for: they are made again
    await a.getByRole("checkbox", { name: "Import them anyway as new products" }).check();
    await a.getByRole("button", { name: "Import 3 rows" }).click();
    await summaryOf();
    expect(await count()).toBe(2);
    // a new visit to the screen: left out again by default
    await open();
    await pick(templateText, "template.csv");
    await expect(a.getByText(/already have a product with the same name/)).toBeVisible();
    await a.getByRole("checkbox", { name: "Import them anyway as new products" }).check();
    await a.getByRole("button", { name: "Import 3 rows" }).click();
    await summaryOf();
    expect(await count()).toBe(3);
  });

  // ---------------------------------------------------------------------------------------------------------------
  test("(h) another seller cannot see or touch the imported products", async ({ browser }) => {
    const mine = (await api.listByPrefix(PREFIX)).find((p) => p.title === title("Pot"))!;
    const ctxB = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    try {
      const b = await ctxB.newPage();
      const apiB = new SellerApi(b);
      await signInSeller(b, SELLER_B_PHONE);
      await apiB.ready();
      // not in B's list, by search or by the whole list
      expect(await apiB.listByPrefix(PREFIX)).toEqual([]);
      await b.goto(`${SELLER_URL}/products?q=${encodeURIComponent(PREFIX)}`, {
        waitUntil: "networkidle",
      });
      await expect(b.getByText(title("Pot"))).toHaveCount(0);
      // not by address
      await b.goto(`${SELLER_URL}/products/${mine.product_id}`, { waitUntil: "networkidle" });
      await expect(b.getByText(title("Pot"))).toHaveCount(0);
      // not by RPC: read, price, status, delete
      const read = await apiB.rpc("seller_get_product", { p_product_id: mine.product_id });
      expect(read.error).toBe("not_found");
      const price = await apiB.rpc("seller_set_price", {
        p_sku_id: "00000000-0000-4000-8000-000000000000",
        p_selling_paise: 100,
        p_mrp_paise: 200,
        p_idempotency_key: `e2e-b-price-${PREFIX}`,
      });
      expect(price.ok).toBe(false);
      for (const [name, args] of [
        [
          "seller_change_product_status",
          { p_product_id: mine.product_id, p_action: "archive", p_expected_version: 1 },
        ],
        ["seller_delete_product", { p_product_id: mine.product_id, p_expected_version: 1 }],
      ] as const) {
        const r = await apiB.rpc(name, { ...args, p_idempotency_key: `e2e-b-${name}-${PREFIX}` });
        expect(r.ok, name).toBe(false);
        expect(r.error, name).toMatch(/not_found|forbidden/);
      }
      // and A's product is untouched
      expect(
        (await api.listByPrefix(PREFIX)).find((p) => p.product_id === mine.product_id),
      ).toMatchObject({
        status: "draft",
        sku_count: 2,
      });
    } finally {
      await ctxB.close();
    }
  });
});
