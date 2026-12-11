import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { checkoutT } from "../../../../../features/cart/t";
import { localePath } from "../../../../../features/catalog/paths";
import { mockPaymentsEnabled } from "../../../../../features/checkout/mock-payments";
import { PayClient } from "../../../../../features/checkout/pay-client";
import { getMyOrder } from "../../../../../features/orders/api";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";

// MOCK payment page (test mode). Signed-in only (the proxy matcher covers /pay and /hi/pay). Dynamic: it reads the
// customer's order and a server env, so everything runs inside Suspense (Cache Components). 404 unless
// PAYMENTS_MOCK_ENABLED=1. An order that is not a prepaid pending_payment order goes to its order page instead.
type Params = Promise<{ locale: string; orderId: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: checkoutT(locale)("pay.title"), robots: { index: false } };
}

async function PayBody({ params }: { params: Params }) {
  const { locale: rawLocale, orderId } = await params;
  if (!isLocale(rawLocale) || !UUID.test(orderId)) notFound();
  const locale: Locale = rawLocale;
  if (!mockPaymentsEnabled()) notFound();

  const order = await withSignIn(locale, `/pay/${orderId}`, () => getMyOrder(orderId));
  if (!order) notFound();
  if (order.paymentMethod !== "prepaid" || order.status !== "pending_payment") {
    redirect(localePath(locale, `/orders/${orderId}`));
  }

  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <PayClient
        locale={locale}
        orderId={orderId}
        orderNo={order.orderNo}
        amountPaise={order.totals.grandTotalPaise}
      />
    </IntlProvider>
  );
}

async function PayHeading({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) return null;
  return <h1 className="text-2xl font-bold md:text-3xl">{checkoutT(locale)("pay.title")}</h1>;
}

export default function PayPage({ params }: { params: Params }) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pb-8 pt-8">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <PayHeading params={params} />
        <PayBody params={params} />
      </Suspense>
    </div>
  );
}
