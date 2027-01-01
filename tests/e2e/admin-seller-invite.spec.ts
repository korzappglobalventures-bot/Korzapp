import { expect, test, type Page } from "@playwright/test";
import { adminBase } from "./helpers/fixtures-admin-core";
import { failWith, installMockBackend, type MockFixture } from "./helpers/mock-backend";

// Seller invite by an admin (migration 0304, screen /sellers/new) against the MOCKED backend: no database, no secrets, runs in CI through
// playwright.signed-in.config.ts. The admin app is started there with VITE_SELLER_URL = http://seller.example.test.
// Covers what the user sees and what the app sends: the general invitation link, the account + application call order, the invitation
// message after creating a seller, the WhatsApp links, the error answers, and a person without the permission.
// NOT covered here (needs a real database and 2FA): the permission grant itself (pgTAP identity/005), the seller's own sign-in and steps,
// the review by a second person (docs/runbooks/seller-invite-test-journey.md).

const SELLER_APP = "http://seller.example.test";
const OWNER_ID = "0a5f0000-0000-4000-8000-000000000001";
const SELLER_ID = "0a5f0000-0000-4000-8000-0000000000a1";

const OK: Record<string, MockFixture> = {
  ...adminBase,
  "fn:create-seller-auth-user": { user_id: OWNER_ID },
  create_seller_application: { id: SELLER_ID, display_name: "Kota Weaves", status: "applied" },
};

async function open(page: Page, fixtures: Record<string, MockFixture>, lang?: "en" | "hi") {
  const mock = await installMockBackend(page, { fixtures, aal: "aal2", lang });
  await page.goto("/sellers/new");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return mock;
}

