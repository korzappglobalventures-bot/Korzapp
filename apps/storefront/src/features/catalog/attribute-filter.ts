import { parseAttributeValue } from "../search/params";
import type { AttributeKey } from "../search/types";

// Pure helpers for the diet, gender and material filters on category and shop pages (migration 0285). No server-only or React imports, so
// unit tests can load them. The URL is the single source of truth: /c/{slug}?diet=Vegetarian&page=2 (shareable, works without JavaScript).

export const ATTRIBUTE_KEYS = [
  "diet",
  "gender",
  "material",
] as const satisfies readonly AttributeKey[];
export type AttributeFilters = Partial<Record<AttributeKey, string>>;

type Raw = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

/** The three filters from the URL's search params; an empty or malformed value is dropped. */
export function parseAttributeFilters(sp: Raw): AttributeFilters {
  const out: AttributeFilters = {};
  for (const key of ATTRIBUTE_KEYS) {
    const v = parseAttributeValue(first(sp[key]));
    if (v) out[key] = v;
  }
  return out;
}

export const hasAttributeFilters = (f: AttributeFilters): boolean =>
  ATTRIBUTE_KEYS.some((k) => Boolean(f[k]));

/** `href` with the chosen filters added to its query string (kept when the visitor changes page or sort). */
export function withAttributeParams(href: string, f: AttributeFilters): string {
  const add = ATTRIBUTE_KEYS.filter((k) => f[k]).map(
    (k) => `${k}=${encodeURIComponent(f[k] as string)}`,
  );
  if (add.length === 0) return href;
  return `${href}${href.includes("?") ? "&" : "?"}${add.join("&")}`;
}
