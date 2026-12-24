import { Card, Skeleton, StatusChip, cn, humaniseCode, useDelayed } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  AdminBack,
  AdminPage,
  DeskForbidden,
  DeskLoadError,
  DeskNotFound,
} from "../shell/admin-page";
import { listSearchFor } from "../shell/list-return";
import { useCustomerDetail } from "./hooks";
import { isErased, type LiveCustomerDetail } from "./schema";
import { placeName, useCustomerStatusLabel, useDateFormat } from "./customers-view";

/** One section: a heading above a card, the same on every admin detail page. */
function Section({
  id,
  heading,
  children,
}: {
  id: string;
  heading: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-base font-semibold">
        {heading}
      </h2>
      {children}
    </section>
  );
}

/** Record facts as label-left / value-right rows. */
function Facts({ rows }: { rows: readonly (readonly [ReactNode, ReactNode])[] }) {
  return (
    <dl className="divide-y divide-border text-sm">
      {rows.map(([label, value], i) => (
        <div key={i} className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-3 py-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A translated label for a code, or the code in plain words when no label exists (never the raw code). */
function useLabel() {
  const t = useTranslations("adminCustomers");
  return (prefix: string, key: string) =>
    t.has(`detail.${prefix}.${key}` as never)
      ? t(`detail.${prefix}.${key}` as never)
      : humaniseCode(key);
}

// 44 px high like every admin control (DESIGN 1.5)
const linkClass =
  "inline-flex min-h-11 items-center rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function ErasurePanel({ d }: { d: { erasure: LiveCustomerDetail["erasure"] } }) {
  const t = useTranslations("adminCustomers");
  const date = useDateFormat();
  const e = d.erasure;
  return (
    <Section id="customer-erasure" heading={t("detail.headingErasure")}>
      <Card className="space-y-1 p-4 text-sm">
        {e.state === "none" ? <p>{t("detail.erasureNone")}</p> : null}
        {e.state === "requested" ? (
          <>
            <p>{t("detail.erasureRequested")}</p>
            {e.requested_at ? (
              <p>{t("detail.erasureRequestedOn", { date: date(e.requested_at) })}</p>
            ) : null}
            {e.runs_at ? <p>{t("detail.erasureRunsOn", { date: date(e.runs_at) })}</p> : null}
          </>
        ) : null}
        {e.state === "erased" ? (
          <>
            <p>{t("detail.erasureDone")}</p>
            {e.requested_at ? (
              <p>{t("detail.erasureRequestedOn", { date: date(e.requested_at) })}</p>
            ) : null}
            {e.completed_at ? (
              <p>{t("detail.erasureCompletedOn", { date: date(e.completed_at) })}</p>
            ) : null}
          </>
        ) : null}
      </Card>
    </Section>
  );
}

function DetailBody({ d }: { d: LiveCustomerDetail }) {
  const t = useTranslations("adminCustomers");
  const tOrders = useTranslations("adminCustomers.detail.orderStatus");
  const label = useLabel();
  const date = useDateFormat();
  const locale = useLocale();
  const money = (p: number) => formatPaise(p, locale === "hi" ? "hi" : "en");
  const c = d.counts;
  const location = d.default_address
    ? placeName(d.default_address.city, d.default_address.state_code) || t("detail.notProvided")
    : t("detail.notProvided");
  return (
    <div className="space-y-6">
      <Section id="customer-account" heading={t("detail.headingAccount")}>
        <Card className="px-4 py-2">
          <Facts
            rows={[
              [t("detail.phone"), d.phone_masked ?? t("detail.notProvided")],
              [t("detail.location"), location],
              [t("detail.created"), date(d.created_at)],
            ]}
          />
        </Card>
        <p className="max-w-prose text-sm text-muted-foreground">{t("detail.privacyNote")}</p>
      </Section>

      <Section id="customer-activity" heading={t("detail.headingActivity")}>
        <Card className="p-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
            {(
              [
                ["orders", c.orders],
                ["delivered", c.delivered],
                ["cancelled", c.cancelled],
                ["ticketsOpen", c.tickets_open],
                ["grievancesOpen", c.grievances_open],
                ["reviews", c.reviews],
                ["wishlist", c.wishlist],
              ] as const
            ).map(([k, n]) => (
              <div key={k}>
                <dt className="text-muted-foreground">{t(`detail.counts.${k}`)}</dt>
                <dd className="font-medium tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </Section>

      <Section id="customer-orders" heading={t("detail.headingOrders")}>
        {d.recent_orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.ordersEmpty")}</p>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("detail.ordersTable")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  {(["order", "placed", "status", "total"] as const).map((k) => (
                    <th
                      key={k}
                      scope="col"
                      className={cn("px-3 py-2 font-medium", k === "total" && "text-right")}
                    >
                      {t(`detail.orderColumns.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.recent_orders.map((o) => (
                  <tr key={o.order_id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      <Link
                        to="/orders/$orderId"
                        params={{ orderId: o.order_id }}
                        className={linkClass}
                      >
                        {o.order_no}
                      </Link>
                    </th>
                    <td className="px-3 py-2 tabular-nums">{date(o.placed_at)}</td>
                    <td className="px-3 py-2">
                      <StatusChip
                        machine="order"
                        status={o.status}
                        label={
                          tOrders.has(o.status as never)
                            ? tOrders(o.status as never)
                            : humaniseCode(o.status)
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(o.total_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </Section>

      <Section id="customer-tickets" heading={t("detail.headingTickets")}>
        {d.recent_tickets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.ticketsEmpty")}</p>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("detail.ticketsTable")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  {(["ticket", "category", "status", "raised"] as const).map((k) => (
                    <th key={k} scope="col" className="px-3 py-2 font-medium">
                      {t(`detail.ticketColumns.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.recent_tickets.map((k) => (
                  <tr key={k.ticket_id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      <Link
                        to="/support/$ticketId"
                        params={{ ticketId: k.ticket_id }}
                        className={linkClass}
                      >
                        {k.ticket_no}
                      </Link>
                    </th>
                    <td className="px-3 py-2">{label("ticketCategory", k.category)}</td>
                    <td className="px-3 py-2">{label("ticketStatus", k.status)}</td>
                    <td className="px-3 py-2 tabular-nums">{date(k.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        <p className="text-sm text-muted-foreground">{t("detail.ticketsNote")}</p>
      </Section>

      <Section id="customer-consent" heading={t("detail.headingConsent")}>
        <p className="text-sm">
          {d.marketing_consent ? t("detail.marketingOn") : t("detail.marketingOff")}
        </p>
        {d.consents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.consentEmpty")}</p>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("detail.consentTable")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  {(["purpose", "decision", "date"] as const).map((k) => (
                    <th key={k} scope="col" className="px-3 py-2 font-medium">
                      {t(`detail.consentColumns.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.consents.map((l, i) => (
                  <tr
                    key={`${l.purpose}-${l.at}-${i}`}
                    className="border-b border-border last:border-0"
                  >
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {label("consentPurpose", l.purpose)}
                    </th>
                    <td className="px-3 py-2">
                      {l.granted ? t("detail.consentGranted") : t("detail.consentWithdrawn")}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{date(l.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </Section>

      <ErasurePanel d={d} />

      <Section id="customer-elsewhere" heading={t("detail.headingElsewhere")}>
        <p className="max-w-prose text-sm text-muted-foreground">{t("detail.elsewhereNote")}</p>
        <div className="flex flex-wrap gap-x-4">
          <Link to="/trust" className={linkClass}>
            {t("detail.openTrust")}
          </Link>
          <Link to="/returns" className={linkClass}>
            {t("detail.openReturns")}
          </Link>
        </div>
      </Section>
    </div>
  );
}

/** /customers/$customerId: one customer, read only. Opening it writes an audit row (api.admin_customer_detail, 0127). */
export function CustomerDetailView({ customerId }: { customerId: string }) {
  const t = useTranslations("adminCustomers");
  const q = useCustomerDetail(customerId);
  const showSkeleton = useDelayed(q.isPending);
  const date = useDateFormat();
  const statusLabel = useCustomerStatusLabel();
  const back = (
    <AdminBack to="/customers" search={listSearchFor("/customers")}>
      {t("detail.backToList")}
    </AdminBack>
  );

  if (q.isError) {
    const code = q.error.message;
    let state;
    if (code === "not_found" || code === "invalid_input") {
      state = (
        <DeskNotFound
          title={t("detail.notFoundTitle")}
          hint={t("detail.notFoundHint")}
          backTo="/customers"
          backSearch={listSearchFor("/customers")}
          backLabel={t("detail.backToList")}
        />
      );
    } else if (code === "forbidden") {
      state = <DeskForbidden hint={t("errorForbidden")} />;
    } else {
      state = (
        <DeskLoadError
          title={t("detail.errorTitle")}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      );
    }
    return (
      <AdminPage title={t("detail.heading")} back={back} narrow>
        {state}
      </AdminPage>
    );
  }

  if (q.isPending) {
    return (
      <AdminPage title={t("detail.heading")} back={back} narrow>
        <div className="space-y-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className={cn("h-32 w-full", !showSkeleton && "invisible")} />
          ))}
        </div>
      </AdminPage>
    );
  }

  if (isErased(q.data)) {
    return (
      <AdminPage
        title={t("detail.erasedHeading")}
        back={back}
        meta={
          <StatusChip machine="customer_account" status="erased" label={statusLabel("erased")} />
        }
        description={t("detail.readOnlyNote")}
        narrow
      >
        <div className="space-y-6">
          <Card className="space-y-1 p-4 text-sm">
            <p>{t("detail.erasedNote")}</p>
            <p>
              {t("detail.created")}: {date(q.data.created_at)}
            </p>
          </Card>
          <ErasurePanel d={q.data} />
        </div>
      </AdminPage>
    );
  }

  const d = q.data;
  return (
    <AdminPage
      title={d.display_name ?? t("noName")}
      back={back}
      meta={
        <StatusChip machine="customer_account" status={d.status} label={statusLabel(d.status)} />
      }
      description={t("detail.readOnlyNote")}
      narrow
    >
      <DetailBody d={d} />
    </AdminPage>
  );
}
