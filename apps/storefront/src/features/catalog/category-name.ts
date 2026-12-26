import type { Category } from "./types";

/**
 * The category name a visitor reads: the Hindi name staff set (migration 0250) when the page is in Hindi and one exists,
 * otherwise the English name. Pure and tiny on purpose: pages call it right after the cached category read.
 */
export function localiseCategories(categories: Category[], locale: string): Category[] {
  if (locale !== "hi") return categories;
  return categories.map((c) => (c.nameHi ? { ...c, name: c.nameHi } : c));
}
