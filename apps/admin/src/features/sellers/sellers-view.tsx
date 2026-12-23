import {
  Button,
  Card,
  EmptyState,
  Field,
  FilterPills,
  FormMessage,
  Input,
  Select,
  Skeleton,
  StatusChip,
  formatDate,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useSegmentLabel } from "../kyc/kyc-view";
import { DeskQueryError } from "../shell/admin-page";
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
    return ordersT.has(key as never) ? ordersT(key as never) : humaniseCode(status);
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

function Rows({ items }: { items: SellerItem[] }) {
  const t = useTranslations("adminSellers");
  const statusLabel = useSellerStatusLabel();
  const segmentLabel = useSegmentLabel();
  const locale = useLocale() === "hi" ? "hi" : "en";
  const date = (iso: string) => formatDate(iso, locale);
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
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {s.display_name}
                  </Link>
                </th>
                <td className="px-3 py-2">{s.city ?? "—"}</td>
                <td className="px-3 py-2">{segmentLabel(s.tax_segment)}</td>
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
                {s.city ?? "—"} · {segmentLabel(s.tax_segment)} · {date(s.created_at)}
              </p>
              {s.verified_maker ? <VerifiedMakerBadge /> : null}
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

const ALL = "all" as const;

/**
 * Search first, then the filters, each group with a visible label (people-catalog-10, -11): the Search button sits on
 * the same row as the box and the hint runs under both; sort is a select, not a third row of pills.
 */
function Controls({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const segmentLabel = useSegmentLabel();
  const navigate = useNavigate();
  const go = (next: SellersSearch) => void navigate({ to: "/sellers", search: next });
  return (
    <div className="space-y-3">
      <form
        role="search"
        className="max-w-xl"
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("q");
          const q = typeof value === "string" ? value.trim() : "";
          go(directorySearch(search, { q: q || undefined }));
        }}
      >
        <Field label={t("directory.searchLabel")} hint={t("directory.searchHint")}>
          {(c) => (
            <div className="flex gap-2">
              <Input
                {...c}
                type="search"
                name="q"
                className="min-w-0 flex-1"
                maxLength={SELLERS_SEARCH_MAX}
                defaultValue={search.q ?? ""}
              />
              <Button type="submit" variant="outline" className="shrink-0">
                {t("directory.searchButton")}
              </Button>
            </div>
          )}
        </Field>
      </form>
      <FilterPills
        label={t("directory.statusFilterLabel")}
        options={[
          { value: ALL, label: t("directory.filterAll") },
          ...SELLER_STATUSES.map((v) => ({ value: v, label: t(`status.${v}`) })),
        ]}
        value={search.status ?? ALL}
        onValueChange={(v) => go(directorySearch(search, { status: v === ALL ? undefined : v }))}
      />
      <FilterPills
        label={t("directory.segmentFilterLabel")}
        options={[
          { value: ALL, label: t("directory.filterAll") },
          ...SELLER_SEGMENTS.map((v) => ({ value: v, label: segmentLabel(v) })),
        ]}
        value={search.segment ?? ALL}
        onValueChange={(v) => go(directorySearch(search, { segment: v === ALL ? undefined : v }))}
      />
      <Field label={t("directory.sortLabel")} className="max-w-xs">
        {(c) => (
          <Select
            {...c}
            value={search.sort ?? "newest"}
            onChange={(e) => {
              const sort = SELLER_SORTS.find((s) => s === e.target.value);
              go(directorySearch(search, { sort }));
            }}
          >
            {SELLER_SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`directory.sort.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </div>
  );
}

/**
 * /sellers: the post-KYC directory. Search and filters come first, the funnel after the list (people-catalog-8). Error
 * before empty: a failed or forbidden load never reads as "no sellers"; a failed "Load more" keeps the rows shown.
 */
export function SellersView({ search }: { search: SellersSearch }) {
  const t = useTranslations("adminSellers");
  const tStates = useTranslations("common.adminStates");
  const navigate = useNavigate();
  const q = useSellers(search);
  const showSkeleton = useDelayed(q.isPending);
  const filtered = Boolean(search.q || search.status || search.segment);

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
    body = (
      <div className={showSkeleton ? "space-y-2" : "invisible space-y-2"} aria-busy="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  } else {
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];
    const first = q.data?.pages[0];
    body =
      items.length === 0 ? (
        filtered ? (
          <EmptyState
            title={t("directory.empty")}
            hint={t("directory.emptyHint")}
            secondaryAction={
              <Button
                variant="outline"
                onClick={() => void navigate({ to: "/sellers", search: {} })}
              >
                {tStates("clearFilters")}
              </Button>
            }
          />
        ) : (
          <EmptyState title={t("directory.emptyAll")} hint={t("directory.emptyAllHint")} />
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
                size="lg"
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
    <div className="space-y-6">
      <Controls search={search} />
      {body}
      <FunnelPanel />
    </div>
  );
}
