import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { searchProducts } = vi.hoisted(() => ({ searchProducts: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./api", () => ({ searchProducts, searchHelp: vi.fn() }));
vi.mock("./pincode-server", () => ({ readPincode: vi.fn(async () => null) }));
vi.mock("./card-delivery", () => ({ getCardDelivery: vi.fn() }));
vi.mock("../home/browse-categories", () => ({ BrowseCategories: () => null }));
vi.mock("../catalog/rated-product-list", () => ({ RatedProductList: () => null }));
import { emptyState } from "./params";
import { ResultsView } from "./results-view";

const render = async (q: string, locale: "en" | "hi" = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["search"])}>
      {await ResultsView({ state: emptyState(q), locale })}
    </NextIntlClientProvider>,
  );

describe("ResultsView with a one-letter query", () => {
  it("answers with a hint and never reads the database", async () => {
    const out = await render("a");
    expect(out).toContain("Type a little more");
    expect(searchProducts).not.toHaveBeenCalled();
  });
  it("speaks Hindi", async () => {
    expect(await render("a", "hi")).toContain("थोड़ा और लिखें");
  });
});
