import { expect, test, type Page } from "@playwright/test";

// Review follow-ups (migration 0106, DBSCHEMA C-110): stars on product cards, report this review, edit and delete one's own review.
// NEEDS supabase/seed/dev_demo_reviews.sql to have been run (it delivers the sandbox customer's diya order and writes ONE published
// review on it). The last tests change that review (edit, then delete); run the seed again to put it back, or
// supabase/seed/dev_demo_reviews_cleanup.sql to remove it and the reports this spec makes. Sandbox numbers and OTP as elsewhere.
const AUTHOR_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002"; // the diya order and review belong to this customer
const REPORTER_PHONE = "9999900001"; // another signed-in person (also the diya shop owner: an owner may report a review of their shop)
const OTP = "123456";
const DIYA = "/p/demo-brass-diya-set";

async function signIn(page: Page, phone: string) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(phone);
    await expect(phoneField).toHaveValue(phone, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account/);
}

const reviewsSection = (page: Page) => page.locator("section[aria-labelledby='reviews-heading']");

async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  expect(
    text.match(/\breviews\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g),
    `untranslated keys on ${page.url()}`,
  ).toBeNull();
}

test.describe("review follow-ups", () => {
  test.slow();
  test.describe.configure({ mode: "serial" });

  test("a product card shows its rating in words, and only products with reviews have one", async ({
    page,
  }) => {
    await page.goto("/search?q=diya", { waitUntil: "networkidle" });
    const stars = page.getByRole("img", { name: /out of 5 stars, \d+ reviews?/ });
    await expect(stars.first()).toBeVisible({ timeout: 45_000 });
    // a card is one link; a product without reviews has no "0 stars"
    await expect(page.getByRole("img", { name: /^0(\.0)? out of 5/ })).toHaveCount(0);
    await expectNoRawKeys(page);
  });

  test("signed out: the review is listed and reporting asks for a sign-in", async ({ page }) => {
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const section = reviewsSection(page);
    await expect(section.getByText("Lovely diyas")).toBeVisible({ timeout: 45_000 });
    await expect(
      section.getByRole("link", { name: "Sign in to report a review." }).first(),
    ).toBeVisible();
  });

  test("Hindi: the report sign-in line and the card rating are translated", async ({ page }) => {
    await page.goto(`/hi${DIYA}`, { waitUntil: "networkidle" });
    await expect(
      reviewsSection(page)
        .getByRole("link", { name: "समीक्षा की शिकायत करने के लिए साइन इन करें।" })
        .first(),
    ).toBeVisible({ timeout: 45_000 });
    await expectNoRawKeys(page);
  });

  test("another signed-in person reports the review; a repeat is answered, nothing is hidden", async ({
    page,
  }) => {
    await signIn(page, REPORTER_PHONE);
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const section = reviewsSection(page);
    await expect(section.getByText("Lovely diyas")).toBeVisible({ timeout: 45_000 });
    await section.getByText("Report this review").first().click();
    await section.getByLabel("Reason").first().selectOption("off_topic");
    await section.getByRole("button", { name: "Send report" }).first().click();
    await expect(
      section
        .getByText(/Thank you. We will look at this review.|already reported this review/)
        .first(),
    ).toBeVisible();
    // a report never hides the review
    await page.reload({ waitUntil: "networkidle" });
    await expect(reviewsSection(page).getByText("Lovely diyas")).toBeVisible({ timeout: 45_000 });
  });

  test("the author edits their review: warned first, then hidden until checked again", async ({
    page,
  }) => {
    await signIn(page, AUTHOR_PHONE);
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const section = reviewsSection(page);
    await expect(
      section.getByRole("heading", { name: "Your reviews of this product" }),
    ).toBeVisible({ timeout: 45_000 });
    // the author cannot report their own review
    await expect(section.getByText("Report this review")).toHaveCount(0);
    await section.getByRole("button", { name: "Edit" }).first().click();
    await expect(
      section.getByText(/your review is hidden until it has been checked again/i),
    ).toBeVisible();
    await section.getByLabel("4 out of 5").check({ force: true });
    await section.getByRole("button", { name: "Save changes" }).click();
    await expect(
      section.getByText("Saved. Your review is hidden until it has been checked again."),
    ).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(reviewsSection(page).getByText(/Waiting to be checked/)).toBeVisible({
      timeout: 45_000,
    });
    await expectNoRawKeys(page);
  });

  test("the author deletes their review", async ({ page }) => {
    await signIn(page, AUTHOR_PHONE);
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const section = reviewsSection(page);
    await expect(
      section.getByRole("heading", { name: "Your reviews of this product" }),
    ).toBeVisible({ timeout: 45_000 });
    await section.getByRole("button", { name: "Delete" }).first().click();
    await expect(section.getByText(/Its words are removed for good/)).toBeVisible();
    await section.getByRole("button", { name: "Yes, delete it" }).click();
    await expect(section.getByText("Your review was deleted.")).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(reviewsSection(page).getByText("You deleted this review.")).toBeVisible({
      timeout: 45_000,
    });
    // deleting does not allow a second review of the same purchase
    await expect(reviewsSection(page).getByRole("button", { name: "Submit review" })).toHaveCount(
      0,
    );
  });
});
