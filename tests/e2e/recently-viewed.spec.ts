import { expect, test, type Page } from "@playwright/test";

// Recently viewed (migration 0078, DBSCHEMA C-80). Against the dev demo seed (Brass Diya Set of 4, Natural Jute Shopping Bag).
// Covers: a signed-out visitor and a customer with no history see no rail and no error; viewing a product puts it on the home
// rail (newest first); the product page's own rail leaves out the product being viewed; Clear history empties the rail;
// Hindi. Privileges, the cap, isolation between customers and export / erasure are covered by
// supabase/tests/growth/002_recently_viewed.test.sql. Sandbox test number and OTP as in the other specs.
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const DIYA = "Brass Diya Set of 4";
const JUTE = "Natural Jute Shopping Bag";
const DIYA_PATH = "/p/demo-brass-diya-set";
const JUTE_PATH = "/p/demo-jute-shopping-bag";

/** Fails when a page shows an untranslated message key such as "catalog.recentlyViewed.heading". */
async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(
    /\b(?:catalog|wishlist|account|auth|common)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g,
  );
  expect(raw, `untranslated keys on ${page.url()}`).toBeNull();
}

async function signIn(page: Page) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(CUSTOMER_PHONE);
    await expect(phoneField).toHaveValue(CUSTOMER_PHONE, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account/);
}

const rail = (page: Page, name: string | RegExp) => page.getByRole("region", { name });

/** Empties the history through the real button so every test starts clean (a no-op when it is already empty). */
async function clearHistory(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  const clear = page.getByRole("button", { name: "Clear your recently viewed history" });
  if (await clear.isVisible()) {
    await clear.click();
    await expect(clear).toBeHidden({ timeout: 45_000 });
  }
}

/** Opens a product page and waits until the idle-time history write has certainly been sent. */
async function view(page: Page, path: string) {
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.request().headers()["next-action"] !== undefined,
    { timeout: 15_000 },
  );
  await page.goto(path, { waitUntil: "networkidle" });
  await sent;
}

test.describe.serial("recently viewed, end to end", () => {
  test("a signed-out visitor sees no rail and no error", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Fresh from local makers" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);
    await page.goto(DIYA_PATH, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "You also looked at" })).toHaveCount(0);
    expect(errors).toEqual([]);
    await expectNoRawKeys(page);
  });

  test("a customer with no history sees no rail and no error", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page);
    await clearHistory(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Fresh from local makers" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("viewing products fills the home rail, newest first, and the product page leaves out its own product", async ({
    page,
  }) => {
    await signIn(page);
    await clearHistory(page);
    await view(page, DIYA_PATH);
    // the first view is the only one: its own page has nothing else to show
    await expect(page.getByRole("heading", { name: "You also looked at" })).toHaveCount(0);
    await view(page, JUTE_PATH);

    // home: both are on the rail, the bag (viewed last) first
    await page.goto("/", { waitUntil: "networkidle" });
    const home = rail(page, "Recently viewed");
    await expect(home).toBeVisible();
    const cards = home.getByRole("link", { name: new RegExp(`${JUTE}|${DIYA}`) });
    await expect(cards.first()).toContainText(JUTE);
    await expect(home.getByRole("link", { name: new RegExp(DIYA) }).first()).toBeVisible();

    // the product page's own rail shows the other product and never itself
    await page.goto(DIYA_PATH, { waitUntil: "networkidle" });
    const own = rail(page, "You also looked at");
    await expect(own).toBeVisible();
    await expect(own.getByRole("link", { name: new RegExp(JUTE) }).first()).toBeVisible();
    await expect(own.getByRole("link", { name: new RegExp(DIYA) })).toHaveCount(0);
    await expectNoRawKeys(page);
  });

  test("Clear history empties the rail", async ({ page }) => {
    await signIn(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(rail(page, "Recently viewed")).toBeVisible();
    await page.getByRole("button", { name: "Clear your recently viewed history" }).click();
    await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Recently viewed" })).toHaveCount(0);
  });

  test("the rail reads in Hindi", async ({ page }) => {
    await signIn(page);
    await view(page, "/hi" + DIYA_PATH);
    await page.goto("/hi", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "हाल ही में देखे गए" })).toBeVisible();
    await expectNoRawKeys(page);
    // leave the account clean, using the Hindi button on the page that is already open
    await page.getByRole("button", { name: "हाल ही में देखे गए उत्पादों का इतिहास साफ़ करें" }).click();
    await expect(page.getByRole("heading", { name: "हाल ही में देखे गए" })).toHaveCount(0);
  });
});
