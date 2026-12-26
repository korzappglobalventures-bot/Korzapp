import { locales } from "@korza/i18n";
import type { MetadataRoute } from "next";
import { cacheLife } from "next/cache";
import { getCategories, getProducts } from "../features/catalog/api";
import { localePath } from "../features/catalog/paths";
import { absoluteUrl, sitemapAlternates } from "../lib/seo";

// Served at /sitemap.xml. Real, public routes only; every URL lists its en and hi alternates.
// Excluded on purpose: /account, /cart, /checkout, /orders, /pay, /login (private) and /search
// (noindex). Products and categories come from the live catalogue reads (cached, tagged
// `catalog`), so the sitemap follows the shop. Shop pages are listed for every seller that has a product in it. A failing read throws: serving a truncated sitemap
// would tell crawlers that products were removed.

const STATIC_PATHS = [
  "/",
  "/about",
  "/contact",
  "/how-we-rank",
  "/privacy",
  "/shipping",
  "/returns",
  "/terms",
  "/grievance",
  "/grievance/policy",
  "/help",
] as const;

// Hard stop so a runaway total can never loop forever: 400 pages x 24 = 9,600 products, x 2 languages
// = 19,200 URLs. The protocol allows 50,000 per file; when the catalogue nears that, split with
// generateSitemaps.
const MAX_PRODUCT_PAGES = 400;

// One entry per language version, each listing all alternates (Google wants the set repeated on
// every member). The two entries of a path share the same alternates.
function entries(
  path: string,
  extra: { priority: number; changeFrequency: "daily" | "weekly" | "monthly" },
): MetadataRoute.Sitemap {
  return locales.map((locale) => ({
    url: absoluteUrl(localePath(locale, path)),
    alternates: sitemapAlternates(path),
    ...extra,
  }));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheLife("hours");

  const categories = await getCategories();
  const items: MetadataRoute.Sitemap = [];

  for (const path of STATIC_PATHS) {
    items.push(
      ...entries(path, {
        priority: path === "/" ? 1 : 0.3,
        changeFrequency: path === "/" ? "daily" : "monthly",
      }),
    );
  }

  for (const c of categories) {
    items.push(
      ...entries(`/c/${encodeURIComponent(c.slug)}`, { priority: 0.7, changeFrequency: "daily" }),
    );
  }

  const seen = new Set<string>();
  // Shop pages: slugs come from the sellers of the products listed below, so a shop with nothing for
  // sale (noindex) is never listed and no extra database read is needed.
  const shops = new Set<string>();
  for (let page = 1; page <= MAX_PRODUCT_PAGES; page++) {
    const res = await getProducts({ page });
    if (!res || res.items.length === 0) break;
    for (const p of res.items) {
      if (seen.has(p.slug)) continue;
      seen.add(p.slug);
      shops.add(p.seller.slug);
      items.push(
        ...entries(`/p/${encodeURIComponent(p.slug)}`, {
          priority: 0.8,
          changeFrequency: "weekly",
        }),
      );
    }
    if (res.offset + res.items.length >= res.total) break;
  }

  for (const slug of [...shops].sort()) {
    items.push(
      ...entries(`/shop/${encodeURIComponent(slug)}`, { priority: 0.6, changeFrequency: "weekly" }),
    );
  }

  return items;
}
