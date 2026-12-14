import { describe, expect, it } from "vitest";
import { parseRecentlyViewed, RecentlyViewedShapeError } from "./parse";

const item = {
  product_id: "p1",
  viewed_at: "2026-12-14T10:00:00Z",
  listing_id: "l1",
  slug: "brass-diya",
  title: "Brass Diya",
  price_paise: 40000,
  mrp_paise: 50000,
  in_stock: true,
  image: { path: "a/b.jpg", alt: null },
  category: { id: "c1", slug: "decor", name: "Decor" },
  seller: { id: "s1", display_name: "Test Shop", slug: "test-shop" },
};

describe("parseRecentlyViewed", () => {
  it("maps an item to the card shape", () => {
    const [p] = parseRecentlyViewed({ items: [item] });
    expect(p).toMatchObject({
      productId: "p1",
      listingId: "l1",
      pricePaise: 40000,
      inStock: true,
      image: { path: "a/b.jpg", alt: null },
      seller: { displayName: "Test Shop" },
    });
  });
  it("accepts a product without an image", () => {
    expect(parseRecentlyViewed({ items: [{ ...item, image: null }] })[0]?.image).toBeNull();
  });
  it("returns an empty list for no history (the rail then renders nothing)", () => {
    expect(parseRecentlyViewed({ items: [] })).toEqual([]);
  });
  it("throws on a shape it does not know", () => {
    expect(() => parseRecentlyViewed({})).toThrow(RecentlyViewedShapeError);
    expect(() => parseRecentlyViewed({ items: [{ ...item, price_paise: "40000" }] })).toThrow(
      RecentlyViewedShapeError,
    );
    expect(() => parseRecentlyViewed(null)).toThrow(RecentlyViewedShapeError);
  });
});
