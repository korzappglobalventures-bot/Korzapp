import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { AppliedFilters } from "./applied-filters";
import { FilterPanel, choiceName } from "./filter-panel";
import { emptyState } from "./params";
import { searchT } from "./search-t";
import type { SearchFacets } from "./types";

const facets = (over: Partial<SearchFacets["attributes"]> = {}): SearchFacets => ({
  categories: [],
  origin: [],
  brands: [],
  attributes: {
    diet: [
      { value: "Vegetarian", valueHi: "शाकाहारी", count: 12 },
      { value: "Non-vegetarian", valueHi: "मांसाहारी", count: 3 },
    ],
    gender: [{ value: "Women", valueHi: null, count: 5 }],
    material: [],
    ...over,
  },
  price: null,
  inStock: { in: 0, out: 0 },
});

const panel = (locale: "en" | "hi", state = emptyState("atta"), f = facets()) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["search"])}>
      <FilterPanel state={state} facets={f} locale={locale} t={searchT(locale)} />
    </NextIntlClientProvider>,
  );
const chips = (locale: "en" | "hi", state = emptyState("atta"), f = facets()) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["search"])}>
      <AppliedFilters state={state} facets={f} locale={locale} t={searchT(locale)} pincode={null} />
    </NextIntlClientProvider>,
  );

describe("choiceName", () => {
  it("uses the Hindi word only on the Hindi page and only when there is one", () => {
    const c = { value: "Vegetarian", valueHi: "शाकाहारी" };
    expect(choiceName(c, "hi")).toBe("शाकाहारी");
    expect(choiceName(c, "en")).toBe("Vegetarian");
    expect(choiceName({ value: "Women", valueHi: null }, "hi")).toBe("Women");
  });
});

describe("the attribute filters in the filter panel", () => {
  it("offers a select for each attribute that has choices, with counts", () => {
    const out = panel("en");
    expect(out).toContain('name="diet"');
    expect(out).toContain("Vegetarian (12)");
    expect(out).toContain("Non-vegetarian (3)");
    expect(out).toContain('name="gender"');
    expect(out).toContain("Women (5)");
    expect(out).toContain("Veg or non-veg");
  });
  it("leaves out an attribute with no choices and no selection", () => {
    expect(panel("en")).not.toContain('name="material"');
  });
  it("keeps a selected value on offer even when no product has it now", () => {
    const out = panel("en", { ...emptyState("atta"), material: "Brass" }, facets());
    expect(out).toContain('name="material"');
    expect(out).toContain('<option value="Brass"');
  });
  it("speaks Hindi: the Hindi word for a choice, the English value is what the form sends", () => {
    const out = panel("hi");
    expect(out).toContain("शाकाहारी: 12");
    expect(out).toContain('value="Vegetarian"');
    expect(out).toContain("शाकाहारी या मांसाहारी");
  });
});

describe("the attribute filters as chips", () => {
  it("shows a chip for each chosen attribute", () => {
    const out = chips("en", { ...emptyState("atta"), diet: "Vegetarian", gender: "Women" });
    expect(out).toContain("Vegetarian");
    expect(out).toContain("Women");
  });
  it("words the chip in Hindi when the facet knows the Hindi word", () => {
    expect(chips("hi", { ...emptyState("atta"), diet: "Vegetarian" })).toContain("शाकाहारी");
  });
  it("shows a value the facets no longer list as it is", () => {
    expect(chips("en", { ...emptyState("atta"), material: "Brass" }, facets())).toContain("Brass");
  });
  it("draws nothing when no filter is chosen", () => {
    expect(chips("en")).toBe("");
  });
});
