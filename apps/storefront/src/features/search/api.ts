import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { arr, bool, CatalogError, num, optStr, parseProductItem, rec, str } from "../catalog/api";
import { toRpcArgs, type SearchState } from "./params";
import type {
  AttributeFacets,
  FacetCategory,
  FacetChoice,
  SearchHelp,
  SearchFacets,
  SearchOutcome,
  SearchResult,
  Suggestion,
  SuggestionKind,
} from "./types";
import { unstable_rethrow } from "next/navigation";

// Public search reads (api.search_products, api.search_suggest). Anonymous and shared between
// visitors like the catalogue reads. An RPC failure is NEVER turned into an empty result
// (docs/DESIGN.md 3.3): `invalid_input` and `not_found` become the "invalid" outcome, any other
// error becomes the "error" outcome, and only a successful call with zero items is "no results".

function parseFacets(v: unknown): SearchFacets {
  const o = rec(v, "facets");
  const categories: FacetCategory[] = arr(o["categories"], "facets.categories").map((raw) => {
    const c = rec(raw, "facet category");
    return {
      id: str(c["id"], "facet.id"),
      slug: str(c["slug"], "facet.slug"),
      name: str(c["name"], "facet.name"),
      count: num(c["count"], "facet.count"),
    };
  });
  const origin = arr(o["origin"], "facets.origin").map((raw) => {
    const c = rec(raw, "facet origin");
    return { code: str(c["code"], "origin.code"), count: num(c["count"], "origin.count") };
  });
  // `brands` arrived with migration 0156; a response without it is read as no brands.
  const brands = (o["brands"] == null ? [] : arr(o["brands"], "facets.brands")).map((raw) => {
    const c = rec(raw, "facet brand");
    return { name: str(c["name"], "brand.name"), count: num(c["count"], "brand.count") };
  });
  // `attributes` arrived with migration 0283; a response without it is read as no choices.
  const choices = (raw: unknown, what: string): FacetChoice[] =>
    raw == null
      ? []
      : arr(raw, what).map((x) => {
          const c = rec(x, what);
          const hi = c["value_hi"];
          return {
            value: str(c["value"], `${what}.value`),
            valueHi: typeof hi === "string" && hi.trim() !== "" ? hi : null,
            count: num(c["count"], `${what}.count`),
          };
        });
  const attrs = o["attributes"] == null ? {} : rec(o["attributes"], "facets.attributes");
  const attributes: AttributeFacets = {
    diet: choices(attrs["diet"], "facets.attributes.diet"),
    gender: choices(attrs["gender"], "facets.attributes.gender"),
    material: choices(attrs["material"], "facets.attributes.material"),
  };
  let price: SearchFacets["price"] = null;
  if (o["price"] != null) {
    const p = rec(o["price"], "facets.price");
    // {min, max} may both be null when nothing matched.
    if (p["min"] != null && p["max"] != null) {
      price = { min: num(p["min"], "price.min"), max: num(p["max"], "price.max") };
    }
  }
  const stock = rec(o["in_stock"], "facets.in_stock");
  return {
    categories,
    origin,
    brands,
    attributes,
    price,
    inStock: { in: num(stock["in"], "in_stock.in"), out: num(stock["out"], "in_stock.out") },
  };
}

function parseSearchResult(data: unknown): SearchResult {
  const o = rec(data, "search response");
  const q = rec(o["query"], "query");
  const hasMore = bool(o["has_more"], "has_more");
  const nextCursor = optStr(o["next_cursor"], "next_cursor");
  if (hasMore && !nextCursor) throw new CatalogError("has_more without next_cursor");
  return {
    query: {
      raw: str(q["raw"], "query.raw"),
      normalized: str(q["normalized"], "query.normalized"),
    },
    items: arr(o["items"], "items").map(parseProductItem),
    hasMore,
    nextCursor,
    facets: parseFacets(o["facets"]),
  };
}

