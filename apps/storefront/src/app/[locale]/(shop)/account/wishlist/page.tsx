import { isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountNav } from "../../../../../features/account/account-nav";
import { localePath } from "../../../../../features/catalog/paths";
import { getListDelivery, ListPincode } from "../../../../../features/search/list-delivery";
import { getWishlist } from "../../../../../features/wishlist/api";
import { wishlistT } from "../../../../../features/wishlist/wishlist-t";
import { WishlistView } from "../../../../../features/wishlist/wishlist-view";
import { withSignIn } from "../../../../../lib/auth-guard";
import type { WishlistCursor } from "../../../../../features/wishlist/types";

type Params = Promise<{ locale: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `?before_at=&before_id=` is the keyset cursor handed out by the previous page; anything odd means the first page. */
function parseCursor(sp: Record<string, string | string[] | undefined>): WishlistCursor | null {
  const at = first(sp["before_at"]);
  const id = first(sp["before_id"]);
  if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at))) return null;
  return { beforeAt: at, beforeId: id };
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: wishlistT(locale)("page.title"), robots: { index: false } };
}

async function Body({ locale, search }: { locale: Locale; search: Search }) {
  const t = wishlistT(locale);
  const sp = await search;
  const cursor = parseCursor(sp);
  const page = await withSignIn(locale, "/account/wishlist", () => getWishlist(cursor));
  const base = localePath(locale, "/account/wishlist");
  // The visitor's own pincode and ONE availability read for the shops on this page (none without a pincode).
  const available = page.items.flatMap((i) => (i.unavailable ? [] : [i]));
  const { known, delivery } = await getListDelivery(locale, available);
  const here = cursor
    ? `${base}?before_at=${encodeURIComponent(cursor.beforeAt)}&before_id=${cursor.beforeId}`
    : base;
  const linkClass = "inline-flex min-h-11 items-center underline underline-offset-4";
  return (
    <>
      {available.length > 0 ? (
        <ListPincode
          locale={locale}
          known={known}
          returnTo={here}
          invalid={first(sp["pinerr"]) === "1"}
        />
      ) : null}
      <WishlistView page={page} locale={locale} delivery={delivery} />
      <div className="flex flex-wrap gap-4">
        {cursor ? (
          <Link href={base} className={linkClass}>
            {t("page.newest")}
          </Link>
        ) : null}
        {page.hasMore && page.next ? (
          <Link
            href={`${base}?before_at=${encodeURIComponent(page.next.beforeAt)}&before_id=${page.next.beforeId}`}
            className={linkClass}
          >
            {t("page.loadMore")}
          </Link>
        ) : null}
      </div>
    </>
  );
}

export default async function WishlistPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = wishlistT(locale);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("page.title")}</h1>
      <AccountNav locale={locale} current="wishlist" />
      <p className="text-sm text-muted-foreground">{t("page.intro")}</p>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Body locale={locale} search={searchParams} />
      </Suspense>
    </div>
  );
}
