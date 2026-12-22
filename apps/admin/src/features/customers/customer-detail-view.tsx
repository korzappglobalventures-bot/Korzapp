import { Button, Card, EmptyState, Skeleton, StatusChip, useDelayed } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useCustomerDetail } from "./hooks";
import { isErased, type LiveCustomerDetail } from "./schema";
import { useCustomerStatusLabel, useDateFormat } from "./customers-view";

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function useLabel() {
  const t = useTranslations("adminCustomers");
  return (prefix: string, key: string) =>
    t.has(`detail.${prefix}.${key}` as never)
      ? t(`detail.${prefix}.${key}` as never)
      : key.replaceAll("_", " ");
}

// 44 px high like every admin control (DESIGN 1.5), the same as the back link on a support ticket
const linkClass =
  "inline-flex min-h-11 items-center rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function ErasurePanel({ d }: { d: { erasure: LiveCustomerDetail["erasure"] } }) {
  const t = useTranslations("adminCustomers");
  const date = useDateFormat();
  const e = d.erasure;
  return (
    <Section heading={t("detail.headingErasure")}>
      <Card className="space-y-1 p-3 text-sm">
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
  const statusLabel = useCustomerStatusLabel();
  const label = useLabel();
  const date = useDateFormat();
  const locale = useLocale();
  const money = (p: number) => formatPaise(p, locale === "hi" ? "hi" : "en");
  const c = d.counts;
  return (
    <div className="space-y-6">
      <Section
        heading={
          <StatusChip machine="customer_account" status={d.status} label={statusLabel(d.status)} />
        }
      >
        <Card className="space-y-1 p-3 text-sm">
          <p>
            {t("detail.phone")}: {d.phone_masked ?? t("detail.notProvided")}
          </p>
          <p>
            {t("detail.location")}:{" "}
            {d.default_address
              ? `${d.default_address.city}, ${d.default_address.state_code}`
              : t("detail.notProvided")}
          </p>
          <p>
            {t("detail.created")}: {date(d.created_at)}
          </p>
        </Card>
        <p className="text-sm text-muted-foreground">{t("detail.privacyNote")}</p>
      </Section>

      <Section heading={t("detail.headingActivity")}>
        <Card className="p-3">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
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

      <Section heading={t("detail.headingOrders")}>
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
                      className={`px-3 py-2 font-medium ${k === "total" ? "text-right" : ""}`}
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
                    <td className="px-3 py-2">{label("orderStatus", o.status)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(o.total_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </Section>

      <Section heading={t("detail.headingTickets")}>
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

      <Section heading={t("detail.headingConsent")}>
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

      <Section heading={t("detail.headingNotYet")}>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t("detail.notYet.actions")}</li>
          <li>{t("detail.notYet.revealPhone")}</li>
          <li>{t("detail.notYet.returns")}</li>
          <li>{t("detail.notYet.fraud")}</li>
        </ul>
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

  let body;
  let heading: string = t("detail.heading");
  if (q.isError) {
    const code = q.error.message;
    body = (
      <EmptyState
        role="alert"
        title={code === "not_found" ? t("detail.notFoundTitle") : t("errorTitle")}
        hint={
          code === "not_found"
            ? t("detail.notFoundHint")
            : code === "forbidden"
              ? t("errorForbidden")
              : code === "invalid_input"
                ? t("detail.notFoundHint")
                : t("errorHint")
        }
        action={
          ["forbidden", "not_found", "invalid_input"].includes(code) ? undefined : (
            <Button onClick={() => void q.refetch()}>{t("retry")}</Button>
          )
        }
      />
    );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-2" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    ) : null;
  } else if (isErased(q.data)) {
    heading = t("detail.erasedHeading");
    body = (
      <div className="space-y-6">
        <Section
          heading={
            <StatusChip machine="customer_account" status="erased" label={statusLabel("erased")} />
          }
        >
          <Card className="space-y-1 p-3 text-sm">
            <p>{t("detail.erasedNote")}</p>
            <p>
              {t("detail.created")}: {date(q.data.created_at)}
            </p>
          </Card>
        </Section>
        <ErasurePanel d={q.data} />
      </div>
    );
  } else {
    heading = q.data.display_name ?? t("noName");
    body = <DetailBody d={q.data} />;
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link
          to="/customers"
          className="inline-flex min-h-11 items-center text-sm underline underline-offset-2"
        >
          {t("detail.backToList")}
        </Link>
        <h1 className="text-xl font-semibold">{heading}</h1>
        <p className="text-sm text-muted-foreground">{t("detail.readOnlyNote")}</p>
      </div>
      {body}
    </div>
  );
}
