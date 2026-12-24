import type { Locale } from "@korza/i18n";
import { preload } from "react-dom";
import { catalogT } from "../catalog/catalog-t";
import { imageSources } from "../catalog/image-url";
import { ProductList } from "../catalog/product-list";
import type { CardRating } from "../reviews/card-rating";
import { BANNER_SIZES, BannerStrip, type StripSlide } from "./banner-strip";
import { bannerHref, collectionPath, HOME_RAIL_MAX, pick, type HomeContent } from "./parse";
import { SectionHeader } from "@korza/ui";
import Link from "next/link";

/** The banners at the top of the home page. Renders nothing when there are none. */
export function HomeBanners({
  locale,
  banners,
}: {
  locale: Locale;
  banners: HomeContent["banners"];
}) {
  const t = catalogT(locale);
  const slides = banners.flatMap((b): StripSlide[] => {
    const img = imageSources(`cms-banners/${b.imagePath}`);
    if (!img) return [];
    const { href, external } = bannerHref(locale, b.link);
    return [
      {
        id: b.id,
        imageUrl: img.url,
        ...(img.srcSet ? { srcSet: img.srcSet } : {}),
        alt: pick(locale, b.altEn, b.altHi),
        label: pick(locale, b.labelEn ?? "", b.labelHi) || null,
        href,
        external,
      },
    ];
  });
  if (slides.length === 0) return null;
  // The first banner is the page's largest picture: tell the browser to fetch it (the right size for the screen) before it reaches the markup.
  const first = slides[0]!;
  preload(first.imageUrl, {
    as: "image",
    fetchPriority: "high",
    ...(first.srcSet ? { imageSrcSet: first.srcSet, imageSizes: BANNER_SIZES } : {}),
  });
  return (
    <BannerStrip
      slides={slides}
      label={t("home.bannersLabel")}
      prevLabel={t("home.bannerPrev")}
      nextLabel={t("home.bannerNext")}
    />
  );
}

/** One rail per active collection that has products for sale. Renders nothing when there are none. */
export function HomeCollections({
  locale,
  collections,
  ratings,
  makers,
  liveDelivery = false,
}: {
  locale: Locale;
  collections: HomeContent["collections"];
  /** Ratings for every product in every rail, read once by the page. */
  ratings?: ReadonlyMap<string, CardRating>;
  /** Verified Maker sellers for every product in every rail, read once by the page. */
  makers?: ReadonlySet<string>;
  /** The delivery words are filled in on the client (the page stays static). */
  liveDelivery?: boolean;
}) {
  const t = catalogT(locale);
  return (
    <>
      {collections.map((c, index) => {
        const id = `home-collection-${c.id}`;
        const title = pick(locale, c.titleEn, c.titleHi);
        // A long collection shows its first cards here and the rest on its own page.
        const more = c.items.length > HOME_RAIL_MAX;
        return (
          <section key={c.id} aria-labelledby={id} className="flex flex-col gap-4">
            <SectionHeader
              id={id}
              title={title}
              {...(c.kind === "deals" ? { badge: t("home.dealsBadge") } : {})}
              {...(more
                ? {
                    action: (
                      <Link
                        href={collectionPath(locale, c.id)}
                        aria-label={t("home.seeAllIn", { title })}
                        className="inline-flex min-h-11 items-center hover:underline"
                      >
                        {t("home.seeAll")}
                      </Link>
                    ),
                  }
                : {})}
            />
            <ProductList
              items={more ? c.items.slice(0, HOME_RAIL_MAX) : c.items}
              locale={locale}
              t={t}
              priorityCount={index === 0 ? 2 : 0}
              {...(ratings ? { ratings } : {})}
              {...(makers ? { makers } : {})}
              liveDelivery={liveDelivery}
            />
          </section>
        );
      })}
    </>
  );
}
