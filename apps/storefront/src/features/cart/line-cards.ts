// Display data for cart lines from api.cart_line_cards (migration 0217, DBSCHEMA C-217): photo, product link and shop name.
// Pure (no server-only, no network) so it is unit tested. Anything that is not a well-formed row is dropped, never guessed:
// a missing card only means the line shows no photo and the shop keeps its "Shop n" heading.

export type RawLineCard = {
  skuId: string;
  sellerId: string;
  sellerName: string | null;
  /** Only when the shop page exists (seller approved). */
  sellerSlug: string | null;
  /** Only when the product page is public now. */
  productSlug: string | null;
  imagePath: string | null;
  imageAlt: string | null;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

export function parseLineCards(raw: unknown): Map<string, RawLineCard> {
  const out = new Map<string, RawLineCard>();
  if (!Array.isArray(raw)) return out;
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const o = row as Record<string, unknown>;
    const skuId = str(o["sku_id"]);
    const sellerId = str(o["seller_id"]);
    if (!skuId || !sellerId) continue;
    const image =
      o["image"] && typeof o["image"] === "object" ? (o["image"] as Record<string, unknown>) : null;
    out.set(skuId, {
      skuId,
      sellerId,
      sellerName: str(o["seller_name"]),
      sellerSlug: str(o["seller_slug"]),
      productSlug: str(o["product_slug"]),
      imagePath: image ? str(image["path"]) : null,
      imageAlt: image ? str(image["alt"]) : null,
    });
  }
  return out;
}

/** The distinct SKU ids of a cart, at most 100 (the RPC's limit; a cart holds far fewer). */
export function skuIdsOf(lines: readonly { skuId: string }[]): string[] {
  return [...new Set(lines.map((l) => l.skuId))].slice(0, 100);
}
