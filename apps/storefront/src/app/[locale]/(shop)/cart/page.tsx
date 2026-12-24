import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCartViewForVisitor } from "../../../../features/cart/api";
import { CartClient } from "../../../../features/cart/cart-client";
import { BuyAgainNotice } from "../../../../features/orders/buy-again-notice";
import { MergeNotice } from "../../../../features/cart/merge-notice";
import { checkoutT } from "../../../../features/cart/t";
import { IntlProvider } from "../../../../i18n/intl-provider";
import { BrowseCategories } from "../../../../features/home/browse-categories";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: checkoutT(locale)("cart.title"), robots: { index: false } };
}

// Open to guests (PRD 4.1): the guest cart when signed out. Dynamic and per visitor: read behind <Suspense> (Cache Components), never cached.
// Only the cart warning texts of the wave 3 namespace go to the browser, not the whole namespace.
function cartMessages(locale: Locale) {
  const m = getMessages(locale, ["checkout", "wave3Storefront"]);
  return {
    checkout: m.checkout,
    wave3Storefront: { cartWarnings: m.wave3Storefront.cartWarnings },
  };
}

async function CartBody({ locale }: { locale: Locale }) {
  const cart = await getCartViewForVisitor();
  return (
    <IntlProvider locale={locale} messages={cartMessages(locale)}>
      <BuyAgainNotice locale={locale} />
      <MergeNotice locale={locale} />
      <CartClient locale={locale} cart={cart} />
      {/* An empty cart is a dead end without this: one cached category read, the same one the home page uses. */}
      {cart.lineCount === 0 ? (
        <BrowseCategories
          locale={locale}
          heading={checkoutT(locale)("cart.browseHeading")}
          headingId="cart-browse"
        />
      ) : null}
    </IntlProvider>
  );
}

export default async function CartPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = checkoutT(locale);
  return (
    // At least a screen tall: the footer stays below the fold while the cart loads, so neither a filled cart (taller than
    // the skeleton) nor an empty one moves it in view (CLS 0.24 to 0.33 with items in the cart).
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-5 px-4 pb-8 pt-5 sm:gap-6 sm:pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("cart.title")}</h1>
      {/* About as tall as the empty cart with its category tiles, so the footer does not jump on a phone. */}
      <Suspense fallback={<Skeleton className="h-[28rem] w-full" />}>
        <CartBody locale={locale} />
      </Suspense>
    </div>
  );
}
