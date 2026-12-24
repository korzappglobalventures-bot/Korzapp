import { fetchSellerProducts } from "../api";
import type { ProductsCursor } from "../schema";

/** At most this many pages of the shop's products are read to find names already in use (25 a page: 1,000 products). */
export const EXISTING_MAX_PAGES = 40;

export type ExistingTitles = { titles: Set<string>; complete: boolean };

/** The same spelling rule as the sheet check: case and spacing do not matter. */
export const titleKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The names of the products already in the shop (every status but deleted), read page by page through the same list
 * the Products screen uses. Importing the same sheet twice would otherwise make every product twice (MISSING.md 10).
 * `complete` is false when the shop has more products than were read.
 */
export async function fetchExistingTitles(signal?: AbortSignal): Promise<ExistingTitles> {
  const titles = new Set<string>();
  let after: ProductsCursor | null = null;
  for (let page = 0; page < EXISTING_MAX_PAGES; page++) {
    if (signal?.aborted) break;
    const res = await fetchSellerProducts(undefined, undefined, after);
    for (const p of res.items) titles.add(titleKey(p.title));
    if (!res.next) return { titles, complete: true };
    after = res.next;
  }
  return { titles, complete: false };
}

/** The product refs of the sheet whose name is already a product of the shop. */
export function alreadyInShop(
  rows: { ref: string; title: string }[],
  existing: Set<string>,
): Set<string> {
  const refs = new Set<string>();
  for (const r of rows) if (r.title && existing.has(titleKey(r.title))) refs.add(r.ref);
  return refs;
}
