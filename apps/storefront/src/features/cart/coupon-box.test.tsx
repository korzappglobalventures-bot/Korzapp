import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CouponView } from "./coupon";
import { CouponBox } from "./coupon-box";

vi.mock("./coupon-actions", () => ({ couponAction: vi.fn() }));

const base: CouponView = {
  code: "SAVE10",
  applied: true,
  auto: false,
  reason: null,
  discountPaise: 12345,
  minOrderPaise: null,
};

function render(coupon: CouponView | null, signedIn: boolean, locale: "en" | "hi" = "en") {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <CouponBox locale={locale} coupon={coupon} signedIn={signedIn} />
    </NextIntlClientProvider>,
  );
}

describe("CouponBox", () => {
  it("shows the toggle and no applied text when there is no coupon", () => {
    const html = render(null, true);
    expect(html).toContain("Have a coupon code?");
    expect(html).not.toContain("Sign in to use a coupon code");
    expect(html).toContain('aria-live="polite"');
  });

  it("says the applied code and the saving, with a Remove button", () => {
    const html = render(base, true);
    expect(html).toContain("Coupon SAVE10 applied. You save");
    expect(html).toContain("123.45");
    expect(html).toContain("Remove");
    expect(html).not.toContain("Have a coupon code?");
  });

  it("explains a code that does not apply, with the minimum order when given", () => {
    const html = render(
      { ...base, applied: false, reason: "min_order", discountPaise: 0, minOrderPaise: 50000 },
      true,
    );
    expect(html).toContain("Add items worth at least");
    expect(html).toContain("500");
    expect(html).toContain("Remove");
  });

  it("uses the plain sentence when the server sent no minimum", () => {
    const html = render(
      { ...base, applied: false, reason: "min_order", discountPaise: 0, minOrderPaise: null },
      true,
    );
    expect(html).toContain("below the minimum");
  });

  it("does not say whether a refused code exists", () => {
    const html = render({ ...base, applied: false, reason: "invalid", discountPaise: 0 }, true);
    expect(html).toContain("This code can&#x27;t be used.");
  });

  it("signed out: asks to sign in, still allows saving a code", () => {
    const html = render(null, false);
    expect(html).toContain("Sign in to use a coupon code");
    expect(html).toContain("Have a coupon code?");
  });

  it("signed out with a saved code: says it applies after sign in", () => {
    const html = render({ ...base, applied: false, reason: "sign_in", discountPaise: 0 }, false);
    expect(html).toContain("Code SAVE10 saved. It applies after you sign in.");
    expect(html).not.toContain("Sign in to use a coupon code");
  });

  it("an automatic offer is shown but cannot be removed", () => {
    const html = render({ ...base, auto: true }, true);
    expect(html).toContain("Offer SAVE10 applied");
    expect(html).not.toContain(">Remove<");
  });

  it("renders in Hindi", () => {
    const html = render(base, true, "hi");
    expect(html).toContain("कूपन SAVE10 लग गया");
  });
});
