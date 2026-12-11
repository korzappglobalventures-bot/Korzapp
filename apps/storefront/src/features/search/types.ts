// Shapes returned by api.search_products and api.search_suggest. The RPCs return jsonb, so
// api.ts validates every response into these types instead of casting.
import type { ProductSummary } from "../catalog/types";

export type FacetCategory = { id: string; slug: string; name: string; count: number };
export type FacetOrigin = { code: string; count: number };

export type SearchFacets = {
  categories: FacetCategory[];
  origin: FacetOrigin[];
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

/** What the results page renders. `invalid` and `error` are never shown as "no results". */
export type SearchOutcome =
  { status: "ok"; result: SearchResult } | { status: "invalid" } | { status: "error" };
