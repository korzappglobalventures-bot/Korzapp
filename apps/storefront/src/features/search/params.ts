import type { Locale } from "@korza/i18n";
import { localePath } from "../catalog/paths";

// Pure helpers for the search URL. No server-only or React imports so unit tests can load them.
// The URL is the single source of truth for a search (shareable, back-button safe):
//   /search?q=diya&category=pooja&min=100&max=900&origin=IN&stock=1&sort=price_asc&after=C2&trail=C1
// Prices live in the URL as rupees (what the shopper typed); the RPC gets integer paise.

export const SORTS = ["relevance", "price_asc", "price_desc", "newest", "rating"] as const;
export type SortKey = (typeof SORTS)[number];

/** "N stars and up" thresholds, best first. A product with no published review never matches one (migration 0124). */
export const RATING_STEPS = [4, 3, 2, 1] as const;
export type RatingStep = (typeof RATING_STEPS)[number];

export const SEARCH_PAGE_SIZE = 24;
export const MAX_QUERY_LENGTH = 100;
/** Longest brand name the RPC accepts (migration 0156). */
export const MAX_BRAND_LENGTH = 100;
/** Longest diet, gender or material value the RPC accepts (migration 0283). */
export const MAX_ATTRIBUTE_LENGTH = 60;
/** Minimum characters before the autocomplete asks for suggestions. */
export const MIN_SUGGEST_LENGTH = 2;
/**
 * A one-letter search is not run: it matches nearly everything, and on a cold cache the read ran past the page timeout
 * (owner decision 17). The same two-character floor as the suggest box. An empty query is not "too short": it has its own prompt.
 */
export function isQueryTooShort(q: string): boolean {
  const n = Array.from(q).length;
  return n > 0 && n < MIN_SUGGEST_LENGTH;
}
const MAX_CURSOR_LENGTH = 512;
const MAX_TRAIL = 40;
const MAX_PAISE = 99_999_999_999; // 9 digits of rupees; far above any real price, stops overflow

export type SearchState = {
  q: string;
  category: string | null;
  minPaise: number | null;
  maxPaise: number | null;
  origin: string | null;
  /** A brand name taken from the brand facet (compared without case by the RPC). Null = any brand. */
  brand: string | null;
  /** A choice taken from the diet, gender or material facet: the stored English value (compared without case by the RPC). Null = any. */
  diet: string | null;
  gender: string | null;
  material: string | null;
  inStockOnly: boolean;
  /** Only products whose published-review average, as shown on the card, is at least this. Null = no rating filter. */
  minRating: RatingStep | null;
  /** Only products whose shop can deliver to the visitor's pincode (needs a pincode; ignored without one). */
  deliverable: boolean;
  sort: SortKey;
  /** Cursor that fetches the page being shown; null on the first page. */
  after: string | null;
  /** Cursors of the pages before this one (excluding the first page), oldest first. */
  trail: string[];
};

export type RawParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

/** Trim, collapse whitespace, cap the length (by code point, so Devanagari never splits). */
export function normalizeQuery(value: string | undefined): string {
  const collapsed = (value ?? "").replace(/\s+/g, " ").trim();
  const chars = Array.from(collapsed);
  return chars.length > MAX_QUERY_LENGTH
    ? chars.slice(0, MAX_QUERY_LENGTH).join("").trim()
    : collapsed;
}

/** "199", "199.5", "1,999.00" -> integer paise. Anything else (empty, negative, letters) -> null. */
export function rupeesToPaise(input: string | undefined): number | null {
  if (input === undefined) return null;
  const s = input.replace(/[,\s]/g, "");
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return paise <= MAX_PAISE ? paise : null;
}

/** Integer paise -> the plain rupee string used in the URL and the price inputs ("199", "199.50"). */
export function paiseToRupees(paise: number): string {
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0")}`;
}

/** A brand name from the URL: control characters dropped, whitespace collapsed, cut to the RPC limit (by code point). */
export function parseBrand(value: string | undefined): string | null {
  if (value === undefined) return null;
  const cleaned = value
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  return Array.from(cleaned).slice(0, MAX_BRAND_LENGTH).join("").trim() || null;
}

