import type { Locale } from "@korza/i18n";
import { CategoryTile, CategoryTiles, SectionHeader } from "@korza/ui";
import { getCategories } from "../catalog/api";
import { localiseCategories } from "../catalog/category-name";
import { categoryPath } from "../catalog/paths";
import { categoryIcon } from "./category-icon";

/**
 * Top-level category tiles as a way out of an empty page (no search words, no results, an empty category). The category read
 * is `use cache` and shared with the home page. A failed read renders nothing: this block is an extra, never the main answer.
 */
export async function BrowseCategories({
  locale,
  heading,
  exclude,
  headingId,
}: {
  locale: Locale;
  heading: string;
  /** A category slug to leave out (the empty category the visitor is on). */
  exclude?: string;
  headingId: string;
}) {
  let tiles: { id: string; slug: string; name: string }[];
  try {
    tiles = localiseCategories(await getCategories(), locale).filter(
      (c) => c.depth === 1 && c.slug !== exclude,
    );
  } catch {
    return null;
  }
  if (tiles.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <SectionHeader id={headingId} title={heading} />
      <CategoryTiles>
        {tiles.map((c) => {
          const Icon = categoryIcon(c.slug, c.name);
          return (
            <CategoryTile
              key={c.id}
              href={categoryPath(locale, c.slug)}
              label={c.name}
              icon={<Icon />}
            />
          );
        })}
      </CategoryTiles>
    </section>
  );
}
