import type { Locale } from "@korza/i18n";
import { ATTRIBUTE_KEYS, type AttributeFilters } from "../catalog/attribute-filter";
import { localePath } from "../catalog/paths";

// Pure helpers for the shop page (no server-only, no network): unit tested.

export const SHOP_SORTS = ["newest", "price_asc", "price_desc"] as const;
export type ShopSort = (typeof SHOP_SORTS)[number];

/** Same shape as parties.seller.slug (0006). A slug that fails this is a 404 without a database call. */
export const SHOP_SLUG_RE = /^[a-z0-9-]{3,60}$/;
export const isShopSlug = (v: string) => SHOP_SLUG_RE.test(v);

/** The keyset cursor api.list_shop_products hands out: '{sort key}:{listing id}'. Anything else is dropped (page 1). */
const CURSOR_RE = /^-?[0-9]{1,18}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseShopSort(v: string | string[] | undefined): ShopSort {
  const raw = Array.isArray(v) ? v[0] : v;
  return (SHOP_SORTS as readonly string[]).includes(raw ?? "") ? (raw as ShopSort) : "newest";
}

export function parseShopCursor(v: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(v) ? v[0] : v;
  return raw !== undefined && CURSOR_RE.test(raw) ? raw : undefined;
}

/**
 * `/shop/{slug}` with an optional sort and cursor. English is unprefixed, Hindi under /hi. With diet, gender or material chosen (migration 0285)
 * the list is paged by `page` instead of a cursor, and the choices stay in every link.
 */
export function shopPath(
  locale: Locale,
  slug: string,
  opts: { sort?: ShopSort; after?: string; filters?: AttributeFilters; page?: number } = {},
): string {
  const q = new URLSearchParams();
  if (opts.sort && opts.sort !== "newest") q.set("sort", opts.sort);
  if (opts.after) q.set("after", opts.after);
  for (const key of ATTRIBUTE_KEYS) {
    const v = opts.filters?.[key];
    if (v) q.set(key, v);
  }
  if (opts.page && opts.page > 1) q.set("page", String(opts.page));
  const qs = q.toString();
  return localePath(locale, `/shop/${encodeURIComponent(slug)}${qs ? `?${qs}` : ""}`);
}

/** The seller's own description, trimmed to about 155 characters on a word boundary, for the meta description. */
export function trimDescription(text: string | null | undefined, max = 155): string | null {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, "")}…`;
}

/** "{shop name} - {city}"; the layout template adds " | Korza". Never says handmade or made locally (PRD line 119). */
export function shopTitle(name: string, city: string | null): string {
  return city ? `${name} - ${city}` : name;
}
