import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BuyNowNote } from "./buy-now-note";

const html = (lineCount: number, locale: "en" | "hi" = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <BuyNowNote lineCount={lineCount} />
    </NextIntlClientProvider>,
  );

describe("BuyNowNote", () => {
  it("tells a customer with several items that Buy now keeps the others", () => {
    expect(html(3)).toContain("Buy now keeps the other items in your cart.");
  });
  it("is silent when the cart holds a single item", () => {
    expect(html(1)).toBe("");
  });
  it("speaks Hindi", () => {
    const out = html(2, "hi");
    expect(out).not.toBe("");
    expect(out).not.toContain("Buy now keeps");
  });
});