/** A diet, gender or material value from the URL: same cleaning as a brand, cut to the RPC limit for these filters. */
export function parseAttributeValue(value: string | undefined): string | null {
  if (value === undefined) return null;
  const cleaned = value
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  return Array.from(cleaned).slice(0, MAX_ATTRIBUTE_LENGTH).join("").trim() || null;
}

function parseCursor(value: string | undefined): string | null {
  if (value === undefined) return null;
  // Opaque to us, but it ends up in a URL and a jsonb argument: bound it and drop control chars.
  if (value.length === 0 || value.length > MAX_CURSOR_LENGTH) return null;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f\s]/.test(value)) return null;
  return value;
}

export function encodeTrail(trail: readonly string[]): string {
  return trail.map((c) => encodeURIComponent(c)).join(",");
}

export function decodeTrail(value: string | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const part of value.split(",").slice(0, MAX_TRAIL)) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return []; // a mangled trail is dropped whole; Previous then goes to the first page
    }
    const cursor = parseCursor(decoded);
    if (cursor === null) return [];
    out.push(cursor);
  }
  return out;
}

function parseRating(value: string | undefined): RatingStep | null {
  const n = Number(value);
  return (RATING_STEPS as readonly number[]).includes(n) && /^\d$/.test(value ?? "")
    ? (n as RatingStep)
    : null;
}

/** Reads the URL's search params into a safe state. Unknown or malformed values fall back to defaults. */
export function parseSearchParams(sp: RawParams): SearchState {
  const category = first(sp["category"]);
  const origin = first(sp["origin"]);
  const sort = first(sp["sort"]);
  let minPaise = rupeesToPaise(first(sp["min"]));
  let maxPaise = rupeesToPaise(first(sp["max"]));
  if (minPaise !== null && maxPaise !== null && minPaise > maxPaise) {
    [minPaise, maxPaise] = [maxPaise, minPaise];
  }
  const after = parseCursor(first(sp["after"]));
  return {
    q: normalizeQuery(first(sp["q"])),
    category: category && /^[A-Za-z0-9_-]{1,80}$/.test(category) ? category : null,
    minPaise,
    maxPaise,
    origin: origin && /^[A-Za-z]{2}$/.test(origin) ? origin.toUpperCase() : null,
    brand: parseBrand(first(sp["brand"])),
    diet: parseAttributeValue(first(sp["diet"])),
    gender: parseAttributeValue(first(sp["gender"])),
    material: parseAttributeValue(first(sp["material"])),
    inStockOnly: first(sp["stock"]) === "1",
    minRating: parseRating(first(sp["rating"])),
    deliverable: first(sp["deliver"]) === "1",
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as SortKey) : "relevance",
    after,
    // A trail without a current cursor makes no sense (nothing to go "back" from).
    trail: after ? decodeTrail(first(sp["trail"])) : [],
  };
}

export function activeFilterCount(s: SearchState): number {
  return (
    (s.category ? 1 : 0) +
    (s.minPaise !== null || s.maxPaise !== null ? 1 : 0) +
    (s.origin ? 1 : 0) +
    (s.brand ? 1 : 0) +
    (s.diet ? 1 : 0) +
    (s.gender ? 1 : 0) +
    (s.material ? 1 : 0) +
    (s.inStockOnly ? 1 : 0) +
    (s.minRating !== null ? 1 : 0) +
    (s.deliverable ? 1 : 0)
  );
}

/** Canonical query string for a state (defaults omitted). Paging params only when set. */
export function toSearchParams(s: SearchState): URLSearchParams {
  const p = new URLSearchParams();
  if (s.q) p.set("q", s.q);
  if (s.category) p.set("category", s.category);
  if (s.minPaise !== null) p.set("min", paiseToRupees(s.minPaise));
  if (s.maxPaise !== null) p.set("max", paiseToRupees(s.maxPaise));
  if (s.origin) p.set("origin", s.origin);
  if (s.brand) p.set("brand", s.brand);
  if (s.diet) p.set("diet", s.diet);
  if (s.gender) p.set("gender", s.gender);
  if (s.material) p.set("material", s.material);
  if (s.inStockOnly) p.set("stock", "1");
  if (s.minRating !== null) p.set("rating", String(s.minRating));
  if (s.deliverable) p.set("deliver", "1");
  if (s.sort !== "relevance") p.set("sort", s.sort);
  if (s.after) p.set("after", s.after);
  if (s.after && s.trail.length > 0) p.set("trail", encodeTrail(s.trail));
  return p;
}

