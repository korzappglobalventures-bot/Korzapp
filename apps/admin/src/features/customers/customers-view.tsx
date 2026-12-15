import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  StatusChip,
  cn,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  classifySearch,
  CUSTOMER_SORTS,
  CUSTOMER_STATUSES,
  CUSTOMERS_SEARCH_MAX,
  type CustomersSearch,
  type CustomerSort,
  type CustomerStatus,
} from "./filters";
import { useCustomers } from "./hooks";
import type { CustomerItem } from "./schema";
import { CustomersApiError } from "./api";

/** Builds a `/customers` search object, carrying the current filters forward and omitting undefined keys
 * (exactOptionalPropertyTypes forbids `key: undefined`). */
function directorySearch(
  search: CustomersSearch,
  overrides: {
    status?: CustomerStatus | undefined;
    sort?: CustomerSort | undefined;
    q?: string | undefined;
  } = {},
): CustomersSearch {
  const status = "status" in overrides ? overrides.status : search.status;
  const sort = "sort" in overrides ? overrides.sort : search.sort;
  const q = "q" in overrides ? overrides.q : search.q;
  const result: CustomersSearch = {};
  if (q) result.q = q;
  if (status) result.status = status;
  if (sort && sort !== "newest") result.sort = sort;
  return result;
}

export function useCustomerStatusLabel() {
  const t = useTranslations("adminCustomers");
  return (status: string) =>
    t.has(`accountStatus.${status}` as never) ? t(`accountStatus.${status}` as never) : status;
}

export function useDateFormat() {
  const locale = useLocale();
  const tag = locale === "hi" ? "hi-IN" : "en-IN";
  return (iso: string) => new Date(iso).toLocaleDateString(tag, { dateStyle: "medium" });
}

function Rows({ items }: { items: CustomerItem[] }) {
  const t = useTranslations("adminCustomers");
  const statusLabel = useCustomerStatusLabel();
  const date = useDateFormat();
  const place = (c: CustomerItem) =>
    c.city ? `${c.city}, ${c.state_code ?? ""}`.replace(/, $/, "") : "—";
  const name = (c: CustomerItem) => c.display_name ?? t("noName");
  const linkClass =
    "rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(["customer", "phone", "location", "orders", "status", "created"] as const).map(
                (c) => (
                  <th
                    key={c}
                    scope="col"
                    className={cn("px-3 py-2 font-medium", c === "orders" && "text-right")}
                  >
                    {t(`columns.${c}`)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.customer_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/customers/$customerId"
                    params={{ customerId: c.customer_id }}
                    className={cn(
                      "inline-flex min-h-11 items-center",
                      linkClass,
                      !c.display_name && "text-muted-foreground",
                    )}
                  >
                    {name(c)}
                  </Link>
                </th>
                <td className="px-3 py-2 tabular-nums">{c.phone_masked ?? "—"}</td>
                <td className="px-3 py-2">{place(c)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{c.orders}</td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="customer_account"
                    status={c.status}
                    label={statusLabel(c.status)}
                  />
                </td>
                <td className="px-3 py-2 tabular-nums">{date(c.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((c) => (
          <li key={c.customer_id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/customers/$customerId"
                  params={{ customerId: c.customer_id }}
                  className={cn("inline-flex min-h-11 items-center font-medium", linkClass)}
                >
                  {name(c)}
                </Link>
                <StatusChip
                  machine="customer_account"
                  status={c.status}
                  label={statusLabel(c.status)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {c.phone_masked ?? "—"} · {place(c)} · {t("ordersCount", { count: c.orders })} ·{" "}
                {date(c.created_at)}
              </p>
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

function Controls({ search }: { search: CustomersSearch }) {
  const t = useTranslations("adminCustomers");
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-start gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("q");
          const q = typeof value === "string" ? value.trim() : "";
          if (q) {
            const c = classifySearch(q);
            if ("problem" in c) {
              // refused here first: no call, no audit row, no use of the hourly limit
              setProblem(t(`searchProblem.${c.problem}`));
              return;
            }
          }
          setProblem(null);
          void navigate({
            to: "/customers",
            search: directorySearch(search, { q: q || undefined }),
          });
        }}
      >
        <Field
          label={t("searchLabel")}
          hint={t("searchHint")}
          {...(problem ? { error: problem } : {})}
        >
          {(c) => (
            <Input
              {...c}
              type="search"
              name="q"
              autoComplete="off"
              maxLength={CUSTOMERS_SEARCH_MAX}
              defaultValue={search.q ?? ""}
            />
          )}
        </Field>
        <Button type="submit" variant="outline" className="mt-7">
          {t("searchButton")}
        </Button>
      </form>
      <div role="group" aria-label={t("statusFilterLabel")} className="flex flex-wrap gap-2">
        <Link
          to="/customers"
          search={directorySearch(search, { status: undefined })}
          aria-current={search.status === undefined ? "true" : undefined}
          className={pillClass(search.status === undefined)}
        >
          {t("filterAll")}
        </Link>
        {CUSTOMER_STATUSES.map((s) => (
          <Link
            key={s}
            to="/customers"
            search={directorySearch(search, { status: s })}
            aria-current={search.status === s ? "true" : undefined}
            className={pillClass(search.status === s)}
          >
            {t(`accountStatus.${s}`)}
          </Link>
        ))}
      </div>
      <div role="group" aria-label={t("sortLabel")} className="flex flex-wrap gap-2">
        {CUSTOMER_SORTS.map((sort) => {
          const active = (search.sort ?? "newest") === sort;
          return (
            <Link
              key={sort}
              to="/customers"
              search={directorySearch(search, { sort })}
              aria-current={active ? "true" : undefined}
              className={pillClass(active)}
            >
              {t(`sort.${sort}`)}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function errorText(t: ReturnType<typeof useTranslations>, err: Error) {
  const code = err.message;
  const detail = err instanceof CustomersApiError ? err.detail : undefined;
  if (code === "forbidden") return { hint: t("errorForbidden"), retry: false };
  if (code === "rate_limited") return { hint: t("errorRateLimited"), retry: false };
  if (code === "invalid_input")
    return {
      hint:
        detail && t.has(`searchProblem.${detail}` as never)
          ? t(`searchProblem.${detail}` as never)
          : t("errorInvalid"),
      retry: false,
    };
  return { hint: t("errorHint"), retry: true };
}

/** /customers: the customer directory, read only. Error before empty: a failed or forbidden load never reads as "no customers". */
export function CustomersView({ search }: { search: CustomersSearch }) {
  const t = useTranslations("adminCustomers");
  const q = useCustomers(search);
  const showSkeleton = useDelayed(q.isPending);

  let body;
  if (q.isError) {
    const e = errorText(t, q.error);
    body = (
      <EmptyState
        role="alert"
        title={t("errorTitle")}
        hint={e.hint}
        action={
          e.retry ? <Button onClick={() => void q.refetch()}>{t("retry")}</Button> : undefined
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
    const first = q.data.pages[0];
    body =
      items.length === 0 ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <>
          <Rows items={items} />
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {first?.total_capped
              ? t("showingCapped", { shown: items.length, total: first.total })
              : t("showing", { shown: items.length, total: first?.total ?? items.length })}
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

  return (
    <div className="space-y-4">
      <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
        {t("readOnlyNote")}
      </p>
      <Controls search={search} />
      {body}
    </div>
  );
}
