import {
  Card,
  EmptyState,
  Field,
  Select,
  Skeleton,
  buttonVariants,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { QueueFooter } from "../shell/queue-footer";
import { AdminPage, DeskQueryError } from "../shell/admin-page";
import { TicketPriorityChip, TicketStatusChip, useCategoryLabel } from "./chips";
import { parseSupportSearch, type SupportSearch } from "./filters";
import { useCurrentUserId, useSellerOptions, useSupportQueue, useSupportStaff } from "./hooks";
import { QUEUE_SCOPES, QUEUE_SORTS, TICKET_STATUSES, type Ticket } from "./schema";

export const asLocale = (l: string) => (l === "hi" ? "hi" : "en");

/** "T-1001 · Parcel never came": the ticket number and subject, the same in every language. */
export const ticketTitle = (x: Pick<Ticket, "ticket_no" | "subject">) =>
  `${x.ticket_no} · ${x.subject}`;

const linkClass =
  "inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Who has the ticket, in words: "You", a colleague's name, or a fallback when the staff list cannot load. */
function useAssigneeText() {
  const t = useTranslations("adminSupport");
  const me = useCurrentUserId().data;
  const staff = useSupportStaff().data ?? [];
  return (id: string | null | undefined) => {
    if (!id) return t("queue.unassigned");
    if (id === me) return t("controls.assignedToMeShort");
    const found = staff.find((s) => s.id === id);
    if (!found) return t("controls.assignedToOther");
    return found.name ?? t("controls.staffNoName", { suffix: id.slice(-4) });
  };
}

function Rows({ items }: { items: Ticket[] }) {
  const t = useTranslations("adminSupport");
  const locale = asLocale(useLocale());
  const category = useCategoryLabel();
  const assignee = useAssigneeText();
  const requester = (x: Ticket) =>
    t(`requester.${x.requester_type === "seller" ? "seller" : "customer"}`);
  const about = (x: Ticket) =>
    [
      x.order_no ? t("queue.aboutOrder", { orderNo: x.order_no }) : null,
      x.seller_name ? t("queue.aboutShop", { shop: x.seller_name }) : null,
    ]
      .filter(Boolean)
      .join(" · ") || "—";
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("queue.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(
                [
                  "ticket",
                  "requester",
                  "about",
                  "category",
                  "priority",
                  "status",
                  "assignee",
                  "raised",
                ] as const
              ).map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-medium">
                  {t(`queue.columns.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id} className="border-b border-border align-top last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/support/$ticketId"
                    params={{ ticketId: x.id }}
                    aria-label={t("queue.rowLabel", { ticketNo: x.ticket_no, subject: x.subject })}
                    className={linkClass}
                  >
                    {ticketTitle(x)}
                  </Link>
                </th>
                <td className="px-3 py-2">{requester(x)}</td>
                <td className="px-3 py-2">{about(x)}</td>
                <td className="px-3 py-2">{category(x.category)}</td>
                <td className="px-3 py-2">
                  <TicketPriorityChip priority={x.priority} />
                </td>
                <td className="px-3 py-2">
                  <TicketStatusChip status={x.status} />
                </td>
                <td className="px-3 py-2">{assignee(x.assigned_to)}</td>
                <td className="px-3 py-2 tabular-nums">{formatDateTime(x.created_at, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((x) => (
          <li key={x.id}>
            <Card className="space-y-1 p-3">
              <Link
                to="/support/$ticketId"
                params={{ ticketId: x.id }}
                aria-label={t("queue.rowLabel", { ticketNo: x.ticket_no, subject: x.subject })}
                className={linkClass + " font-medium"}
              >
                {ticketTitle(x)}
              </Link>
              <div className="flex flex-wrap gap-2">
                <TicketPriorityChip priority={x.priority} />
                <TicketStatusChip status={x.status} />
              </div>
              <p className="text-sm text-muted-foreground">
                {requester(x)} · {about(x)} · {category(x.category)}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("queue.raised", { when: formatDateTime(x.created_at, locale) })} ·{" "}
                {assignee(x.assigned_to)}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function Filters({ search }: { search: SupportSearch }) {
  const t = useTranslations("adminSupport");
  const navigate = useNavigate();
  const sellers = useSellerOptions();
  const go = (next: Record<string, unknown>) =>
    void navigate({ to: "/support", search: parseSupportSearch({ ...search, ...next }) });
  return (
    <div className="flex flex-wrap items-end gap-4">
      <Field label={t("queue.statusFilter")} className="w-full sm:w-56">
        {(c) => (
          <Select
            {...c}
            value={search.status ?? ""}
            onChange={(e) => go({ status: e.target.value || undefined })}
          >
            <option value="">{t("queue.allOpen")}</option>
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("queue.scopeFilter")} className="w-full sm:w-56">
        {(c) => (
          <Select
            {...c}
            value={search.scope ?? "all"}
            onChange={(e) => go({ scope: e.target.value })}
          >
            {QUEUE_SCOPES.map((s) => (
              <option key={s} value={s}>
                {t(`scope.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("queue.sortLabel")} className="w-full sm:w-56">
        {(c) => (
          <Select
            {...c}
            value={search.sort ?? "newest"}
            onChange={(e) => go({ sort: e.target.value })}
          >
            {QUEUE_SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`queue.sort.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("queue.sellerFilter")} className="w-full sm:w-64">
        {(c) => (
          <Select
            {...c}
            value={search.seller ?? ""}
            onChange={(e) => go({ seller: e.target.value || undefined })}
          >
            <option value="">{t("queue.allSellers")}</option>
            {/* A shop picked through the URL stays visible before the list has loaded. */}
            {search.seller && !sellers.data?.some((o) => o.seller_id === search.seller) ? (
              <option value={search.seller}>{t("queue.sellerUnknown")}</option>
            ) : null}
            {(sellers.data ?? []).map((o) => (
              <option key={o.seller_id} value={o.seller_id}>
                {o.display_name}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </div>
  );
}

/** The staff queue: newest ticket first by default, or urgent first then oldest (the order comes from the RPC). Filters and sort live in the URL. */
export function SupportView({ search: rawSearch }: { search: SupportSearch }) {
  const t = useTranslations("adminSupport");
  const search = parseSupportSearch(rawSearch);
  const q = useSupportQueue(
    search.status ?? null,
    search.scope ?? "all",
    search.seller ?? null,
    search.sort ?? "newest",
  );
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = !!(search.status || search.scope || search.seller); // the sort alone is not a filter

  let body;
  if (q.isError && !q.data) {
    body = (
      <DeskQueryError
        error={q.error}
        title={t("errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-2" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    ) : (
      <div className="h-64" aria-hidden="true" />
    );
  } else if (items.length === 0) {
    body = (
      <EmptyState
        title={filtered ? t("queue.empty") : t("queue.emptyAll")}
        hint={filtered ? t("queue.emptyFilteredHint") : t("queue.emptyHint")}
        secondaryAction={
          filtered ? (
            <Link to="/support" search={{}} className={buttonVariants({ variant: "outline" })}>
              {t("queue.clearFilters")}
            </Link>
          ) : undefined
        }
      />
    );
  } else {
    body = (
      <>
        <Rows items={items} />
        <QueueFooter
          status={t("queue.showing", { shown: items.length })}
          hasMore={q.hasNextPage}
          loading={q.isFetchingNextPage}
          failed={q.isFetchNextPageError}
          onMore={() => void q.fetchNextPage()}
          moreLabel={t("loadMore")}
          loadingLabel={t("loadingMore")}
          failedLabel={t("loadMoreFailed")}
        />
      </>
    );
  }

  return (
    <div className="space-y-4">
      <Filters search={search} />
      <div aria-busy={q.isFetching} className="space-y-4">
        {body}
      </div>
    </div>
  );
}

/** /support: the page (heading, intro and queue), at the same width as every other queue. */
export function SupportPage({ search }: { search: SupportSearch }) {
  const t = useTranslations("adminSupport");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <SupportView search={search} />
    </AdminPage>
  );
}