export function emptyState(q = ""): SearchState {
  return {
    q,
    category: null,
    minPaise: null,
    maxPaise: null,
    origin: null,
    brand: null,
    diet: null,
    gender: null,
    material: null,
    inStockOnly: false,
    minRating: null,
    deliverable: false,
    sort: "relevance",
    after: null,
    trail: [],
  };
}

export function searchHref(locale: Locale, s: Partial<SearchState> & { q: string }): string {
  const qs = toSearchParams({ ...emptyState(), ...s }).toString();
  return localePath(locale, `/search${qs ? `?${qs}` : ""}`);
}

/**
 * The results page for the URL's params with the query (and paging) removed: what the header box goes back to when the visitor
 * empties it. The other params stay, so typing a new query brings the same filters back.
 */
export function clearedQueryHref(
  locale: Locale,
  params: { get(name: string): string | null },
): string {
  const raw: Record<string, string> = {};
  for (const key of [
    "category",
    "min",
    "max",
    "origin",
    "brand",
    "diet",
    "gender",
    "material",
    "stock",
    "rating",
    "deliver",
    "sort",
  ]) {
    const v = params.get(key);
    if (v !== null) raw[key] = v;
  }
  const state = parseSearchParams(raw);
  return searchHref(locale, { ...state, q: "", after: null, trail: [] });
}

/** The same search with every filter removed (query and sort kept, back on the first page). */
export function clearedFilters(s: SearchState): SearchState {
  return { ...emptyState(s.q), sort: s.sort };
}

/** The search a "did you mean" link opens: the suggested text, the same sort, no filters, first page. */
export function suggestionState(s: SearchState, text: string): SearchState {
  return { ...clearedFilters(s), q: text };
}

/** 1-based page number of the page the state points at. */
export function pageNumber(s: SearchState): number {
  return s.after ? s.trail.length + 2 : 1;
}

/** State of the page after this one, given the `next_cursor` the RPC returned. */
export function nextPageState(s: SearchState, nextCursor: string): SearchState {
  const trail = s.after ? [...s.trail, s.after].slice(-MAX_TRAIL) : [];
  return { ...s, after: nextCursor, trail };
}

/** State of the page before this one, or null on the first page. */
export function previousPageState(s: SearchState): SearchState | null {
  if (!s.after) return null;
  if (s.trail.length === 0) return { ...s, after: null, trail: [] };
  const after = s.trail[s.trail.length - 1] ?? null;
  return { ...s, after, trail: s.trail.slice(0, -1) };
}

/**
 * Arguments for api.search_products. The pincode is sent ONLY with the "deliverable" filter on (it is not a search
 * term and is never logged); without a pincode the filter is not sent at all.
 */
export function toRpcArgs(s: SearchState, pincode: string | null = null) {
  const filters: Record<string, unknown> = {};
  if (s.category) filters["category_slug"] = s.category;
  if (s.minPaise !== null) filters["price_min_paise"] = s.minPaise;
  if (s.maxPaise !== null) filters["price_max_paise"] = s.maxPaise;
  if (s.origin) filters["origin_country"] = s.origin;
  if (s.brand) filters["brand"] = s.brand;
  if (s.diet) filters["diet"] = s.diet;
  if (s.gender) filters["gender"] = s.gender;
  if (s.material) filters["material"] = s.material;
  if (s.inStockOnly) filters["in_stock_only"] = true;
  if (s.minRating !== null) filters["min_rating"] = s.minRating;
  const deliverable = s.deliverable && pincode !== null;
  if (deliverable) filters["deliverable_only"] = true;
  return {
    p_query: s.q,
    p_filters: filters,
    p_sort: s.sort,
    p_limit: SEARCH_PAGE_SIZE,
    p_pincode: deliverable ? pincode : null,
    p_after: s.after,
  };
}
