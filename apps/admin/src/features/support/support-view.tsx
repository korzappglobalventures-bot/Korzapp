import { Button, Card, EmptyState, Skeleton, cn, formatDateTime, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useSellerOptions, useSupportQueue } from "./hooks";
import {
  QUEUE_SCOPES,
  TICKET_STATUSES,
  type QueueScope,
  type Ticket,
  type TicketStatus,
} from "./schema";

const selectClass =
  "h-11 rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export const asLocale = (l: string) => (l === "hi" ? "hi" : "en");

function Row({ ticket }: { ticket: Ticket }) {
  const t = useTranslations("adminSupport");
  const locale = asLocale(useLocale());
  return (
    <li>
      <Link
        to="/support/$ticketId"
        params={{ ticketId: ticket.id }}
        className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Card className="space-y-1 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-base font-medium">
              {ticket.ticket_no} · {ticket.subject}
            </p>
            <span className="flex gap-2 text-xs">
              <span className="rounded-full border border-border px-2 py-0.5">
                {t(`priority.${ticket.priority}` as never)}
              </span>
              <span className="rounded-full bg-muted px-2 py-0.5">
                {t(`status.${ticket.status}` as never)}
              </span>
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {t(`requester.${ticket.requester_type ?? "customer"}` as never)}
            {ticket.seller_name ? ` · ${t("queue.aboutShop", { shop: ticket.seller_name })}` : ""}
            {ticket.order_no ? ` · ${t("queue.aboutOrder", { orderNo: ticket.order_no })}` : ""}
            {` · ${t("queue.category", { category: ticket.category })}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("queue.raised", { when: formatDateTime(ticket.created_at, locale) })}
            {" · "}
            {ticket.assigned_to ? t("queue.assigned") : t("queue.unassigned")}
          </p>
        </Card>
      </Link>
    </li>
  );
}

/** The staff queue: urgent first, then oldest first (the order comes from the RPC). */
export function SupportView() {
  const t = useTranslations("adminSupport");
  const [status, setStatus] = useState<TicketStatus | "">("");
  const [scope, setScope] = useState<QueueScope>("all");
  const [seller, setSeller] = useState("");
  const sellers = useSellerOptions();
  const q = useSupportQueue(status === "" ? null : status, scope, seller || null);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("queue.statusFilter")}</span>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as TicketStatus | "")}
          >
            <option value="">{t("queue.allOpen")}</option>
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}` as never)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("queue.scopeFilter")}</span>
          <select
            className={selectClass}
            value={scope}
            onChange={(e) => setScope(e.target.value as QueueScope)}
          >
            {QUEUE_SCOPES.map((s) => (
              <option key={s} value={s}>
                {t(`scope.${s}` as never)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("queue.sellerFilter")}</span>
          <select
            className={cn(selectClass, "max-w-64")}
            value={seller}
            onChange={(e) => setSeller(e.target.value)}
          >
            <option value="">{t("queue.allSellers")}</option>
            {(sellers.data ?? []).map((o) => (
              <option key={o.seller_id} value={o.seller_id}>
                {o.display_name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {q.isError ? (
        <EmptyState
          role="alert"
          title={t(q.error.message === "forbidden" ? "forbidden" : "errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("queue.empty")} />
      ) : (
        <ul className="space-y-3">
          {items.map((i) => (
            <Row key={i.id} ticket={i} />
          ))}
        </ul>
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t("working") : t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
