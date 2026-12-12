import { expect, test, type Page } from "@playwright/test";

// Account and privacy centre (migration 0064): profile, address book, consent toggles, data export request, erasure
// request and cancel. Sandbox test number only (OTP 123456). Self-contained on purpose.
// It NEVER lets an erasure run: a request is always cancelled again in the same test (the cooling-off is days), and
// a customer with an open order is refused, which the test accepts as the other valid outcome.
const PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";

async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:privacy|orders|checkout|catalog|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

async function signIn(page: Page) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(PHONE);
    await expect(phoneField).toHaveValue(PHONE, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function ensureAddress(page: Page, name: string, line1: string) {
  if (await page.getByText(name).count()) return;
  const full = page.getByLabel("Full name");
  if (!(await full.isVisible()))
    await page.getByRole("button", { name: "Add a new address" }).click();
  await full.fill(name);
  await page.getByLabel("Mobile number").fill("9876543210");
  await page.getByLabel("House, flat or building and street").fill(line1);
  await page.getByLabel("City or town").fill("Jaipur");
  await page.getByLabel("State").selectOption("08");
  await page.getByLabel("PIN code").fill("302001");
  await page.getByRole("button", { name: "Save and use this address" }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}

// One sign-in per run: the sandbox SMS limit ("Too many attempts") trips when a spec signs in several times, so every test shares
// one session. The test that ends the session (sign out on all devices) is last.
test.describe.serial("account and privacy centre, end to end", () => {
  let page: Page;
  test.beforeAll(async ({ browser }, testInfo) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    page = await context.newPage();
    await signIn(page);
  });
  test.afterAll(async () => {
    await page.context().close();
  });

  test("profile: save a name, email shown as not verified, phone read-only", async () => {
    await expect(page.getByRole("heading", { name: "Your account", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Mobile number")).toHaveAttribute("readonly", "");
    await page.getByLabel("Name").fill("Account Test");
    await page.getByLabel("Email").fill("account.test@example.test");
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByText("Your details are saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Name")).toHaveValue("Account Test");
    await expect(page.getByText(/Not verified/)).toBeVisible();
    // a bad email is refused with a message and focus on the field
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByText("Enter an email address like name@example.com.")).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("address book: add two, make one the default", async () => {
    await page.goto("/account/addresses");
    await expect(page.getByRole("heading", { name: "Saved addresses", level: 1 })).toBeVisible();
    await ensureAddress(page, "AC Home", "1 Test Road");
    await ensureAddress(page, "AC Spare", "2 Test Road");
    const spare = page.getByRole("button", { name: "Make AC Spare your default address" });
    if (await spare.count()) await spare.click();
    await expect(
      page.getByRole("button", { name: "Make AC Home your default address" }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Make AC Home your default address" }),
    ).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("privacy: consent toggles, export request, erasure request and cancel", async () => {
    await page.goto("/account/privacy");
    await expect(
      page.getByRole("heading", { name: "Privacy and your data", level: 1 }),
    ).toBeVisible();

    // consent: starts off, a click flips it, a click again restores it; push is shown but unavailable
    const sms = page.getByRole("listitem").filter({ hasText: "SMS offers" });
    const turnOn = sms.getByRole("button", { name: "Turn on SMS offers" });
    const turnOff = sms.getByRole("button", { name: "Turn off SMS offers" });
    if (await turnOff.count()) await turnOff.click();
    await expect(turnOn).toBeVisible();
    await turnOn.click();
    await expect(turnOff).toBeVisible();
    await turnOff.click();
    await expect(turnOn).toBeVisible();
    await expect(page.getByText("Push notifications are not available yet.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Turn on Push notifications/ })).toBeDisabled();

    // export: the request is accepted, or refused by the 24 hour limit from an earlier run
    const ask = page.getByRole("button", { name: "Request my data" });
    if (await ask.isEnabled()) {
      await ask.click();
      await expect(
        page.getByText(/We are preparing your file|You asked for a copy recently/),
      ).toBeVisible();
    }
    await expect(page.getByRole("list", { name: "Your data requests" })).toBeVisible();

    // erasure: needs the confirmation box; a customer with an open order is refused with the reason
    await page.getByRole("button", { name: "Delete my account" }).click();
    await expect(page.getByRole("heading", { name: "Delete your account?" })).toBeFocused();
    await page.getByRole("button", { name: "Keep my account" }).click();
    await expect(page.getByRole("button", { name: "Delete my account" })).toBeFocused();
    await page.getByRole("button", { name: "Delete my account" }).click();
    await page.getByLabel(/I understand that this cannot be undone/).check();
    await page.getByRole("button", { name: "Yes, delete my account" }).click();
    const pending = page.getByRole("heading", { name: "Your account is set to be deleted" });
    const blocked = page.getByText("We cannot delete your account yet");
    await expect(pending.or(blocked).first()).toBeVisible();
    if (await pending.isVisible()) {
      await expect(page.getByText(/Your personal details will be deleted on/)).toBeVisible();
      await page.getByRole("button", { name: "Cancel deletion" }).click();
      await expect(
        page.getByText("Deletion cancelled. Your account stays as it is."),
      ).toBeVisible();
    }
    await expectNoRawKeys(page);
  });

  test("Hindi pages render with their own copy", async () => {
    await page.goto("/hi/account/privacy");
    await expect(
      page.getByRole("heading", { name: "गोपनीयता और आपका डेटा", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("पुश सूचनाएँ अभी उपलब्ध नहीं हैं।")).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("sign out on all devices needs a confirmation", async () => {
    await page.goto("/account");
    await page.getByRole("button", { name: "Sign out on all devices" }).click();
    await expect(page.getByRole("heading", { name: "Sign out on all devices" })).toBeFocused();
    await page.getByRole("button", { name: "Stay signed in" }).click();
    await expect(page.getByRole("button", { name: "Sign out on all devices" })).toBeFocused();
    await page.getByRole("button", { name: "Sign out on all devices" }).click();
    await page.getByRole("button", { name: "Yes, sign out everywhere" }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