type RpcArgs = ReturnType<typeof toRpcArgs>;

/** Result of one search call; `invalid` is a normal, cacheable answer. Other errors throw. */
async function fetchSearch(args: RpcArgs): Promise<SearchResult | "invalid"> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", "search");

  const { data, error } = await createAnonClient().schema("api").rpc("search_products", args);
  if (error) {
    if (error.message === "invalid_input" || error.message === "not_found") return "invalid";
    throw new CatalogError(`search_products failed: ${error.message}`);
  }
  return parseSearchResult(data);
}

/** Never throws: callers must look at `status` before deciding what to show. */
export async function searchProducts(
  state: SearchState,
  pincode: string | null = null,
): Promise<SearchOutcome> {
  try {
    const out = await fetchSearch(toRpcArgs(state, pincode));
    return out === "invalid" ? { status: "invalid" } : { status: "ok", result: out };
  } catch (e) {
    // Next.js aborts a cached read when a prerender ends; that is not a failure to log or to show.
    unstable_rethrow(e);
    console.error("search failed", e instanceof Error ? e.message : e);
    return { status: "error" };
  }
}

const KINDS: readonly SuggestionKind[] = ["query", "category", "product"];

/** Autocomplete suggestions. Empty for an invalid prefix; THROWS on any other failure. */
export async function suggest(prefix: string): Promise<Suggestion[]> {
  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("search_suggest", { p_prefix: prefix, p_limit: 8 });
  if (error) {
    if (error.message === "invalid_input") return [];
    throw new CatalogError(`search_suggest failed: ${error.message}`);
  }
  const items = arr(rec(data, "suggest response")["suggestions"], "suggestions");
  return items.map((raw) => {
    const s = rec(raw, "suggestion");
    const kind = str(s["kind"], "suggestion.kind");
    return {
      text: str(s["text"], "suggestion.text"),
      kind: (KINDS as readonly string[]).includes(kind) ? (kind as SuggestionKind) : "query",
    };
  });
}

function parseSearchHelp(data: unknown): SearchHelp {
  const o = rec(data, "search_help response");
  const wf = o["without_filters"];
  let withoutFilters: SearchHelp["withoutFilters"] = null;
  if (wf != null) {
    const w = rec(wf, "without_filters");
    withoutFilters = {
      count: num(w["count"], "without_filters.count"),
      atLeast: bool(w["at_least"], "without_filters.at_least"),
    };
  }
  return {
    suggestions: arr(o["suggestions"], "suggestions").map((raw) =>
      str(rec(raw, "suggestion")["text"], "suggestion.text"),
    ),
    withoutFilters,
    categories: arr(o["categories"], "categories").map((raw) => {
      const c = rec(raw, "category");
      return { slug: str(c["slug"], "category.slug"), name: str(c["name"], "category.name") };
    }),
  };
}

async function fetchSearchHelp(
  q: string,
  filters: Record<string, unknown>,
): Promise<SearchHelp | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", "search");

  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("search_help", { p_query: q, p_filters: filters });
  if (error) {
    if (error.message === "invalid_input") return null;
    throw new CatalogError(`search_help failed: ${error.message}`);
  }
  return parseSearchHelp(data);
}

/**
 * Help for a search that found nothing (spelling, "without your filters", categories). It is an extra, never the
 * answer: a failure returns null and the page keeps its plain "no products found" state (it is not shown as an
 * error, because the search itself succeeded).
 */
export async function searchHelp(
  state: SearchState,
  pincode: string | null = null,
): Promise<SearchHelp | null> {
  try {
    return await fetchSearchHelp(state.q, toRpcArgs(state, pincode).p_filters);
  } catch (e) {
    // Next.js aborts a cached read when a prerender ends; that is not a failure to log or to show.
    unstable_rethrow(e);
    console.error("search help failed", e instanceof Error ? e.message : e);
    return null;
  }
}
