import type { Locale } from "@korza/i18n";
import type { ProductSummary } from "../catalog/types";
import { parseItem } from "../recently-viewed/parse";

// Validates api.get_home_content (migration 0092) into what the home page renders. No server-only import so a unit test can load
// it. A response that is not the documented shape throws; getHomeContent catches that and the page shows no CMS sections.

export class HomeContentShapeError extends Error {
  constructor(what: string) {
    super(`unexpected ${what}`);
    this.name = "HomeContentShapeError";
  }
}

export type HomeBanner = {
  id: string;
  imagePath: string;
  altEn: string;
  altHi: string | null;
  labelEn: string | null;
  labelHi: string | null;
  link: string;
};
export type HomeCollection = {
  id: string;
  kind: "curated" | "deals";
  titleEn: string;
  titleHi: string | null;
  items: ProductSummary[];
};
export type HomeContent = { banners: HomeBanner[]; collections: HomeCollection[] };

export const EMPTY_HOME: HomeContent = { banners: [], collections: [] };

type Json = Record<string, unknown>;
const rec = (v: unknown, what: string): Json => {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new HomeContentShapeError(what);
  return v as Json;
};
const str = (v: unknown, what: string): string => {
  if (typeof v !== "string") throw new HomeContentShapeError(what);
  return v;
};
const optStr = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const list = (v: unknown, what: string): unknown[] => {
  if (!Array.isArray(v)) throw new HomeContentShapeError(what);
  return v;
};

export function parseHomeContent(data: unknown): HomeContent {
  const o = rec(data, "home content");
  return {
    banners: list(o["banners"], "banners").map((raw) => {
      const b = rec(raw, "banner");
      return {
        id: str(b["id"], "banner.id"),
        imagePath: str(b["image_path"], "banner.image_path"),
        altEn: str(b["alt_en"], "banner.alt_en"),
        altHi: optStr(b["alt_hi"]),
        labelEn: optStr(b["label_en"]),
        labelHi: optStr(b["label_hi"]),
        link: str(b["link"], "banner.link"),
      };
    }),
    collections: list(o["collections"], "collections").flatMap((raw) => {
      const c = rec(raw, "collection");
      const items = list(c["items"], "collection.items").map(parseItem);
      if (items.length === 0) return [];
      return [
        {
          id: str(c["id"], "collection.id"),
          kind: c["kind"] === "deals" ? ("deals" as const) : ("curated" as const),
          titleEn: str(c["title_en"], "collection.title_en"),
          titleHi: optStr(c["title_hi"]),
          items,
        },
      ];
    }),
  };
}

/** Hindi text when the visitor reads Hindi and the editor wrote it, else the English. */
export const pick = (locale: Locale, en: string, hi: string | null): string =>
  locale === "hi" && hi ? hi : en;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A collection id in a URL is a uuid; anything else is a 404 without a read. */
export const isCollectionId = (id: string): boolean => UUID.test(id);

/** The page of one home collection ("See all" from its rail). English is unprefixed. */
export const collectionPath = (locale: Locale, id: string): string =>
  `${locale === "hi" ? "/hi" : ""}/collections/${encodeURIComponent(id)}`;

/** A home rail shows this many cards; a collection with more gets "See all" to its own page. */
export const HOME_RAIL_MAX = 8;

export type BannerHref = { href: string; external: boolean };

/**
 * Where a banner goes. The server only lets an editor save "/path" or "https://...". A path with a language prefix
 * (/en/... or /hi/...) is moved to the visitor's language; a path without one gets the visitor's language added.
 */
export function bannerHref(locale: Locale, link: string): BannerHref {
  if (link.startsWith("https://")) return { href: link, external: true };
  const m = /^\/(en|hi)(\/.*)?$/.exec(link);
  if (m) return { href: `/${locale}${m[2] ?? ""}`, external: false };
  return { href: link === "/" ? `/${locale}` : `/${locale}${link}`, external: false };
}
