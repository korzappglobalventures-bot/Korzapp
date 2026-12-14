import { expect, test, type Page } from "@playwright/test";

// Help and support tickets (migration 0076, DBSCHEMA C-76). Against the dev demo seed, customer test number 9999900002.
// Covers: the public help page (categories, contact links, a signed-out visitor is told to sign in); raising a ticket from a
// category; landing on the thread with the confirmation; replying; the ticket listed on /help; the order page's "Raise a ticket"
// link prefilling the order; Hindi; no untranslated keys. Privileges (own tickets only, internal notes hidden, the staff permission
// gate, SLA timers, pagination) are covered by supabase/tests/support/002_tickets.test.sql.
// Tickets cannot be deleted, so each run uses a unique subject; reruns just add rows.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";

/** Fails when a page shows an untranslated message key such as "support.help.title". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(/\b(?:support|orders|common|legal)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g);
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

async function signIn(page: Page, next = "/account") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`, { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(CUSTOMER_PHONE);
    await expect(phoneField).toHaveValue(CUSTOMER_PHONE, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  // the first visit to a route compiles it in dev, which can take a while
  await expect(page).toHaveURL(new RegExp(next.replace(/[/?]/g, "\\$&")), { timeout: 90_000 });
}

test("a signed-out visitor sees the help page and is sent to sign in for tickets", async ({
  page,
}) => {
  await page.goto("/help");
  await expect(page.getByRole("heading", { name: "Help and support", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Payment or refund/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Contact us" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Raise a formal grievance" })).toBeVisible();
  await expect(page.getByText("Sign in to raise a ticket or see your earlier ones.")).toBeVisible();
  await expectNoRawKeys(page);
  await page.goto("/help/new");
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("a customer raises a ticket, replies and finds it on the help page", async ({ page }) => {
  const subject = `E2E delivery question ${Date.now()}`;
  await signIn(page, "/help/new");

  await expect(page.getByRole("heading", { name: "Raise a ticket", level: 1 })).toBeVisible();
  await page.getByLabel("What is it about?").selectOption("delivery");
  await page.getByLabel("Subject").fill(subject);
  await page.getByLabel("Details").fill("My parcel has not arrived yet. Could you check?");
  await page.getByRole("button", { name: "Send ticket" }).click();

  await expect(page).toHaveURL(/\/help\/tickets\/[0-9a-f-]{36}\?created=1/);
  await expect(page.getByRole("heading", { name: subject, level: 1 })).toBeVisible();
  await expect(page.getByText(/Your ticket T-\d{4}-\d{6} has been raised/)).toBeVisible();
  await expect(page.getByText("My parcel has not arrived yet. Could you check?")).toBeVisible();
  await expect(page.getByText("Open", { exact: true })).toBeVisible();

  await page.getByLabel("Your reply").fill("Any update, please?");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Your reply was sent.")).toBeVisible();
  await expect(page.getByText("Any update, please?")).toBeVisible();
  await expectNoRawKeys(page);

  await page.goto("/help");
  const row = page.getByRole("link", { name: new RegExp(subject) });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByRole("heading", { name: subject, level: 1 })).toBeVisible();
});

test("an order page offers a ticket that is prefilled with the order", async ({ page }) => {
  await signIn(page, "/orders");
  const first = page.getByRole("link", { name: /^View order/ }).first();
  test.skip(!(await first.isVisible().catch(() => false)), "the demo customer has no order yet");
  await first.click();
  const help = page.getByTestId("order-help").getByRole("link", { name: "Raise a ticket" });
  await expect(help).toBeVisible();
  await help.click();
  await expect(page).toHaveURL(/\/help\/new\?order=[0-9a-f-]{36}/);
  await expect(page.getByText(/This ticket is about order /)).toBeVisible();
  await expect(page.getByLabel("What is it about?")).toHaveValue("order");
});

test("the help page and ticket form work in Hindi", async ({ page }) => {
  await signIn(page, "/hi/help/new");
  await expect(page.getByRole("heading", { name: "टिकट बनाएँ", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "टिकट भेजें" })).toBeVisible();
  await expectNoRawKeys(page);
  await page.goto("/hi/help");
  await expect(page.getByRole("heading", { name: "सहायता और सपोर्ट", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "हमसे संपर्क करें" }).first()).toBeVisible();
  await expectNoRawKeys(page);
});
