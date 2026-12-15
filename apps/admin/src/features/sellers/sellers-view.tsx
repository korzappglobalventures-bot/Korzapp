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
import { useLocale, useTranslations } from "use-intl";
import {
  SELLERS_SEARCH_MAX,
  SELLER_SEGMENTS,
  SELLER_SORTS,
  SELLER_STATUSES,
  type SellersSearch,
  type SellerSegment,
  type SellerSort,
  type SellerStatus,
} from "./filters";
import { FunnelPanel } from "./funnel-panel";
import { useSellers } from "./hooks";
import type { SellerItem } from "./schema";

/** Builds a `/sellers` search object, carrying the current filters forward and omitting undefined keys
 * (exactOptionalPropertyTypes forbids `key: undefined`). */
function directorySearch(
  search: SellersSearch,
  overrides: {
    status?: SellerStatus | undefined;
    segment?: SellerSegment | undefined;
    sort?: SellerSort | undefined;
    q?: string | undefined;
  } = {},
): SellersSearch {
  const status = "status" in overrides ? overrides.status : search.status;
  const segment = "segment" in overrides ? overrides.segment : search.segment;
  const sort = "sort" in overrides ? overrides.sort : search.sort;
  const q = "q" in overrides ? overrides.q : search.q;
  const result: SellersSearch = {};
  if (q) result.q = q;
  if (status) result.status = status;
  if (segment) result.segment = segment;
  if (sort && sort !== "newest") result.sort = sort;
  return result;
}

/** The seller's own self-view labels onboarding.status.badge differently; this is the admin's view of the same states. */
export function useSellerStatusLabel() {
  const ordersT = useTranslations("orders");
  return (status: string) => {
    const key = `status.seller.${status}`;
    return ordersT.has(key as never) ? ordersT(key as never) : status;
  };
}

export function VerifiedMakerBadge() {
  const t = useTranslations("adminSellers");
  return (
    <span className="inline-flex items-center rounded-md border border-success/50 bg-success/10 px-2 py-0.5 text-sm font-medium text-success">
      {t("directory.verifiedMaker")}
    </span>
  );
}

const segmentLabel = (t: ReturnType<typeof useTranslations>, segment: string) =>
  t.has(`segment.${segment}` as never) ? t(`segment.${segment}` as never) : segment;

function Rows({ items }: { items: SellerItem[] }) {
  const t = useTranslations("adminSellers");
  const statusLabel = useSellerStatusLabel();
  const locale = useLocale();
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", { dateStyle: "medium" });
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("directory.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(["seller", "city", "segment", "status", "flags", "created"] as const).map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-medium">
                  {t(`directory.columns.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.seller_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/sellers/$sellerId"
                    params={{ sellerId: s.seller_id }}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {s.display_name}
                  </Link>
                </th>
                <td className="px-3 py-2">{s.city ?? "—"}</td>
                <td className="px-3 py-2">{segmentLabel(t, s.tax_segment)}</td>
                <td className="px-3 py-2">
                  <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
                </td>
                <td className="px-3 py-2">
                  {s.verified_maker ? (
                    <VerifiedMakerBadge />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-3 py-2 tabular-nums">{date(s.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((s) => (
          <li key={s.seller_id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/sellers/$sellerId"
                  params={{ sellerId: s.seller_id }}
                  className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {s.display_name}
                </Link>
                <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
              </div>
              <p className="text-sm text-muted-foreground">
                {s.city ?? "—"} · {segmentLabel(t, s.tax_segment)} · {date(s.created_at)}
              </p>
              {s.verified_maker ? <VerifiedMakerBadge /> : null}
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

function Pills<V extends string>({
  label,
  values,
  current,
  text,
  hrefFor,
}: {
  label: string;
  values: readonly V[];
  current: V | undefined;
  text: (v: V) => string;
  hrefFor: (v: V | undefined) => SellersSearch;
}) {
  const t = useTranslations("adminSellers");
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      <Link
        to="/sellers"
        search={hrefFor(undefined)}
        aria-current={current === undefined ? "true" : undefined}
        className={pillClass(current === undefined)}
      >
        {t("directory.filterAll")}
      </Link>
      {values.map((v) => (
        <Link
          key={v}
          to="/sellers"
          search={hrefFor(v)}
          aria-current={current === v ? "true" : undefined}
          className={pillClass(current === v)}
        >
          {text(v)}
        </Link>
      ))}
    </div>
  );
}

function Controls({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const navigate = useNavigate();
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("q");
          const q = typeof value === "string" ? value.trim() : "";
          void navigate({ to: "/sellers", search: directorySearch(search, { q: q || undefined }) });
        }}
      >
        <Field label={t("directory.searchLabel")} hint={t("directory.searchHint")}>
          {(c) => (
            <Input
              {...c}
              type="search"
              name="q"
              maxLength={SELLERS_SEARCH_MAX}
              defaultValue={search.q ?? ""}
            />
          )}
        </Field>
        <Button type="submit" variant="outline">
          {t("directory.searchButton")}
        </Button>
      </form>
      <Pills
        label={t("directory.statusFilterLabel")}
        values={SELLER_STATUSES}
        current={search.status}
        text={(v) => t(`status.${v}`)}
        hrefFor={(status) => directorySearch(search, { status })}
      />
      <Pills
        label={t("directory.segmentFilterLabel")}
        values={SELLER_SEGMENTS}
        current={search.segment}
        text={(v) => t(`segment.${v}`)}
        hrefFor={(segment) => directorySearch(search, { segment })}
      />
      <div role="group" aria-label={t("directory.sortLabel")} className="flex flex-wrap gap-2">
        {SELLER_SORTS.map((sort) => {
          const active = (search.sort ?? "newest") === sort;
          return (
            <Link
              key={sort}
              to="/sellers"
              search={directorySearch(search, { sort })}
              aria-current={active ? "true" : undefined}
              className={pillClass(active)}
            >
              {t(`directory.sort.${sort}`)}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

/** /sellers: the post-KYC directory. Error before empty: a failed or forbidden load never reads as "no sellers". */
export function SellersView({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const q = useSellers(search);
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
    const first = q.data.pages[0];
    body =
      items.length === 0 ? (
        <EmptyState title={t("directory.empty")} hint={t("directory.emptyHint")} />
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
      <FunnelPanel />
      <Controls search={search} />
      {body}
    </div>
  );
}
