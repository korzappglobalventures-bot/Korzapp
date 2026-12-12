import { expect, test, type Page } from "@playwright/test";

// Reviews and Q&A on the product page (migration 0077, DBSCHEMA C-78), against the dev demo seed (demo-brass-diya-set).
// Covers: the section renders for a signed-out visitor with sign-in links (nothing can be written as a guest); a signed-in
// customer sees either the write form or the plain reason they cannot review (never a dead button); asking a question
// succeeds and says it will appear after a check (it starts pending, so it is NOT listed); Hindi; no untranslated keys.
// The full lifecycle (delivered order -> review -> moderation -> aggregate -> seller reply) needs a delivered order and a
// moderator at AAL2 and is covered by supabase/tests/reviews/001_reviews.test.sql, not here.
// Sandbox test number and OTP as in the other specs. Each run leaves one PENDING question on the dev database (harmless).
const CUSTOMER_PHONE = process.env["E2E_CUSTOMER_PHONE"] ?? "9999900002";
const OTP = "123456";
const DIYA = "/p/demo-brass-diya-set";

async function expectNoRawKeys(page: Page) {
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const raw = text.match(/\breviews\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/g);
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

const reviewsSection = (page: Page) => page.locator("section[aria-labelledby='reviews-heading']");
const qaSection = (page: Page) => page.locator("section[aria-labelledby='qa-heading']");

test.describe("reviews and questions", () => {
  test.slow();

  test("signed out: the section is there, writing asks for a sign-in", async ({ page }) => {
    await page.goto(DIYA, { waitUntil: "networkidle" });
    await expect(
      reviewsSection(page).getByRole("heading", { name: "Customer reviews" }),
    ).toBeVisible({
      timeout: 45_000,
    });
    await expect(
      reviewsSection(page).getByRole("heading", { name: "Write a review" }),
    ).toBeVisible();
    const signIn = reviewsSection(page).getByRole("link", { name: "Sign in" });
    await expect(signIn).toHaveAttribute("href", /\/login\?next=.*demo-brass-diya-set/);
    // no star picker and no submit for a guest
    await expect(reviewsSection(page).getByRole("button", { name: "Submit review" })).toHaveCount(
      0,
    );
    await expect(
      qaSection(page).getByRole("heading", { name: "Questions and answers" }),
    ).toBeVisible();
    await expect(
      qaSection(page).getByRole("link", { name: "Sign in to ask a question." }),
    ).toBeVisible();
    await expectNoRawKeys(page);
  });

  test("a signed-out visitor sees the empty state or real ratings, never a made-up one", async ({
    page,
  }) => {
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const section = reviewsSection(page);
    await expect(section.getByRole("heading", { name: "Customer reviews" })).toBeVisible({
      timeout: 45_000,
    });
    const none = section.getByText("No reviews yet.");
    const honest = section.getByText("Every approved review is shown, whatever its rating.");
    await expect(none.or(honest)).toBeVisible();
  });

  test("signed in: a form, or the reason in words; a question can be asked", async ({ page }) => {
    await signIn(page);
    await page.goto(DIYA, { waitUntil: "networkidle" });
    const section = reviewsSection(page);
    await expect(section.getByRole("heading", { name: "Write a review" })).toBeVisible({
      timeout: 45_000,
    });
    const form = section.getByRole("button", { name: "Submit review" });
    const reason = section.getByText(
      /Only customers who bought this product can review it|after your order is delivered|already reviewed|time to review/i,
    );
    await expect(form.or(reason).first()).toBeVisible();
    // a customer who cannot review has no submit button at all (no dead button)
    if (await reason.first().isVisible()) await expect(form).toHaveCount(0);

    // ask a question
    const qa = qaSection(page);
    const box = qa.getByLabel("Your question");
    await expect(box).toBeVisible();
    await box.fill("Is the diya set safe to use with oil lamps every day?");
    await qa.getByRole("button", { name: "Send question" }).click();
    await expect(
      qa.getByText("Thank you. Your question will appear here once it has been checked."),
    ).toBeVisible();
    // it starts pending, so it is not listed yet
    await expect(qa.getByText("safe to use with oil lamps every day")).toHaveCount(0);
    await expectNoRawKeys(page);
  });

  test("Hindi", async ({ page }) => {
    await page.goto(`/hi${DIYA}`, { waitUntil: "networkidle" });
    await expect(
      reviewsSection(page).getByRole("heading", { name: "ग्राहकों की समीक्षाएँ" }),
    ).toBeVisible({
      timeout: 45_000,
    });
    await expect(qaSection(page).getByRole("heading", { name: "सवाल और जवाब" })).toBeVisible();
    await expect(reviewsSection(page).getByRole("link", { name: "साइन इन करें" })).toBeVisible();
    await expectNoRawKeys(page);
  });
});
