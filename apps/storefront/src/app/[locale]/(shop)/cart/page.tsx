import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCartView } from "../../../../features/cart/api";
import { CartClient } from "../../../../features/cart/cart-client";
import { checkoutT } from "../../../../features/cart/t";
import { IntlProvider } from "../../../../i18n/intl-provider";
import { withSignIn } from "../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: checkoutT(locale)("cart.title"), robots: { index: false } };
}

// Dynamic and per user: read behind <Suspense> (Cache Components), never cached.
async function CartBody({ locale }: { locale: Locale }) {
  const cart = await withSignIn(locale, "/cart", getCartView);
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <CartClient locale={locale} cart={cart} />
    </IntlProvider>
  );
}

export default async function CartPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = checkoutT(locale);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t("cart.title")}</h1>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <CartBody locale={locale} />
      </Suspense>
    </div>
  );
}
