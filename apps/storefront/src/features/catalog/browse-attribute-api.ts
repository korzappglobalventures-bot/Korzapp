import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { createAnonClient } from "../../lib/supabase/anon";
import type { AttributeFacets, FacetChoice } from "../search/types";
import { arr, CatalogError, num, parseProductItem, rec, str } from "./api";
import type { AttributeFilters } from "./attribute-filter";
import type { ProductSummary } from "./types";

// api.browse_attribute_filter (migration 0285): the cards AND the diet, gender and material choices of one category or one shop, with the
// chosen filters applied. Used only when a visitor has picked a choice, and (with a one-card page) to learn which choices exist.

export type BrowseSort = "newest" | "price_asc" | "price_desc";
export type BrowsePage = {
  total: number;
  offset: number;
  items: ProductSummary[];
  facets: AttributeFacets;
};

function parseChoices(raw: unknown, what: string): FacetChoice[] {
  return arr(raw, what).map((x) => {
    const c = rec(x, what);
    const hi = c["value_hi"];
    return {
      value: str(c["value"], `${what}.value`),
      valueHi: typeof hi === "string" && hi.trim() !== "" ? hi : null,
      count: num(c["count"], `${what}.count`),
    };
  });
}

function parseBrowse(data: unknown): BrowsePage {
  const o = rec(data, "browse response");
  const f = rec(o["facets"], "facets");
  return {
    total: num(o["total"], "total"),
    offset: num(o["offset"], "offset"),
    items: arr(o["items"], "items").map(parseProductItem),
    facets: {
      diet: parseChoices(f["diet"], "facets.diet"),
      gender: parseChoices(f["gender"], "facets.gender"),
      material: parseChoices(f["material"], "facets.material"),
    },
  };
}

type Opts = {
  categorySlug?: string;
  sellerSlug?: string;
  filters: AttributeFilters;
  sort: BrowseSort;
  limit: number;
  offset: number;
};

/** Null when the category or shop is unknown or hidden. Throws on any other failure. */
async function fetchBrowse(o: Opts): Promise<BrowsePage | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(
    "catalog",
    ...(o.categorySlug ? [`category:${o.categorySlug}`] : []),
    ...(o.sellerSlug ? [`shop:${o.sellerSlug}`] : []),
  );

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("browse_attribute_filter", {
      p_category_slug: o.categorySlug ?? null,
      p_seller_slug: o.sellerSlug ?? null,
      p_filters: o.filters,
      p_sort: o.sort,
      p_limit: o.limit,
      p_offset: o.offset,
    });
  if (error) {
    if (error.message === "not_found") return null;
    throw new CatalogError(`browse_attribute_filter failed: ${error.message}`);
  }
  return parseBrowse(data);
}

/**
 * The page of cards for a filtered category or shop. THROWS on failure (the page shows its error screen, never an empty list that looks like
 * "no products"); null means unknown category or shop.
 */
export const browseFiltered = (o: Opts): Promise<BrowsePage | null> => fetchBrowse(o);

/**
 * The choices to offer on an unfiltered page. The filter bar is an extra: any failure (including an older database without migration 0285)
 * means no bar, and the page works as before.
 */
export async function browseChoices(o: {
  categorySlug?: string;
  sellerSlug?: string;
}): Promise<AttributeFacets | null> {
  try {
    const page = await fetchBrowse({ ...o, filters: {}, sort: "newest", limit: 1, offset: 0 });
    return page?.facets ?? null;
  } catch (e) {
    unstable_rethrow(e);
    console.error("attribute choices failed", e instanceof Error ? e.message : e);
    return null;
  }
}