/** The clipboard text; Windows gives line breaks as CR LF. */
async function clipboardText(page: Page): Promise<string> {
  return (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
}

async function fillForm(page: Page, phone = "91234 56789") {
  await page.getByLabel(/Seller's mobile number/).fill(phone);
  await page.getByLabel(/^Store name/).fill("Kota Weaves");
  await page.getByLabel(/^Tax registration/).selectOption("C");
  await page.getByLabel(/^State/).selectOption("08");
}

test.describe("admin seller invite", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("shows a general invitation link before any seller exists, and copies it", async ({
    page,
  }) => {
    const mock = await open(page, OK);
    const box = page.getByLabel("Invitation link");
    await expect(box).toBeVisible();
    const text = await box.inputValue();
    expect(text).toContain(`${SELLER_APP}/onboarding`);
    expect(text).not.toContain("//onboarding"); // the address is joined with one slash
    expect(text).not.toMatch(/\d{10}/); // no phone number in a message that goes to anybody

    const wa = page.getByRole("link", { name: "Send on WhatsApp" });
    const href = (await wa.getAttribute("href")) ?? "";
    expect(href.startsWith("https://wa.me/?text=")).toBe(true); // no number: the admin picks the person
    expect(decodeURIComponent(href)).toContain(`${SELLER_APP}/onboarding`);
    await expect(wa).toHaveAttribute("rel", /noopener/);

    await page.getByRole("button", { name: "Copy message" }).click();
    await expect(page.getByText("Message copied.")).toBeVisible();
    expect(await clipboardText(page)).toBe(text);

    // opening the page and copying the link writes nothing
    expect(mock.calls.filter((c) => c.name === "create_seller_application")).toHaveLength(0);
    expect(mock.unmocked).toEqual([]);
  });

  test("creates the account first, then the application owned by it, and offers the message", async ({
    page,
  }) => {
    const accountBodies: unknown[] = [];
    const mock = await open(page, OK);
    await page.route(/\/functions\/v1\/create-seller-auth-user$/, async (route) => {
      accountBodies.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
        body: JSON.stringify({ user_id: OWNER_ID }),
      });
    });
    await fillForm(page);
    await page.getByRole("button", { name: "Create account and application" }).click();
    await expect(page.getByText("Application created for Kota Weaves")).toBeVisible();

    expect(accountBodies).toEqual([{ phone: "+919123456789" }]);
    const create = mock.calls.filter((c) => c.name === "create_seller_application");
    expect(create).toHaveLength(1);
    expect(create[0]?.args).toMatchObject({
      p_display_name: "Kota Weaves",
      p_tax_segment: "C",
      p_home_state_code: "08",
      p_owner_user_id: OWNER_ID,
    });
    // the phone is shown masked, never in full
    await expect(page.getByText(/\+91 \*\*\*\*\*\*6789/)).toBeVisible();
    await expect(page.getByText("9123456789")).toHaveCount(0);

    // once a seller is created the general card gives way to this seller's message: one WhatsApp link, not two
    await expect(page.getByLabel("Invitation link")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Send on WhatsApp" })).toHaveCount(1);

    // the message for this seller: the shop name and the seller app address, and no phone number
    const box = page.getByLabel("Invitation message");
    const text = await box.inputValue();
    expect(text).toContain("Kota Weaves");
    expect(text).toContain(SELLER_APP);
    expect(text).not.toContain("9123456789");
    const href =
      (await page.getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href")) ?? "";
    expect(href.startsWith("https://wa.me/919123456789?text=")).toBe(true); // this time it goes to the seller

    await page.getByRole("button", { name: "Copy message" }).click();
    expect(await clipboardText(page)).toBe(text);

    // Add another seller: an empty form, and the general link is back
    await page.getByRole("button", { name: "Add another seller" }).click();
    await expect(page.getByLabel(/Seller's mobile number/)).toHaveValue("");
    await expect(page.getByLabel("Invitation link")).toBeVisible();
    expect(mock.unmocked).toEqual([]);
  });

  test("says the number already has an account and creates no application", async ({ page }) => {
    const mock = await open(page, OK);
    await page.route(/\/functions\/v1\/create-seller-auth-user$/, (route) =>
      route.fulfill({
        status: 409,
        headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
        body: JSON.stringify({ error: "phone_already_registered" }),
      }),
    );
    await fillForm(page);
    await page.getByRole("button", { name: "Create account and application" }).click();
    await expect(page.getByText(/already has a Korzapp account/)).toBeVisible();
    await expect(page.getByLabel(/Seller's mobile number/)).toBeFocused();
    expect(mock.calls.filter((c) => c.name === "create_seller_application")).toHaveLength(0);
    await expect(page.getByLabel("Invitation message")).toHaveCount(0);
  });

  test("a server refusal of the application is named and no message is offered", async ({
    page,
  }) => {
    await open(page, { ...OK, create_seller_application: failWith(400, "already_has_store") });
    await fillForm(page);
    await page.getByRole("button", { name: "Create account and application" }).click();
    await expect(page.getByText("This seller already has a store application.")).toBeVisible();
    await expect(page.getByLabel("Invitation message")).toHaveCount(0);
  });

  test("checks the form before it calls anything", async ({ page }) => {
    const mock = await open(page, OK);
    await page.getByRole("button", { name: "Create account and application" }).click();
    await expect(
      page.getByText("Enter a 10-digit mobile number that starts with 6, 7, 8 or 9."),
    ).toBeVisible();
    await expect(page.getByLabel(/Seller's mobile number/)).toBeFocused();
    expect(mock.calls.filter((c) => c.name === "create_seller_application")).toHaveLength(0);
  });

  test("a person without the permission sees no form and no invitation link", async ({ page }) => {
    await installMockBackend(page, {
      fixtures: {
        ...adminBase,
        holds_permission: (args: Record<string, unknown>) =>
          args["p_key"] !== "sellers.onboard_assisted",
      },
      aal: "aal2",
    });
    await page.goto("/sellers/new");
    await expect(page.getByText("You do not have access to this desk")).toBeVisible();
    await expect(page.getByLabel("Invitation link")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create account and application" })).toHaveCount(
      0,
    );
  });

  test("the message is Hindi first, then English, whatever the screen language", async ({
    page,
  }) => {
    await open(page, OK);
    const text = await page.getByLabel("Invitation link").inputValue();
    expect(text.indexOf("नमस्ते!")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Hello!")).toBeGreaterThan(text.indexOf("नमस्ते!"));
  });
});
