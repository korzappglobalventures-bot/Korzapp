import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  FilterPills,
  FormMessage,
  Input,
  Select,
  Skeleton,
  StatusChip,
  buttonVariants,
  cn,
  formatDate,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { GST_STATES } from "@korza/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskForbidden } from "../shell/admin-page";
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
    t.has(`accountStatus.${status}` as never)
      ? t(`accountStatus.${status}` as never)
      : humaniseCode(status);
}

/** A date without a time in the page's language ("12 Dec 2026"); never a raw ISO string. */
export function useDateFormat() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (iso: string) => formatDate(iso, locale);
}

/**
 * "Jaipur, Rajasthan": the GST state code ("08") read as its name. A code that is not on the GST list is left out
 * when it is only digits (it would mean nothing to staff) and kept when it is a short letter code ("RJ").
 */
export function placeName(city: string | null | undefined, stateCode: string | null | undefined) {
  const state = stateCode
    ? (GST_STATES.find((s) => s.code === stateCode)?.name ??
      (/^\d+$/.test(stateCode) ? null : stateCode))
    : null;
  return [city, state].filter(Boolean).join(", ");
}

function Rows({ items }: { items: CustomerItem[] }) {
  const t = useTranslations("adminCustomers");
  const statusLabel = useCustomerStatusLabel();
  const date = useDateFormat();
  const place = (c: CustomerItem) => (c.city ? placeName(c.city, c.state_code) : "—");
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

const ALL = "all" as const;

function Controls({ search }: { search: CustomersSearch }) {
  const t = useTranslations("adminCustomers");
  const navigate = useNavigate();
  const sortId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <form
        role="search"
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
              const input = e.currentTarget.elements.namedItem("q");
              if (input instanceof HTMLInputElement) input.focus();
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
            <div className="flex max-w-xl items-start gap-2">
              <Input
                {...c}
                type="search"
                name="q"
                autoComplete="off"
                maxLength={CUSTOMERS_SEARCH_MAX}
                defaultValue={search.q ?? ""}
                className="max-w-md"
              />
              <Button type="submit" variant="outline">
                {t("searchButton")}
              </Button>
            </div>
          )}
        </Field>
      </form>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <FilterPills
          label={t("statusFilterLabel")}
          options={[
            { value: ALL, label: t("filterAll") },
            ...CUSTOMER_STATUSES.map((s) => ({ value: s, label: t(`accountStatus.${s}`) })),
          ]}
          value={search.status ?? ALL}
          onValueChange={(v) =>
            void navigate({
              to: "/customers",
              search: directorySearch(search, { status: v === ALL ? undefined : v }),
            })
          }
        />
        <div className="space-y-2">
          <label htmlFor={sortId} className="block text-sm font-medium text-muted-foreground">
            {t("sortLabel")}
          </label>
          <Select
            id={sortId}
            wrapperClassName="w-auto"
            value={search.sort ?? "newest"}
            onChange={(e) => {
              const sort = CUSTOMER_SORTS.find((s) => s === e.target.value) ?? "newest";
              void navigate({ to: "/customers", search: directorySearch(search, { sort }) });
            }}
          >
            {CUSTOMER_SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {t(`sort.${sort}`)}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

function errorState(t: ReturnType<typeof useTranslations>, err: Error) {
  const code = err.message;
  const detail = err instanceof CustomersApiError ? err.detail : undefined;
  if (code === "rate_limited")
    return { title: t("errorRateLimitedTitle"), hint: t("errorRateLimited"), retry: false };
  if (code === "invalid_input")
    return {
      title: t("errorInvalidTitle"),
      hint:
        detail && t.has(`searchProblem.${detail}` as never)
          ? t(`searchProblem.${detail}` as never)
          : t("errorInvalid"),
      retry: false,
    };
  return { title: t("errorTitle"), hint: t("errorHint"), retry: true };
}

/** /customers: the customer directory, read only. Error before empty: a failed or forbidden load never reads as "no customers". */
export function CustomersView({ search }: { search: CustomersSearch }) {
  const t = useTranslations("adminCustomers");
  const tStates = useTranslations("common.adminStates");
  const q = useCustomers(search);
  const showSkeleton = useDelayed(q.isPending);
  const filtered = Boolean(search.q || search.status);

  let body;
  if (q.isError && !q.data) {
    if (q.error.message === "forbidden") {
      body = <DeskForbidden hint={t("errorForbidden")} />;
    } else {
      const e = errorState(t, q.error);
      body = (
        <ErrorState
          title={e.title}
          hint={e.hint}
          headingLevel={2}
          retryLabel={e.retry ? t("retry") : undefined}
          onRetry={e.retry ? () => void q.refetch() : undefined}
          retrying={q.isRefetching}
        />
      );
    }
  } else if (q.isPending) {
    body = (
      <div className="space-y-2" aria-busy="true">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className={cn("h-14 w-full", !showSkeleton && "invisible")} />
        ))}
      </div>
    );
  } else {
    const items = q.data.pages.flatMap((p) => p.items);
    const first = q.data.pages[0];
    body =
      items.length === 0 ? (
        filtered ? (
          <EmptyState
            title={t("empty")}
            hint={t("emptyHint")}
            headingLevel={2}
            secondaryAction={
              <Link to="/customers" className={buttonVariants({ variant: "outline" })}>
                {tStates("clearFilters")}
              </Link>
            }
          />
        ) : (
          <EmptyState title={t("emptyAll")} hint={t("emptyAllHint")} headingLevel={2} />
        )
      ) : (
        <>
          <Rows items={items} />
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {first?.total_capped
                ? t("showingCapped", { shown: items.length, total: first.total })
                : t("showing", { shown: items.length, total: first?.total ?? items.length })}
            </p>
            {q.isFetchNextPageError ? (
              <FormMessage tone="error">{t("loadMoreFailed")}</FormMessage>
            ) : null}
            {q.hasNextPage ? (
              <Button
                variant="outline"
                loading={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {q.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
              </Button>
            ) : null}
          </div>
        </>
      );
  }

  return (
    <div className="space-y-4">
      <Controls search={search} />
      {body}
    </div>
  );
}
