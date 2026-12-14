import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PaginationNav,
  StatusChip,
  buttonVariants,
  cn,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { offsetForPage, PAGE_SIZE, type CustomersSearch } from "./filters";
import { searchCustomers, type CustomerRow } from "./mock";

/** Builds a `/customers` search object for a Link/navigate call, carrying the current query
 * forward and omitting any key whose value is undefined (exactOptionalPropertyTypes forbids
 * assigning `key: undefined` to an optional field, same convention as ../sellers/sellers-view.tsx). */
function customersSearch(
  search: CustomersSearch,
  overrides: { q?: string | undefined; page?: number } = {},
): CustomersSearch {
  const q = "q" in overrides ? overrides.q : search.q;
  const page = overrides.page;
  const result: CustomersSearch = {};
  if (q) result.q = q;
  if (page && page > 1) result.page = page;
  return result;
}

function SearchBox({ search }: { search: CustomersSearch }) {
  const t = useTranslations("adminCustomers");
  const navigate = useNavigate();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const value = new FormData(e.currentTarget).get("q");
        const q = typeof value === "string" ? value : "";
        void navigate({
          to: "/customers",
          search: customersSearch(search, { q: q.trim() || undefined }),
        });
      }}
    >
      <Field label={t("searchLabel")}>
        {(c) => <Input {...c} type="search" name="q" defaultValue={search.q ?? ""} />}
      </Field>
      <Button type="submit" variant="outline">
        {t("searchButton")}
      </Button>
    </form>
  );
}

function Rows({ items }: { items: CustomerRow[] }) {
  const t = useTranslations("adminCustomers");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.customer")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.location")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.orders")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.returnsDisputes")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.fraudFlag")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.status")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/customers/$customerId"
                    params={{ customerId: c.id }}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {c.name}
                  </Link>
                  <p className="font-normal text-muted-foreground tabular-nums">{c.maskedPhone}</p>
                </th>
                <td className="px-3 py-2">
                  {c.city}, {c.stateCode}
                </td>
                <td className="px-3 py-2 tabular-nums">{c.orderCount}</td>
                <td className="px-3 py-2 tabular-nums">{c.returnDisputeCount}</td>
                <td className="px-3 py-2">
                  {c.fraudFlag ? (
                    <span className="text-sm font-medium text-destructive">
                      {t("fraudFlagged")}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="customer_account"
                    status={c.accountStatus}
                    label={t(`accountStatus.${c.accountStatus}`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((c) => (
          <li key={c.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Link
                    to="/customers/$customerId"
                    params={{ customerId: c.id }}
                    className="font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {c.name}
                  </Link>
                  <p className="text-sm text-muted-foreground tabular-nums">{c.maskedPhone}</p>
                </div>
                <StatusChip
                  machine="customer_account"
                  status={c.accountStatus}
                  label={t(`accountStatus.${c.accountStatus}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {c.city}, {c.stateCode}
              </p>
              <p className="text-sm tabular-nums">
                {t("ordersCountLine", { count: c.orderCount })} ·{" "}
                {t("returnsDisputesCountLine", { count: c.returnDisputeCount })}
              </p>
              {c.fraudFlag ? (
                <p className="text-sm font-medium text-destructive">{t("fraudFlagged")}</p>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

export function CustomersView({ search }: { search: CustomersSearch }) {
  const t = useTranslations("adminCustomers");
  const page = search.page ?? 1;
  const offset = offsetForPage(page);
  const { items, total } = searchCustomers(search.q ?? "", offset, PAGE_SIZE);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < total;
  const btn = (off: boolean) =>
    cn(
      buttonVariants({ variant: "outline", size: "sm" }),
      "min-h-11 md:min-h-9",
      off && "invisible",
    );

  return (
    <div className="space-y-4">
      <SearchBox search={search} />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <>
          <Rows items={items} />
          <PaginationNav
            label={t("pager.label")}
            prev={{ href: "#", label: t("pager.previous") }}
            next={{ href: "#", label: t("pager.next") }}
            status={t("showing", { shown: offset + items.length, total })}
            renderLink={({ side }) =>
              side === "prev" ? (
                <Link
                  to="/customers"
                  search={customersSearch(search, { page: page - 1 })}
                  rel="prev"
                  className={btn(!hasPrev)}
                  aria-hidden={!hasPrev}
                  tabIndex={hasPrev ? undefined : -1}
                >
                  {t("pager.previous")}
                </Link>
              ) : (
                <Link
                  to="/customers"
                  search={customersSearch(search, { page: page + 1 })}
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
      )}
    </div>
  );
}
