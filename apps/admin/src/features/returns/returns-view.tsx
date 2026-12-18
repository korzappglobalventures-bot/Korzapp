import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  StatusChip,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import {
  DEFAULT_GROUP,
  RETURN_GROUPS,
  RETURNS_SEARCH_MAX,
  parseReturnsSearch,
  type ReturnGroup,
  type ReturnsSearch,
} from "./filters";
import { useReturnSellerOptions, useReturns } from "./hooks";
import type { ReturnItem } from "./schema";

/** Builds a `/returns` search object and omits undefined keys (exactOptionalPropertyTypes forbids `key: undefined`). */
function queueSearch(
  group: ReturnGroup | undefined,
  q: string | undefined,
  overdue = false,
  seller?: string,
): ReturnsSearch {
  const result: ReturnsSearch = {};
  if (overdue) result.overdue = true;
  else if (group && group !== DEFAULT_GROUP) result.group = group;
  if (q) result.q = q;
  if (seller) result.seller = seller;
  return result;
}

export function useReturnStatusLabel() {
  const t = useTranslations("adminReturns");
  return (status: string) =>
    t.has(`returnStatus.${status}` as never) ? t(`returnStatus.${status}` as never) : status;
}

export function useWhen() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (iso: string) => formatDateTime(iso, locale);
}

function Flags({ r }: { r: ReturnItem }) {
  const t = useTranslations("adminReturns");
  if (!r.has_fault && !r.rejected_fault && !r.refund_overdue)
    return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {r.has_fault ? (
        <span className="inline-flex items-center rounded-md border border-warning/50 bg-warning/10 px-2 py-0.5 text-sm font-medium">
          {t("flags.fault")}
        </span>
      ) : null}
      {r.refund_overdue ? (
        <span className="inline-flex items-center rounded-md border border-destructive/50 bg-destructive/10 px-2 py-0.5 text-sm font-medium text-destructive">
          {t("flags.refundOverdue")}
        </span>
      ) : null}
      {r.rejected_fault ? (
        <span className="inline-flex items-center rounded-md border border-destructive/50 bg-destructive/10 px-2 py-0.5 text-sm font-medium text-destructive">
          {t("flags.rejectedFault")}
        </span>
      ) : null}
    </span>
  );
}

