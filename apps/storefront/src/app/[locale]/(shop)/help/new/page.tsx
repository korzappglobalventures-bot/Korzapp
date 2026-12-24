import { getMessages, isLocale } from "@korza/i18n";
import { Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import { localePath } from "../../../../../features/catalog/paths";
import { getMyOrder } from "../../../../../features/orders/api";
import { isTicketCategory } from "../../../../../features/support/categories";
import { supportT } from "../../../../../features/support/support-t";
import { TicketForm } from "../../../../../features/support/ticket-form";
import { IntlProvider } from "../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../lib/auth-guard";
import { PageFrame } from "../../../../../features/layout/page-frame";

type Params = Promise<{ locale: string }>;
type Search = Promise<{
  order?: string | string[];
  shipment?: string | string[];
  category?: string | string[];
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: supportT(locale)("form.title"), robots: { index: false } };
}

async function NewTicketBody({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const sp = await searchParams;
  const rawOrder = first(sp.order);
  const rawShipment = first(sp.shipment);
  const rawCategory = first(sp.category);
  const t = supportT(locale);

  // An order link prefills the ticket; the order is read as the signed-in customer, so someone else's id is simply not found.
  let orderId: string | null = null;
  let orderNo: string | null = null;
  if (rawOrder) {
    if (!UUID.test(rawOrder)) notFound();
    const order = await withSignIn(locale, `/help/new?order=${rawOrder}`, () =>
      getMyOrder(rawOrder),
    );
    if (!order) notFound();
    orderId = order.orderId;
    orderNo = order.orderNo;
  }
  const shipmentId = orderId && rawShipment && UUID.test(rawShipment) ? rawShipment : null;
  // A fresh key per page view is request data: say so before reading the clock-like value (no prerender error in the log).
  await connection();
  const defaultCategory = isTicketCategory(rawCategory) ? rawCategory : orderId ? "order" : "";

  return (
    <>
      <IntlProvider locale={locale} messages={getMessages(locale, ["support"])}>
        <TicketForm
          locale={locale}
          orderId={orderId}
          shipmentId={shipmentId}
          orderNo={orderNo}
          idempotencyKey={randomUUID()}
          defaultCategory={defaultCategory}
        />
      </IntlProvider>
      <p>
        <Link
          href={localePath(locale, "/help")}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t("form.back")}
        </Link>
      </p>
    </>
  );
}

export default async function NewTicketPage(props: { params: Params; searchParams: Search }) {
  const { locale } = await props.params;
  if (!isLocale(locale)) notFound();
  const t = supportT(locale);
  return (
    <PageFrame title={t("form.title")} description={t("form.intro")}>
      <Suspense fallback={<Skeleton className="h-[36rem] w-full" />}>
        <NewTicketBody {...props} />
      </Suspense>
    </PageFrame>
  );
}
