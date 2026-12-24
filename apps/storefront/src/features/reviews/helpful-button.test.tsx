import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ setReviewHelpful: vi.fn() }));
import { HelpfulButton } from "./helpful-button";

const html = (
  over: Partial<Parameters<typeof HelpfulButton>[0]> = {},
  locale: "en" | "hi" = "en",
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["wave3Storefront"])}>
      <HelpfulButton
        reviewId="5a22ef3e-aa1c-47a0-86e0-31da7126073f"
        count={0}
        voted={false}
        own={false}
        signedIn
        loginHref="/login?next=/p/x"
        {...over}
      />
    </NextIntlClientProvider>,
  );

describe("HelpfulButton", () => {
  it("a signed-in reader gets a pressed-state toggle", () => {
    const out = html();
    expect(out).toContain('aria-pressed="false"');
    expect(out).toContain("Helpful");
  });
  it("shows the count and the pressed state after a vote", () => {
    const out = html({ count: 3, voted: true });
    expect(out).toContain('aria-pressed="true"');
    expect(out).toContain("Marked helpful");
    expect(out).toContain("Helpful to 3");
  });
  it("the author sees only the count, no button", () => {
    const out = html({ own: true, count: 2 });
    expect(out).not.toContain("<button");
    expect(out).toContain("Helpful to 2");
  });
  it("a signed-out visitor sees a sign-in link, no button", () => {
    const out = html({ signedIn: false, count: 1 });
    expect(out).not.toContain("<button");
    expect(out).toContain('href="/login?next=/p/x"');
  });
  it("Hindi texts render", () => {
    expect(html({}, "hi")).toContain("काम का");
  });
});
