import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { buttonVariants, EmptyState, ShoppingCart, Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCartView } from "../../../../features/cart/api";
import { MergeNotice } from "../../../../features/cart/merge-notice";
import { checkoutT } from "../../../../features/cart/t";
import { localePath } from "../../../../features/catalog/paths";
import { getCancelFeeDebtPaise } from "../../../../features/checkout/cancel-fee-debt";
import { getMyAddresses } from "../../../../features/checkout/addresses";
import { CheckoutClient } from "../../../../features/checkout/checkout-client";
import { getDeliveryFor } from "../../../../features/checkout/delivery-api";
import { onlinePaymentMode } from "../../../../features/checkout/payment-options";
import { IntlProvider } from "../../../../i18n/intl-provider";
import { withSignIn } from "../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: checkoutT(locale)("checkout.title"), robots: { index: false } };
}

async function CheckoutBody({ locale }: { locale: Locale }) {
  const t = checkoutT(locale);
  const cart = await withSignIn(locale, "/checkout", getCartView);
  const back = (
    <Link
      href={localePath(locale, cart.lineCount === 0 ? "/" : "/cart")}
      className={buttonVariants({ variant: "outline" })}
    >
      {cart.lineCount === 0 ? t("cart.emptyAction") : t("checkout.backToCart")}
    </Link>
  );
  if (cart.lineCount === 0) {
    return (
      <EmptyState
        icon={<ShoppingCart />}
        title={t("checkout.emptyTitle")}
        hint={t("checkout.emptyHint")}
        action={back}
      />
    );
  }
  if (!cart.ok) {
    return (
      <EmptyState
        role="alert"
        icon={<ShoppingCart />}
        title={t("checkout.blockedTitle")}
        hint={t("checkout.blockedHint")}
        action={back}
      />
    );
  }
  const onlineMode = await onlinePaymentMode();
  const addresses = await withSignIn(locale, "/checkout", getMyAddresses);
  // The same first pick the client makes (default, else first); the client fetches again if the customer changes it.
  const firstId = (addresses.find((a) => a.isDefault) ?? addresses[0])?.addressId;
  const initialDelivery = firstId ? await getDeliveryFor(firstId).catch(() => null) : null;
  const cancelFeeDebtPaise = await getCancelFeeDebtPaise();
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <MergeNotice locale={locale} />
      <CheckoutClient
        locale={locale}
        cart={cart}
        addresses={addresses}
        mockPayments={onlineMode === "mock"}
        razorpay={onlineMode === "razorpay"}
        initialDelivery={initialDelivery}
        cancelFeeDebtPaise={cancelFeeDebtPaise}
      />
    </IntlProvider>
  );
}

export default async function CheckoutPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    // At least a screen tall, so the footer stays below the fold while checkout loads (CLS 0.18 to 0.36).
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-6 px-4 pb-8 pt-8">
      <h1 className="text-2xl font-bold md:text-3xl">{checkoutT(locale)("checkout.title")}</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <CheckoutBody locale={locale} />
      </Suspense>
    </div>
  );
}
