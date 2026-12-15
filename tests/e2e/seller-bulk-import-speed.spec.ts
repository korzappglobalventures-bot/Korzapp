import { expect, test } from "@playwright/test";
import {
  SELLER_A_PHONE,
  SELLER_URL,
  SellerApi,
  countRpcCalls,
  newPrefix,
  sheet,
  signInSeller,
} from "./helpers/seller-bulk";

// How long does a bulk upload take? Imports 50 and then 200 one-variant rows through the real screen against hosted DEV and prints seconds and the
// number of seller RPC calls. Report only: it asserts nothing about speed. Off unless E2E_BULK_SPEED=1 (it creates 250 draft products):
//   E2E_BULK_SPEED=1 pnpm run test:e2e:cod -- seller-bulk-import-speed
// Every row has stock_qty 0, so no stock row is created and every product is deleted again by afterAll (seller_delete_product).
const PREFIX = newPrefix();

test.describe.serial("bulk upload speed", () => {
  test.skip(process.env["E2E_BULK_SPEED"] !== "1", "set E2E_BULK_SPEED=1 to run");
  test.setTimeout(30 * 60_000);

  for (const n of [50, 200]) {
    test(`${n} rows`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
      const page = await ctx.newPage();
      const api = new SellerApi(page);
      const calls = countRpcCalls(page);
      try {
        await signInSeller(page, SELLER_A_PHONE);
        await api.ready();
        const category = await api.firstCategoryName();
        await page.goto(`${SELLER_URL}/products/import`, { waitUntil: "networkidle" });
        const rows = Array.from({ length: n }, (_, i) => ({
          ref: `S${n}-${i}`,
          title: `${PREFIX} S${n} ${i}`,
          category,
          sku: `S${i}`,
        }));
        await page.locator("input[type=file]").setInputFiles({
          name: "speed.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(sheet(rows)),
        });
        await expect(page.getByText(`${n} rows are ready, 0 rows have problems.`)).toBeVisible({
          timeout: 120_000,
        });
        const startedAt = Date.now();
        await page.getByRole("button", { name: `Import ${n} rows` }).click();
        await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible({
          timeout: 25 * 60_000,
        });
        const seconds = (Date.now() - startedAt) / 1000;
        const result = await page.getByText(/variants imported into/).innerText();
        const report = {
          rows: n,
          seconds: Number(seconds.toFixed(1)),
          secondsPerRow: Number((seconds / n).toFixed(2)),
          rpcCalls: calls.total(),
          byName: Object.fromEntries(calls.byName),
          result,
          at500Rows: `${Math.round((seconds / n) * 500)} s`,
        };
        console.log(`[bulk-e2e speed] ${JSON.stringify(report)}`);
        expect(result).toContain(
          `${n} variants imported into ${n} new draft products. 0 skipped, 0 failed.`,
        );
      } finally {
        const r = await api.cleanup(PREFIX).catch((e: unknown) => ({ error: String(e) }));
        console.log(`[bulk-e2e speed cleanup ${PREFIX}] ${JSON.stringify(r)}`);
        await ctx.close();
      }
    });
  }
});
