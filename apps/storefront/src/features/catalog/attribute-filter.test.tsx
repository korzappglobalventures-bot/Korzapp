import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { searchT } from "../search/search-t";
import type { AttributeFacets } from "../search/types";
import { shopPath } from "../shop/params";
import { AttributeFilterBar } from "./attribute-filter-bar";
import {
  hasAttributeFilters,
  parseAttributeFilters,
  withAttributeParams,
} from "./attribute-filter";

const facets = (over: Partial<AttributeFacets> = {}): AttributeFacets => ({
  diet: [
    { value: "Vegetarian", valueHi: "शाकाहारी", count: 12 },
    { value: "Non-vegetarian", valueHi: null, count: 3 },
  ],
  gender: [],
  material: [{ value: "Brass", valueHi: "पीतल", count: 4 }],
  ...over,
});

const bar = (
  locale: "en" | "hi",
  f: AttributeFacets | null,
  filters = {},
  hidden: Record<string, string> = {},
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["search"])}>
      <AttributeFilterBar
        locale={locale}
        t={searchT(locale)}
        action="/c/pooja"
        facets={f}
        filters={filters}
        hidden={hidden}
      />
    </NextIntlClientProvider>,
  );

describe("parseAttributeFilters", () => {
  it("reads the three keys and drops empty, control-character and over-long values", () => {
    expect(
      parseAttributeFilters({ diet: "Vegetarian", gender: "  ", material: ["Brass", "x"] }),
    ).toEqual({
      diet: "Vegetarian",
      material: "Brass",
    });
    expect(parseAttributeFilters({ diet: "a\u0000b" })).toEqual({ diet: "a b" });
    expect(parseAttributeFilters({ diet: "x".repeat(200) }).diet).toHaveLength(60);
    expect(parseAttributeFilters({ colour: "red" })).toEqual({});
  });
  it("knows when a filter is on", () => {
    expect(hasAttributeFilters({})).toBe(false);
    expect(hasAttributeFilters({ gender: "Women" })).toBe(true);
  });
});

describe("withAttributeParams", () => {
  it("adds the choices to a path with or without a query, encoded", () => {
    expect(withAttributeParams("/c/pooja", {})).toBe("/c/pooja");
    expect(withAttributeParams("/c/pooja", { diet: "Non-vegetarian" })).toBe(
      "/c/pooja?diet=Non-vegetarian",
    );
    expect(
      withAttributeParams("/c/pooja?page=2", { diet: "Contains egg", material: "Brass" }),
    ).toBe("/c/pooja?page=2&diet=Contains%20egg&material=Brass");
  });
});

describe("shopPath with filters and page", () => {
  it("keeps the choices and numbers the page, and stays as before without them", () => {
    expect(shopPath("en", "asha")).toBe("/shop/asha");
    expect(shopPath("en", "asha", { filters: { diet: "Vegetarian" } })).toBe(
      "/shop/asha?diet=Vegetarian",
    );
    expect(
      shopPath("hi", "asha", { sort: "price_asc", filters: { gender: "Women" }, page: 3 }),
    ).toBe("/hi/shop/asha?sort=price_asc&gender=Women&page=3");
    expect(shopPath("en", "asha", { page: 1 })).toBe("/shop/asha");
  });
});

describe("AttributeFilterBar", () => {
  it("offers a select for each attribute that has choices, with counts and the Hindi word on the Hindi page", () => {
    const en = bar("en", facets());
    expect(en).toContain('name="diet"');
    expect(en).toContain('name="material"');
    expect(en).not.toContain('name="gender"');
    expect(en).toContain("Vegetarian (12)");
    expect(en).not.toContain("Clear filters");
    const hi = bar("hi", facets());
    expect(hi).toContain("शाकाहारी: 12");
    expect(hi).toContain("Non-vegetarian: 3");
    expect(hi).toContain("पीतल: 4");
  });
  it("submits to the page's own path and keeps hidden params such as the shop's sort", () => {
    const html = bar("en", facets(), {}, { sort: "price_asc" });
    expect(html).toContain('action="/c/pooja"');
    expect(html).toContain('type="hidden" name="sort" value="price_asc"');
  });
  it("marks the chosen value, keeps one that is no longer offered, and shows Clear", () => {
    const html = bar("en", facets(), { diet: "Vegan" }, { sort: "price_desc" });
    expect(html).toContain('<option value="Vegan" selected="">Vegan</option>');
    expect(html).toContain("Clear filters");
    expect(html).toContain('href="/c/pooja?sort=price_desc"');
  });
  it("renders nothing without choices or a chosen value", () => {
    expect(bar("en", null)).toBe("");
    expect(bar("en", facets({ diet: [], material: [] }))).toBe("");
    expect(bar("en", facets({ diet: [], material: [] }), { gender: "Men" })).toContain(
      'name="gender"',
    );
  });
});
