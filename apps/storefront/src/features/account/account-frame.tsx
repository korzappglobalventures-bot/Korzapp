import type { Locale } from "@korza/i18n";
import { PageHeader, ProductGridSkeleton, Skeleton } from "@korza/ui";
import type { ReactNode } from "react";
import { AccountNav, type AccountSection } from "./account-nav";

/**
 * The one frame of every account page, "Your orders" included (wave 1 T6): one width, the h1 and intro, and the
 * section links (chips above the content on a phone and tablet, a side list from 1024 px). The page's own
 * content goes in `children`; `wide` lets a grid (wishlist) use the whole column, other pages keep a reading width.
 */
export function AccountFrame({
  locale,
  current,
  title,
  intro,
  wide = false,
  children,
}: {
  locale: Locale;
  current: AccountSection;
  title: ReactNode;
  intro?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    // grid-cols-1 (minmax(0, 1fr)): the chip row scrolls inside the column instead of widening the page on a phone.
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-x-10 gap-y-6 px-4 pt-6 pb-8 sm:pt-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <PageHeader title={title} description={intro} className="mb-0 lg:col-start-2" />
      <div className="min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <AccountNav locale={locale} current={current} />
      </div>
      <div
        className={
          wide
            ? "flex flex-col gap-6 lg:col-start-2"
            : "flex max-w-3xl flex-col gap-6 lg:col-start-2"
        }
      >
        {children}
      </div>
    </div>
  );
}

/**
 * A loading shape about as tall as an account page, so the footer does not jump when the content arrives. `kind` picks a
 * shape closer to a page: "list" (a short list or its empty state, also the wishlist, which the test customer and most new
 * customers have empty) or "grid" (a page of cards).
 */
export function AccountSkeleton({ kind = "cards" }: { kind?: "cards" | "list" | "grid" }) {
  if (kind === "list") return <Skeleton className="h-72 w-full" aria-hidden="true" />;
  if (kind === "grid") {
    return (
      <div className="flex flex-col gap-6" aria-hidden="true">
        <Skeleton className="h-24 w-full max-w-xl" />
        <ProductGridSkeleton count={4} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}
