import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { bannerHref, EMPTY_HOME, HomeContentShapeError, parseHomeContent, pick } from "./parse";
import { HomeBanners, HomeCollections } from "./sections";

// The wishlist heart is a client component that pulls in server actions; it is not what these tests are about.
vi.mock("../wishlist/heart", () => ({ WishlistHeart: () => null }));

const card = {
  product_id: "p1",
  listing_id: "l1",
  slug: "brass-diya",
  title: "Brass Diya",
  price_paise: 40000,
  mrp_paise: 50000,
  in_stock: true,
  image: null,
  category: { id: "c1", slug: "decor", name: "Decor" },
  seller: { id: "s1", display_name: "Test Shop", slug: "test-shop" },
};
const banner = {
  id: "b1",
  image_path: "banners/00000000-0000-4000-8000-000000000001.webp",
  alt_en: "Diwali pots",
  alt_hi: "दीवाली के बर्तन",
  label_en: "Shop pots",
  label_hi: null,
  link: "/en/c/pots",
};

describe("parseHomeContent", () => {
  it("accepts the empty answer (nothing active): the page then shows no CMS sections", () => {
    expect(parseHomeContent({ banners: [], collections: [] })).toEqual(EMPTY_HOME);
  });
  it("maps banners and collections to the shape the page renders", () => {
    const out = parseHomeContent({
      banners: [banner],
      collections: [{ id: "k1", kind: "deals", title_en: "Deals", title_hi: null, items: [card] }],
    });
    expect(out.banners[0]).toMatchObject({
      id: "b1",
      altHi: "दीवाली के बर्तन",
      labelHi: null,
      link: "/en/c/pots",
    });
    expect(out.collections[0]).toMatchObject({ id: "k1", kind: "deals", titleEn: "Deals" });
    expect(out.collections[0]?.items[0]).toMatchObject({ productId: "p1", pricePaise: 40000 });
  });
  it("leaves out a collection with no products", () => {
    const out = parseHomeContent({
      banners: [],
      collections: [{ id: "k1", kind: "curated", title_en: "Empty", title_hi: null, items: [] }],
    });
    expect(out.collections).toEqual([]);
  });
  it("throws on a shape it does not know (getHomeContent then falls back to nothing)", () => {
    expect(() => parseHomeContent({})).toThrow(HomeContentShapeError);
    expect(() => parseHomeContent({ banners: [{ id: 1 }], collections: [] })).toThrow(
      HomeContentShapeError,
    );
  });
});

describe("pick", () => {
  it("uses Hindi only when the visitor reads Hindi and it was written", () => {
    expect(pick("hi", "Diwali", "दीवाली")).toBe("दीवाली");
    expect(pick("hi", "Diwali", null)).toBe("Diwali");
    expect(pick("en", "Diwali", "दीवाली")).toBe("Diwali");
  });
});

describe("bannerHref", () => {
  it("keeps an https link and marks it external", () => {
    expect(bannerHref("hi", "https://example.com/sale")).toEqual({
      href: "https://example.com/sale",
      external: true,
    });
  });
  it("moves an internal path to the visitor's language", () => {
    expect(bannerHref("hi", "/en/c/pots")).toEqual({ href: "/hi/c/pots", external: false });
    expect(bannerHref("en", "/hi")).toEqual({ href: "/en", external: false });
    expect(bannerHref("hi", "/c/pots")).toEqual({ href: "/hi/c/pots", external: false });
    expect(bannerHref("en", "/")).toEqual({ href: "/en", external: false });
  });
});

describe("home sections with nothing to show", () => {
  beforeAll(() => {
    process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://example.supabase.test";
    process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] = "test-key";
  });
  it("render no markup at all for zero banners and zero collections", () => {
    expect(renderToStaticMarkup(createElement(HomeBanners, { locale: "en", banners: [] }))).toBe(
      "",
    );
    expect(
      renderToStaticMarkup(createElement(HomeCollections, { locale: "en", collections: [] })),
    ).toBe("");
    expect(renderToStaticMarkup(createElement(HomeBanners, { locale: "hi", banners: [] }))).toBe(
      "",
    );
  });
  it("render a banner and a deals rail with the visitor's language", () => {
    const content = parseHomeContent({
      banners: [banner],
      collections: [
        { id: "k1", kind: "deals", title_en: "Deals", title_hi: "ऑफ़र वाले", items: [card] },
      ],
    });
    const b = renderToStaticMarkup(
      createElement(HomeBanners, { locale: "hi", banners: content.banners }),
    );
    expect(b).toContain("दीवाली के बर्तन");
    expect(b).toContain('href="/hi/c/pots"');
    expect(b).toContain(
      "https://example.supabase.test/storage/v1/object/public/cms-banners/banners/",
    );
    const c = renderToStaticMarkup(
      createElement(HomeCollections, { locale: "hi", collections: content.collections }),
    );
    expect(c).toContain("ऑफ़र वाले");
    expect(c).toContain("Brass Diya");
  });
});
