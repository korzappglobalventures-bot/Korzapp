import { describe, expect, it } from "vitest";
import { parseLineCards, skuIdsOf } from "./line-cards";

describe("parseLineCards", () => {
  it("reads a full row", () => {
    const m = parseLineCards([
      {
        sku_id: "s1",
        seller_id: "v1",
        seller_name: "Clc Shop",
        seller_slug: "clc-shop",
        product_slug: "clc-1",
        image: { path: "product-media/x.webp", alt: "Main" },
      },
    ]);
    expect(m.get("s1")).toEqual({
      skuId: "s1",
      sellerId: "v1",
      sellerName: "Clc Shop",
      sellerSlug: "clc-shop",
      productSlug: "clc-1",
      imagePath: "product-media/x.webp",
      imageAlt: "Main",
    });
  });

  it("keeps nulls as nulls (no link, no photo) and drops malformed rows", () => {
    const m = parseLineCards([
      {
        sku_id: "s2",
        seller_id: "v1",
        seller_name: "A",
        seller_slug: null,
        product_slug: null,
        image: null,
      },
      { sku_id: "", seller_id: "v1" },
      { seller_id: "v1" },
      "nonsense",
      null,
    ]);
    expect([...m.keys()]).toEqual(["s2"]);
    expect(m.get("s2")).toMatchObject({
      sellerSlug: null,
      productSlug: null,
      imagePath: null,
      imageAlt: null,
    });
  });

  it("answers an empty map for anything that is not an array (a failed or missing function)", () => {
    expect(parseLineCards(null).size).toBe(0);
    expect(parseLineCards({ error: "x" }).size).toBe(0);
  });
});

describe("skuIdsOf", () => {
  it("dedupes and caps at 100", () => {
    expect(skuIdsOf([{ skuId: "a" }, { skuId: "a" }, { skuId: "b" }])).toEqual(["a", "b"]);
    expect(skuIdsOf(Array.from({ length: 150 }, (_, i) => ({ skuId: String(i) }))).length).toBe(
      100,
    );
  });
});