const linkClass =
  "inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function Rows({ items }: { items: ReturnItem[] }) {
  const t = useTranslations("adminReturns");
  const statusLabel = useReturnStatusLabel();
  const when = useWhen();
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(["return", "order", "seller", "status", "items", "flags", "opened"] as const).map(
                (c) => (
                  <th
                    key={c}
                    scope="col"
                    className={cn("px-3 py-2 font-medium", c === "items" && "text-right")}
                  >
                    {t(`columns.${c}`)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.return_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/returns/$returnId"
                    params={{ returnId: r.return_id }}
                    aria-label={t("openLabel", { code: r.short_code })}
                    className={linkClass}
                  >
                    {r.short_code}
                  </Link>
                </th>
                <td className="px-3 py-2 tabular-nums">{r.order_no}</td>
                <td className="px-3 py-2">{r.seller_name ?? "—"}</td>
                <td className="px-3 py-2">
                  <StatusChip machine="return" status={r.status} label={statusLabel(r.status)} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.item_count}</td>
                <td className="px-3 py-2">
                  <Flags r={r} />
                </td>
                <td className="px-3 py-2 tabular-nums">{when(r.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((r) => (
          <li key={r.return_id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/returns/$returnId"
                  params={{ returnId: r.return_id }}
                  aria-label={t("openLabel", { code: r.short_code })}
                  className={cn(linkClass, "font-medium tabular-nums")}
                >
                  {r.short_code}
                </Link>
                <StatusChip machine="return" status={r.status} label={statusLabel(r.status)} />
              </div>
              <p className="text-sm text-muted-foreground">
                {r.order_no} · {r.seller_name ?? "—"} · {t("itemsCount", { count: r.item_count })}
              </p>
              <Flags r={r} />
              <p className="text-sm text-muted-foreground tabular-nums">{when(r.created_at)}</p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

function Controls({
  search,
  counts,
  overdueCount,
}: {
  search: ReturnsSearch;
  counts: Record<string, number> | undefined;
  overdueCount: number | null | undefined;
}) {
  const t = useTranslations("adminReturns");
  const navigate = useNavigate();
  const overdueOn = search.overdue === true;
  const active = overdueOn ? null : (search.group ?? DEFAULT_GROUP);
  const sellers = useReturnSellerOptions();
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-start gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("q");
          const q = typeof value === "string" ? value.trim() : "";
          void navigate({
            to: "/returns",
            search: queueSearch(
              search.group,
              q || undefined,
              search.overdue === true,
              search.seller,
            ),
          });
        }}
      >
        <Field label={t("searchLabel")} hint={t("searchHint")}>
          {(c) => (
            <Input
              {...c}
              type="search"
              name="q"
              autoComplete="off"
              maxLength={RETURNS_SEARCH_MAX}
              defaultValue={search.q ?? ""}
            />
          )}
        </Field>
        <Button type="submit" variant="outline" className="mt-7">
          {t("searchButton")}
        </Button>
      </form>
      <div className="flex items-center gap-2">
        <label htmlFor="return-seller" className="text-sm font-medium">
          {t("sellerFilterLabel")}
        </label>
        <select
          id="return-seller"
          value={search.seller ?? ""}
          onChange={(e) =>
            void navigate({
              to: "/returns",
              search: queueSearch(
                search.group,
                search.q,
                search.overdue === true,
                e.target.value || undefined,
              ),
            })
          }
          className="h-11 max-w-64 rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <option value="">{t("sellerFilterAll")}</option>
          {/* A seller picked through the URL stays visible before the list has loaded. */}
          {search.seller && !sellers.data?.some((o) => o.seller_id === search.seller) ? (
            <option value={search.seller}>{t("sellerFilterUnknown")}</option>
          ) : null}
          {(sellers.data ?? []).map((o) => (
            <option key={o.seller_id} value={o.seller_id}>
              {o.display_name}
            </option>
          ))}
        </select>
      </div>
      <div role="group" aria-label={t("groupLabel")} className="flex flex-wrap gap-2">
        {RETURN_GROUPS.map((g) => {
          const n =
            g === "all"
              ? counts
                ? Object.values(counts).reduce((a, b) => a + b, 0)
                : undefined
              : counts
                ? (counts[g] ?? 0)
                : undefined;
          return (
            <Link
              key={g}
              to="/returns"
              search={queueSearch(g, search.q, false, search.seller)}
              aria-current={active === g ? "true" : undefined}
              className={pillClass(active === g)}
            >
              {n === undefined
                ? t(`groups.${g}`)
                : t("groupWithCount", { label: t(`groups.${g}`), count: n })}
            </Link>
          );
        })}
        {typeof overdueCount === "number" ? (
          <Link
            to="/returns"
            search={queueSearch(undefined, search.q, true, search.seller)}
            aria-current={overdueOn ? "true" : undefined}
            className={pillClass(overdueOn)}
          >
            {t("groupWithCount", { label: t("overdueFilter"), count: overdueCount })}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/** /returns: the return requests of every shop, read from the database. Error before empty: a failed load never reads as "no returns". */
export function ReturnsView({ search: rawSearch }: { search: ReturnsSearch }) {
  const t = useTranslations("adminReturns");
  // The router merges unvalidated address params into `search`; read only what the parser accepts.
  const search = parseReturnsSearch(rawSearch);
  const q = useReturns(search);
  const showSkeleton = useDelayed(q.isPending);

  let body;
  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    body = (
      <EmptyState
        role="alert"
        title={t("errorTitle")}
        hint={forbidden ? t("errorForbidden") : t("errorHint")}
        action={
          forbidden ? undefined : <Button onClick={() => void q.refetch()}>{t("retry")}</Button>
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
  } else {
    const items = q.data.pages.flatMap((p) => p.items);
    body =
      items.length === 0 ? (
        <EmptyState
          title={search.q ? t("emptySearch") : search.seller ? t("emptySeller") : t("empty")}
          hint={search.q ? t("emptySearchHint") : t("emptyHint")}
        />
      ) : (
        <>
          <Rows items={items} />
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t("showing", { shown: items.length })}
          </p>
          {q.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="lg"
                disabled={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {q.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
              </Button>
            </div>
          ) : null}
        </>
      );
  }

  const counts = q.data?.pages[0]?.counts;
  const overdueCount = q.data?.pages[0]?.overdue_count;
  return (
    <div className="space-y-4">
      <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
        {t("notBuilt")}
      </p>
      <Controls search={search} counts={counts} overdueCount={overdueCount} />
      {body}
    </div>
  );
}
