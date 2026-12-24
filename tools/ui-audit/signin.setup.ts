import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { AUDIT_OUT, CUSTOMER_STATE } from "./paths";

// Signs the hosted-dev test customer in once (test number and fixed dev code, CLAUDE.md "dev demo seed"), and saves
// the session for the storefront captures marked `customer`. Only signs in: no order, cart or form is touched.

test("sign in the test customer", async ({ page }) => {
  mkdirSync(AUDIT_OUT, { recursive: true });
  await page.goto("/login", { waitUntil: "networkidle" });
  const phone = page.getByLabel("Mobile number");
  await expect(async () => {
    await phone.fill("9999900002");
    expect(await phone.inputValue()).toBe("9999900002");
  }).toPass({ timeout: 20_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill("123456");
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await page.waitForURL(/account/, { timeout: 60_000 });
  await page.context().storageState({ path: CUSTOMER_STATE });
});
