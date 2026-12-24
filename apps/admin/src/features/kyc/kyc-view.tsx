import {
  Button,
  buttonVariants,
  Card,
  ChevronRight,
  EmptyState,
  FilterPills,
  FormMessage,
  Skeleton,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { GST_STATES } from "@korza/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { activeStatus, KYC_STATUSES, type KycSearch, type KycStatus } from "./filters";
import { useKycQueue } from "./hooks";
import type { KycItem } from "./schema";
import { useWaitingLabel } from "./waiting";

/** A state's name; an unknown code shows a dash instead of a number (backlog people-catalog-2). */
export const stateName = (code: string | null | undefined) =>
  GST_STATES.find((s) => s.code === code)?.name ?? "—";

/** Tax segment words, one name everywhere (backlog people-catalog-4); an unknown code is humanised, never raw. */
export function useSegmentLabel() {
  const t = useTranslations("onboarding");
  return (v: string) =>
    t.has(`kyc.segment.${v}` as never) ? t(`kyc.segment.${v}` as never) : humaniseCode(v);
}

function StatusFilter({ active }: { active: KycStatus }) {
  const t = useTranslations("onboarding");
  const navigate = useNavigate();
  return (
    <FilterPills
      label={t("kyc.tabsLabel")}
      options={KYC_STATUSES.map((s) => ({ value: s, label: t(`kyc.tabs.${s}`) }))}
      value={active}
      onValueChange={(s) =>
        void navigate({ to: "/kyc", search: s === "kyc_pending" ? {} : { status: s } })
      }
    />
  );
}

function useLabels() {
  const t = useTranslations("onboarding");
  const segment = useSegmentLabel();
  const waiting = useWaitingLabel();
  return {
    segment,
    pan: (i: KycItem) =>
      i.pan_last4 ? t("kyc.masked", { last4: i.pan_last4 }) : t("kyc.notAdded"),
    docs: (i: KycItem) =>
      i.documents_pending > 0
        ? `${t("kyc.documentsCount", { count: i.document_count })} · ${t("kyc.documentsPending", { count: i.documents_pending })}`
        : t("kyc.documentsCount", { count: i.document_count }),
    age: (i: KycItem) => waiting(i.age_hours),
  };
}

function AgentChip() {
  const t = useTranslations("onboarding");
  return (
    <span className="ml-2 inline-flex rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-normal">
      {t("kyc.agent")}
    </span>
  );
}

function Rows({ items }: { items: KycItem[] }) {
  const t = useTranslations("onboarding");
  const l = useLabels();
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("kyc.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(["store", "segment", "state", "pan", "documents", "age"] as const).map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-medium">
                  {t(`kyc.columns.${c}`)}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 font-medium">
                {t("kyc.columns.action")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.seller_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/kyc/$sellerId"
                    params={{ sellerId: i.seller_id }}
                    className="inline-flex min-h-11 items-center underline-offset-2 hover:underline"
                  >
                    {i.display_name}
                  </Link>
                  {i.created_by_is_agent ? <AgentChip /> : null}
                </th>
                <td className="px-3 py-2">{l.segment(i.tax_segment)}</td>
                <td className="px-3 py-2">{stateName(i.home_state_code)}</td>
                <td className="px-3 py-2 tabular-nums">{l.pan(i)}</td>
                <td className="px-3 py-2">{l.docs(i)}</td>
                <td className="px-3 py-2 tabular-nums">{l.age(i)}</td>
                <td className="px-3 py-2">
                  <Link
                    to="/kyc/$sellerId"
                    params={{ sellerId: i.seller_id }}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    {t("kyc.review")}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((i) => (
          <li key={i.seller_id}>
            <Link
              to="/kyc/$sellerId"
              params={{ sellerId: i.seller_id }}
              className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card className="space-y-1 p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex min-h-11 items-center gap-1 font-medium">
                    {i.display_name}
                    <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                  </span>
                  <p className="text-sm tabular-nums text-muted-foreground">{l.age(i)}</p>
                </div>
                <p className="text-sm">
                  {l.segment(i.tax_segment)} · {stateName(i.home_state_code)}
                </p>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {t("kyc.columns.pan")}: {l.pan(i)}
                </p>
                <p className="text-sm text-muted-foreground">{l.docs(i)}</p>
                {i.created_by_is_agent ? (
                  <p className="text-sm text-muted-foreground">{t("kyc.agent")}</p>
                ) : null}
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * /kyc: the reviewer's queue. Error before empty (a failed or forbidden load never reads as "nothing waiting"); a failed
 * "Load more" keeps the rows already shown. The queue has no total, so the count says how many are shown.
 */
export function KycView({ search }: { search: KycSearch }) {
  const t = useTranslations("onboarding");
  const status = activeStatus(search);
  const q = useKycQueue(status);
  const showSkeleton = useDelayed(q.isPending);

  let body;
  if (q.isError && !q.data) {
    body = (
      <DeskQueryError
        error={q.error}
        title={t("kyc.errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  } else if (q.isPending) {
    body = (
      <div className="space-y-2" aria-busy="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className={`h-12 w-full ${showSkeleton ? "" : "invisible"}`} />
        ))}
      </div>
    );
  } else {
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];
    body =
      items.length === 0 ? (
        <EmptyState title={t("kyc.empty")} hint={t(`kyc.emptyHint.${status}`)} />
      ) : (
        <>
          <Rows items={items} />
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {q.hasNextPage
                ? t("kyc.showingMore", { count: items.length })
                : t("kyc.showing", { count: items.length })}
            </p>
            {q.isFetchNextPageError ? (
              <FormMessage tone="error">{t("kyc.loadMoreFailed")}</FormMessage>
            ) : null}
            {q.hasNextPage ? (
              <Button
                variant="outline"
                size="lg"
                loading={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {q.isFetchingNextPage ? t("kyc.loadingMore") : t("kyc.loadMore")}
              </Button>
            ) : null}
          </div>
        </>
      );
  }

  return (
    <div className="space-y-4">
      <StatusFilter active={status} />
      {body}
    </div>
  );
}
