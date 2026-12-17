import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { checkoutT } from "../../../../../features/cart/t";
import { localePath } from "../../../../../features/catalog/paths";
import { onlinePaymentMode } from "../../../../../features/checkout/payment-options";
import { parseCheckoutResult } from "../../../../../features/checkout/razorpay-flow";
import { readPaymentState } from "../../../../../features/checkout/razorpay-actions";
import { RazorpayPayClient } from "../../../../../features/checkout/razorpay-pay-client";
import { viewForServerState } from "../../../../../features/checkout/razorpay-flow";
import { PayClient } from "../../../../../features/checkout/pay-client";
import { getMyOrder } from "../../../../../features/orders/api";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";

// Payment page: the Razorpay Standard Checkout page when the database's provider is razorpay, else the MOCK test page (test mode). Signed-in only (the proxy matcher covers /pay and /hi/pay). Dynamic: it reads the
// customer's order and a server env, so everything runs inside Suspense (Cache Components). 404 when there is no online payment (mock
// needs PAYMENTS_MOCK_ENABLED=1). An order that is not a prepaid pending_payment order goes to its order page instead.
type Params = Promise<{ locale: string; orderId: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: checkoutT(locale)("pay.title"), robots: { index: false } };
}

async function PayBody({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { locale: rawLocale, orderId } = await params;
  if (!isLocale(rawLocale) || !UUID.test(orderId)) notFound();
  const locale: Locale = rawLocale;
  const mode = await onlinePaymentMode();
  if (mode === null) notFound();

  const order = await withSignIn(locale, `/pay/${orderId}`, () => getMyOrder(orderId));
  if (!order) notFound();
  if (order.paymentMethod !== "prepaid" || order.status !== "pending_payment") {
    redirect(localePath(locale, `/orders/${orderId}`));
  }

  if (mode === "razorpay") {
    const sp = await searchParams;
    const first = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
    const returned =
      first("rp") === "failed"
        ? ("failed" as const)
        : parseCheckoutResult({ get: (k: string) => first(k) });
    const st = await readPaymentState(orderId);
    return (
      <IntlProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
        <RazorpayPayClient
          locale={locale}
          orderId={orderId}
          orderNo={order.orderNo}
          amountPaise={order.totals.grandTotalPaise}
          shopName="Korza"
          initialView={st.ok ? viewForServerState(st.state) : "error"}
          marginSeconds={st.ok ? st.marginSeconds : 60}
          checkoutConfigId={st.ok ? st.checkoutConfigId : null}
          returned={returned}
        />
      </IntlProvider>
    );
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

export default function PayPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pb-8 pt-8">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <PayHeading params={params} />
        <PayBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
