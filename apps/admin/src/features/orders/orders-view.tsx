import { formatPaise } from "@korza/shared";
import {
  Card,
  EmptyState,
  Field,
  PaginationNav,
  Select,
  Skeleton,
  StatusChip,
  buttonVariants,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { AdminPage, DeskQueryError } from "../shell/admin-page";
import {
  ORDER_STATUS_FILTERS,
  parseOrdersSearch,
  type OrdersSearch,
  type OrderStatusFilter,
} from "./filters";
import { useAdminOrders, useOrderSellerOptions, useOrderStatusLabel } from "./hooks";
import type { AdminOrder } from "./schema";

const useListLocale = () => (useLocale() === "hi" ? "hi" : "en");

function Filters({
  status,
  seller,
}: {
  status: OrderStatusFilter | undefined;
  seller: string | undefined;
}) {
  const t = useTranslations("orders");
  const label = useOrderStatusLabel();
  const navigate = useNavigate();
  const sellers = useOrderSellerOptions();
  return (
    <div className="flex flex-wrap items-end gap-4">
      <Field label={t("admin.filterLabel")} className="w-full sm:w-64">
        {(c) => (
          <Select
            {...c}
            value={status ?? ""}
            onChange={(e) => {
              const next = ORDER_STATUS_FILTERS.find((s) => s === e.target.value);
              void navigate({
                to: "/orders",
                search: { ...(next ? { status: next } : {}), ...(seller ? { seller } : {}) },
              });
            }}
          >
            <option value="">{t("admin.filterAll")}</option>
            {ORDER_STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("admin.sellerFilterLabel")} className="w-full sm:w-64">
        {(c) => (
          <Select
            {...c}
            value={seller ?? ""}
            onChange={(e) => {
              const next = e.target.value;
              void navigate({
                to: "/orders",
                search: { ...(status ? { status } : {}), ...(next ? { seller: next } : {}) },
              });
            }}
          >
            <option value="">{t("admin.sellerFilterAll")}</option>
            {/* A seller picked through the URL stays visible even before the list has loaded. */}
            {seller && !sellers.data?.some((o) => o.seller_id === seller) ? (
              <option value={seller}>{t("admin.sellerFilterUnknown")}</option>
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

function Rows({ items }: { items: AdminOrder[] }) {
  const t = useTranslations("orders");
  const label = useOrderStatusLabel();
  const locale = useListLocale();
  const sellerLabel = (o: AdminOrder) =>
    o.seller_name ?? (o.seller_count > 1 ? t("admin.severalSellers") : t("admin.notProvided"));
  const fulfil = (o: AdminOrder) =>
    t("admin.fulfilment", { shipments: o.shipment_count, sellers: o.seller_count });
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("admin.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("admin.columns.orderNo")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("admin.columns.status")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("admin.columns.seller")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("admin.columns.payment")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t("admin.columns.total")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("admin.columns.fulfilment")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("admin.columns.placed")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => (
              <tr key={o.order_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  <Link
                    to="/orders/$orderId"
                    params={{ orderId: o.order_id }}
                    aria-label={t("admin.detail.openLabel", { orderNo: o.order_no })}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {o.order_no}
                  </Link>
                </th>
                <td className="px-3 py-2">
                  <StatusChip machine="order" status={o.status} label={label(o.status)} />
                </td>
                <td className="px-3 py-2">{sellerLabel(o)}</td>
                <td className="px-3 py-2">{t(`paymentMethod.${o.payment_method}`)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatPaise(o.grand_total_paise, locale)}
                </td>
                <td className="px-3 py-2 tabular-nums">{fulfil(o)}</td>
                <td className="px-3 py-2 tabular-nums">{formatDateTime(o.placed_at, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((o) => (
          <li key={o.order_id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/orders/$orderId"
                  params={{ orderId: o.order_id }}
                  aria-label={t("admin.detail.openLabel", { orderNo: o.order_no })}
                  className="inline-flex min-h-11 items-center font-medium tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {o.order_no}
                </Link>
                <StatusChip machine="order" status={o.status} label={label(o.status)} />
              </div>
              <p className="text-sm tabular-nums">
                {formatPaise(o.grand_total_paise, locale)} ·{" "}
                {t(`paymentMethod.${o.payment_method}`)}
              </p>
              <p className="text-sm text-muted-foreground">
                {sellerLabel(o)} · {fulfil(o)}
              </p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatDateTime(o.placed_at, locale)}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

export function OrdersView({ search }: { search: OrdersSearch }) {
  const t = useTranslations("orders");
  // The router merges unvalidated address params into `search`; read only what the parser accepts.
  const { status, seller, page = 1 } = parseOrdersSearch(search);
  const q = useAdminOrders(status, page, seller);
  const showSkeleton = useDelayed(q.isPending);

  let body;
  // Error before empty, so a failed or forbidden load never reads as "no orders".
  if (q.isError) {
    body = (
      <DeskQueryError
        error={q.error}
        title={t("admin.errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    ) : (
      <div className="h-72" aria-hidden="true" />
    );
  } else if (q.data.items.length === 0) {
    const filtered = !!(status || seller);
    body = (
      <EmptyState
        title={filtered ? t("admin.emptyFiltered") : t("admin.empty")}
        hint={filtered ? t("admin.emptyFilteredHint") : t("admin.emptyHint")}
        secondaryAction={
          filtered ? (
            <Link to="/orders" search={{}} className={buttonVariants({ variant: "outline" })}>
              {t("admin.clearFilters")}
            </Link>
          ) : undefined
        }
      />
    );
  } else {
    const { total, offset, items } = q.data;
    const hasPrev = page > 1;
    const hasNext = offset + items.length < total;
    const btn = (off: boolean) =>
      cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11", off && "invisible");
    body = (
      <>
        <Rows items={items} />
        <PaginationNav
          label={t("pager.label")}
          prev={{ href: "#", label: t("pager.previous") }}
          next={{ href: "#", label: t("pager.next") }}
          status={t("admin.showing", { shown: offset + items.length, total })}
          renderLink={({ side }) =>
            side === "prev" ? (
              <Link
                to="/orders"
                search={{
                  ...(status ? { status } : {}),
                  ...(seller ? { seller } : {}),
                  ...(page > 2 ? { page: page - 1 } : {}),
                }}
                rel="prev"
                className={btn(!hasPrev)}
                aria-hidden={!hasPrev}
                tabIndex={hasPrev ? undefined : -1}
              >
                {t("pager.previous")}
              </Link>
            ) : (
              <Link
                to="/orders"
                search={{
                  ...(status ? { status } : {}),
                  ...(seller ? { seller } : {}),
                  page: page + 1,
                }}
                rel="next"
                className={btn(!hasNext)}
                aria-hidden={!hasNext}
                tabIndex={hasNext ? undefined : -1}
              >
                {t("pager.next")}
              </Link>
            )
          }
        />
      </>
    );
  }

  return (
    <div className="space-y-4">
      <Filters status={status} seller={seller} />
      <div aria-live="polite" aria-busy={q.isFetching} className="space-y-4">
        {q.isPending ? <p className="sr-only">{t("loading")}</p> : null}
        {body}
      </div>
    </div>
  );
}

/** /orders: the page (heading, intro and list). Also drawn behind an open order's sheet, with the list's last filters. */
export function OrdersPage({ search }: { search: OrdersSearch }) {
  const t = useTranslations("orders");
  return (
    <AdminPage title={t("admin.title")} description={t("admin.intro")}>
      <OrdersView search={search} />
    </AdminPage>
  );
}
