// Shapes returned by api.search_products and api.search_suggest. The RPCs return jsonb, so
// api.ts validates every response into these types instead of casting.
import type { ProductSummary } from "../catalog/types";

export type FacetCategory = { id: string; slug: string; name: string; count: number };
export type FacetOrigin = { code: string; count: number };
/** A brand with the number of matching products (migration 0156). The list is empty while no product has a brand. */
export type FacetBrand = { name: string; count: number };

/** One choice of an attribute filter (migration 0283): the stored English value, its Hindi word (null when none) and the number of matching products. */
export type FacetChoice = { value: string; valueHi: string | null; count: number };
/** The attribute filters search offers: diet, gender and material. */
export type AttributeKey = "diet" | "gender" | "material";
export type AttributeFacets = Record<AttributeKey, FacetChoice[]>;

export type SearchFacets = {
  categories: FacetCategory[];
  origin: FacetOrigin[];
  brands: FacetBrand[];
  /** Empty lists on a server older than migration 0283. */
  attributes: AttributeFacets;
  /** Paise. Null when nothing matched. */
  price: { min: number; max: number } | null;
  inStock: { in: number; out: number };
};

export type SearchResult = {
  query: { raw: string; normalized: string };
  items: ProductSummary[];
  hasMore: boolean;
  nextCursor: string | null;
  facets: SearchFacets;
};

export type SuggestionKind = "query" | "category" | "product";
export type Suggestion = { text: string; kind: SuggestionKind };

/** api.search_help: what to offer when a first page found nothing (0140, C-140). */
export type SearchHelp = {
  /** Corrected queries that each find at least one live product (at most 3). */
  suggestions: string[];
  /** Set when the query finds products without the filters: `atLeast` = the count is a lower bound. */
  withoutFilters: { count: number; atLeast: boolean } | null;
  /** Top-level categories that hold products, for a "browse instead" row. */
  categories: { slug: string; name: string }[];
};

/** What the results page renders. `invalid` and `error` are never shown as "no results". */
export type SearchOutcome =
  { status: "ok"; result: SearchResult } | { status: "invalid" } | { status: "error" };
