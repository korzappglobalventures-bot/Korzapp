import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SELLER_URL, SellerApi, signInSeller } from "./helpers/seller-bulk";

// Seller invite, the INVITED SELLER'S side, in a real browser against hosted DEV (seller app 5174; migrations 0053, 0275, 0304; DBSCHEMA C-304).
// It needs the demo seed supabase/seed/dev_demo_seller_invite.sql to have been run once: it made the account for test number 9999900090 (with
// the dev_otp flag) and the draft application "Invited Demo Store", created by the demo admin 9999900003 through the real create_seller_application.
// The seller signs in with the test code through the dev sign-in, so the seller app must be built with VITE_DEV_OTP=1 and the Edge Function
// dev-otp-signin must be deployed with APP_ENV=dev and DEV_OTP_ENABLED=true (supabase/functions/dev-otp-signin/README.md).
// Run with: pnpm run test:e2e:cod -- seller-invite-live. It is a dev-project spec: NOT part of CI, which must not depend on hosted dev.
//
// READ-ONLY on purpose: it writes nothing, so the seed stays reusable. The admin's side (the screen, the second reviewer) needs a 2FA code and is
// covered by admin-seller-invite.spec.ts (mocked backend) and by docs/runbooks/seller-invite-test-journey.md.

const INVITED_PHONE = process.env["E2E_INVITED_PHONE"] ?? "9999900090";
const STORE = "Invited Demo Store";

test.describe.serial("seller invite: the invited seller (live dev)", () => {
  test.setTimeout(120_000);

  let ctx: BrowserContext;
  let page: Page;
  let api: SellerApi;
  let sellerId = "";

  test.beforeAll(async ({ browser }) => {
    ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    page = await ctx.newPage();
    api = new SellerApi(page);
    await signInSeller(page, INVITED_PHONE);
    await api.ready();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test("lands on the application the admin made, not on the create-your-store form", async () => {
    await page.goto(`${SELLER_URL}/onboarding`);
    // someone who already has an application is sent on to its status page
    await expect(page).toHaveURL(/\/onboarding\/status$/, { timeout: 30_000 });
    await expect(page.getByText(STORE, { exact: true })).toBeVisible();
    await expect(page.getByText("Draft", { exact: true })).toBeVisible();
    await expect(page.getByText(/Your application is a draft/)).toBeVisible();
    // the five-step form is open for the seller to fill in; nothing is filled in for them
    await expect(page.getByText("Step 1 of 5")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Business details" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Create your store" })).toHaveCount(0);
    await expect(page.getByText("No application yet")).toHaveCount(0);
  });

  test("the application is a draft owned by this seller", async () => {
    const r = await api.rpc<Record<string, unknown>>("get_my_application", { p_seller_id: null });
    expect(r.ok, r.error ?? "").toBe(true);
    expect(r.data["status"]).toBe("applied");
    expect(r.data["display_name"]).toBe(STORE);
    sellerId = String(r.data["id"] ?? r.data["seller_id"] ?? "");
    expect(sellerId).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("the seller cannot review (approve) their own application", async () => {
    const r = await api.rpc("review_seller", {
      p_seller_id: sellerId,
      p_decision: "approve",
      p_reason: null,
      p_expected_version: 1,
      p_idempotency_key: `e2e-invite-${Date.now()}`,
    });
    expect(r.ok).toBe(false);
    expect(r.error ?? "").toContain("forbidden");
  });

  test("the seller cannot open a second store", async () => {
    const r = await api.rpc("create_seller_application", {
      p_display_name: "Second Demo Store",
      p_tax_segment: "B",
      p_home_state_code: "08",
      p_idempotency_key: `e2e-invite-2-${Date.now()}`,
      p_owner_user_id: null,
    });
    expect(r.ok).toBe(false);
    expect(r.error ?? "").toContain("already_has_store");
  });

  test("the seller cannot create a store for somebody else", async () => {
    const r = await api.rpc("create_seller_application", {
      p_display_name: "Not Mine Store",
      p_tax_segment: "B",
      p_home_state_code: "08",
      p_idempotency_key: `e2e-invite-3-${Date.now()}`,
      p_owner_user_id: "00000000-0000-4000-8000-0000000000ee",
    });
    expect(r.ok).toBe(false);
    expect(r.error ?? "").toContain("forbidden"); // only a staff member with sellers.onboard_assisted may name another owner
  });
});
