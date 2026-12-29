import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Alert, buttonVariants, Card, Skeleton } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../../../features/catalog/paths";
import { getReturnCreditNote } from "../../../../../../features/credit-note/api";
import { wave3T } from "../../../../../../features/wave3/wave3-t";
import { CancelReturn } from "../../../../../../features/returns/cancel-return";
import { getMyReturn, getReturnDestination, getReturnRider } from "../../../../../../features/returns/api";
import { isUuid, nextMessage, statusMessage } from "../../../../../../features/returns/core";
import { dyn, returnsT } from "../../../../../../features/returns/returns-t";
import {
  PickupCodePanel,
  RefundPanel,
  RiderPickupLine,
} from "../../../../../../features/returns/return-extras";
import { RefundDestinationPanel } from "../../../../../../features/returns/destination-panel";
import { ReturnStatusPill } from "../../../../../../features/returns/status-pill";
import { IntlProvider } from "../../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../../lib/auth-guard";
import { frameClassName } from "../../../../../../features/layout/page-frame";

type Params = Promise<{ locale: string; id: string }>;
type Search = Promise<{ requested?: string | string[] }>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: returnsT(locale)("detail.title"), robots: { index: false } };
}

function formatDate(iso: string, locale: Locale, time = false): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    ...(time ? { timeStyle: "short" as const } : {}),
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

async function Body({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !isUuid(id)) notFound();
  const sp = await searchParams;
  const t = returnsT(locale);
  const r = await withSignIn(locale, `/account/returns/${id}`, () => getMyReturn(id));
  if (!r) notFound();
  const rider = r.status === "pickup_scheduled" ? await getReturnRider(id) : null;
  // a refunded return may have a credit note; a failed read only leaves the link out
  const creditNote =
    r.status === "refunded" ? await getReturnCreditNote(id).catch(() => null) : null;
  // cash on delivery only: where to send the refund (a failed read leaves the section out)
  const destination = await getReturnDestination(id);
  const tw = wave3T(locale);
  const by = (b: string) =>
    b === "customer"
      ? t("detail.by.customer")
      : b === "seller"
        ? t("detail.by.seller")
        : t("detail.by.korza");

  return (
    <>
      {first(sp.requested) === "1" ? (
        <Alert variant="success">{t("detail.requested", { code: r.shortCode })}</Alert>
      ) : null}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{t("detail.heading", { code: r.shortCode })}</h1>
          <ReturnStatusPill status={r.status} label={dyn(t, statusMessage(r.status))} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("detail.meta", {
            orderNo: r.orderNo,
            seller: r.sellerName,
            date: formatDate(r.createdAt, locale),
          })}
        </p>
        <p className="text-sm" data-testid="return-next">
          <span className="font-medium">{t("detail.nextLabel")}</span>{" "}
          {dyn(t, nextMessage(r.status))}
        </p>
        {r.status === "pickup_rejected" && r.decisionReason ? (
          <Alert variant="info">{t("detail.rejectedReason", { reason: r.decisionReason })}</Alert>
        ) : null}
        {r.status === "refund_denied" && r.decisionReason ? (
          <Alert variant="info">{t("detail.deniedReason", { reason: r.decisionReason })}</Alert>
        ) : null}
      </div>

      <PickupCodePanel r={r} t={t} locale={locale} />
      <RiderPickupLine rider={rider} t={t} />
      <RefundPanel r={r} t={t} locale={locale} />
      <RefundDestinationPanel returnId={r.returnId} d={destination} t={t} locale={locale} />

      <section aria-labelledby="ret-items" className="flex flex-col gap-2">
        <h2 id="ret-items" className="text-lg font-semibold">
          {t("detail.itemsHeading")}
        </h2>
        <Card className="px-4">
          <ul className="divide-y divide-border">
            {r.lines.map((l) => (
              <li key={l.orderItemId} className="flex flex-col py-3">
                <span className="font-medium">{l.title}</span>
                <span className="text-sm text-muted-foreground">
                  {t("detail.qty", { qty: l.qty })}
                  {l.reason
                    ? ` · ${t("detail.reason", { reason: locale === "hi" ? l.reason.hi : l.reason.en })}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <p className="text-sm text-muted-foreground">
          {r.customerChoice === "dropoff" ? t("detail.choiceDropoff") : t("detail.choicePickup")}
          {r.photoCount > 0 ? ` · ${t("detail.photos", { count: r.photoCount })}` : ""}
          {r.windowEndsAt
            ? ` · ${t("detail.windowEnds", { date: formatDate(r.windowEndsAt, locale) })}`
            : ""}
        </p>
        {r.customerNote ? (
          <p className="whitespace-pre-wrap break-words text-sm">
            <span className="font-medium">{t("detail.yourNote")}</span> {r.customerNote}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="ret-timeline" className="flex flex-col gap-2">
        <h2 id="ret-timeline" className="text-lg font-semibold">
          {t("detail.timelineHeading")}
        </h2>
        <ol className="flex flex-col gap-2">
          {r.events.map((e, n) => (
            <li key={n} className="flex flex-col rounded-lg border border-border p-3">
              <span className="font-medium">{dyn(t, statusMessage(e.status))}</span>
              <span className="text-sm text-muted-foreground">
                {formatDate(e.at, locale, true)} · {by(e.by)}
              </span>
              {e.reason ? <span className="text-sm">{e.reason}</span> : null}
            </li>
          ))}
        </ol>
      </section>

      {r.canCancel ? (
        <IntlProvider locale={locale} messages={getMessages(locale, ["returns"])}>
          <CancelReturn returnId={r.returnId} />
        </IntlProvider>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Link
          href={localePath(locale, "/account/returns")}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("detail.back")}
        </Link>
        <Link
          href={localePath(locale, `/orders/${r.orderId}`)}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("detail.toOrder")}
        </Link>
        {creditNote?.creditNote ? (
          <Link
            href={localePath(locale, `/account/returns/${id}/credit-note`)}
            className={buttonVariants({ variant: "outline" })}
          >
            {tw("creditNote.link")}
          </Link>
        ) : null}
      </div>
    </>
  );
}

export default function ReturnPage(props: { params: Params; searchParams: Search }) {
  return (
    <div className={frameClassName("reading")}>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Body {...props} />
      </Suspense>
    </div>
  );
}
