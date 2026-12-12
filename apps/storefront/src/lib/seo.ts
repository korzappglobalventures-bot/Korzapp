// SEO helpers shared by the metadata exports, sitemap.ts and robots.ts. Pure functions (no
// server-only, no network) so they can be unit tested.
import { locales, type Locale } from "@korza/i18n";
import { localePath } from "../features/catalog/paths";

/** Dev default. Set SITE_URL to the real public origin before any production deploy (.env.example). */
const DEV_SITE_URL = "http://localhost:3100";

/**
 * The public origin, no trailing slash. SITE_URL is server-only and not a secret; it is read at
 * build time or request time on the server and never sent to the browser.
 */
export function siteUrl(): string {
  const raw = process.env["SITE_URL"]?.trim();
  return (raw || DEV_SITE_URL).replace(/\/+$/, "");
}

/** `/p/x` becomes `https://host/p/x`. The path already carries any locale prefix. */
export function absoluteUrl(path: string): string {
  return `${siteUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}

export const SITE_NAME = "Korza";
/** Square brand image used when a page has no image of its own (a real share image comes later [TBD] brand assets). */
const DEFAULT_SHARE_IMAGE = { url: "/pwa-512x512.png", width: 512, height: 512, alt: SITE_NAME };

const OG_LOCALE: Record<Locale, string> = { en: "en_IN", hi: "hi_IN" };

export type ShareImage = { url: string; alt?: string };

/**
 * Open Graph and Twitter card fields. A child route's `openGraph` replaces the layout's whole
 * object (Next merges shallowly), so every page builds both objects through this helper. Images
 * may be relative (metadataBase makes them absolute). With no image the brand icon is used.
 */
export function socialMeta(
  locale: Locale,
  opts: { title: string; description: string; images?: ShareImage[]; path?: string },
) {
  const own = opts.images?.length ? opts.images : undefined;
  const images = own ?? [DEFAULT_SHARE_IMAGE];
  return {
    openGraph: {
      type: "website" as const,
      siteName: SITE_NAME,
      locale: OG_LOCALE[locale],
      alternateLocale: locales.filter((l) => l !== locale).map((l) => OG_LOCALE[l]),
      title: opts.title,
      description: opts.description,
      ...(opts.path ? { url: localePath(locale, opts.path) } : {}),
      images,
    },
    twitter: {
      card: own ? ("summary_large_image" as const) : ("summary" as const),
      title: opts.title,
      description: opts.description,
      images: images.map((i) => i.url),
    },
  };
}

/** hreflang value per locale, plus x-default pointing at the unprefixed English URL. */
function languageMap(path: string, absolute: boolean): Record<string, string> {
  const wrap = absolute ? absoluteUrl : (p: string) => p;
  const map: Record<string, string> = {};
  for (const l of locales) map[l] = wrap(localePath(l, path));
  map["x-default"] = wrap(localePath("en", path));
  return map;
}

/**
 * `alternates` for generateMetadata: the canonical URL of this locale's page and the en/hi
 * alternates. Relative values resolve against metadataBase (locale layout). `path` is the
 * unprefixed path, optionally with a query such as `?page=2`.
 */
export function pageAlternates(locale: Locale, path: string) {
  return { canonical: localePath(locale, path), languages: languageMap(path, false) };
}

/** Same alternates as absolute URLs, for sitemap entries. */
export function sitemapAlternates(path: string): { languages: Record<string, string> } {
  return { languages: languageMap(path, true) };
}

/** JSON for a <script type="application/ld+json">: `<` and line separators escaped. */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export type Crumb = { name: string; path: string };

/** BreadcrumbList JSON-LD. `path` is the final, locale-prefixed path. */
export function breadcrumbJsonLd(crumbs: Crumb[]): string {
  return safeJsonLd({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: absoluteUrl(c.path),
    })),
  });
}

/** Organization and WebSite (with a sitelinks search box) for the whole storefront. */
export function siteJsonLd(opts: { name: string; description: string; locale: Locale }): string {
  const origin = siteUrl();
  return safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: opts.name,
        url: origin,
        logo: absoluteUrl("/pwa-512x512.png"),
      },
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        url: origin,
        name: opts.name,
        description: opts.description,
        inLanguage: opts.locale,
        publisher: { "@id": `${origin}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${absoluteUrl(localePath(opts.locale, "/search"))}?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
    ],
  });
}
