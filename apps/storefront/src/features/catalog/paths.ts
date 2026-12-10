import type { Locale } from "@korza/i18n";

/** English is unprefixed, Hindi lives under /hi (see the rewrites in next.config.ts). */
export function localePath(locale: Locale, path: string): string {
  if (locale === "en") return path;
  return path === "/" ? "/hi" : `/hi${path}`;
}

export const categoryPath = (locale: Locale, slug: string, page = 1) =>
  localePath(locale, `/c/${encodeURIComponent(slug)}${page > 1 ? `?page=${page}` : ""}`);

export const productPath = (locale: Locale, slug: string) =>
  localePath(locale, `/p/${encodeURIComponent(slug)}`);

export const PAGE_SIZE = 24;

/** `?page=` as a safe positive integer; anything odd means page 1. */
export function parsePage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = raw !== undefined && /^\d{1,5}$/.test(raw) ? Number(raw) : 1;
  return n >= 1 ? n : 1;
}
