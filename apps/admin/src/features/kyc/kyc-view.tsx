import {
  Button,
  buttonVariants,
  Card,
  ChevronRight,
  EmptyState,
  Skeleton,
  cn,
  useDelayed,
} from "@korza/ui";
import { GST_STATES } from "@korza/shared";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { activeStatus, KYC_STATUSES, type KycSearch } from "./filters";
import { useKycQueue } from "./hooks";
import type { KycItem } from "./schema";

const stateName = (code: string) => GST_STATES.find((s) => s.code === code)?.name ?? code;

function Tabs({ active }: { active: string }) {
  const t = useTranslations("onboarding");
  return (
    <nav aria-label={t("kyc.tabsLabel")} className="flex flex-wrap gap-2">
      {KYC_STATUSES.map((s) => (
        <Link
          key={s}
          to="/kyc"
          search={s === "kyc_pending" ? {} : { status: s }}
          aria-current={s === active ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium",
            s === active ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
          )}
        >
          {t(`kyc.tabs.${s}`)}
        </Link>
      ))}
    </nav>
  );
}

function useLabels() {
  const t = useTranslations("onboarding");
  return {
    segment: (v: string) =>
      t.has(`kyc.segment.${v}` as never) ? t(`kyc.segment.${v}` as never) : v,
    pan: (i: KycItem) =>
      i.pan_last4 ? t("kyc.masked", { last4: i.pan_last4 }) : t("kyc.notAdded"),
    docs: (i: KycItem) =>
      i.documents_pending > 0
        ? `${t("kyc.documentsCount", { count: i.document_count })} · ${t("kyc.documentsPending", { count: i.documents_pending })}`
        : t("kyc.documentsCount", { count: i.document_count }),
    age: (i: KycItem) => t("kyc.age", { hours: i.age_hours }),
  };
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
                  {i.created_by_is_agent ? (
                    <span className="ml-2 rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-normal">
                      {t("kyc.agent")}
                    </span>
                  ) : null}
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
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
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

/** /kyc: the reviewer's queue. Skeleton, error before empty (a failed or forbidden load never reads as "nothing waiting"), then rows. */
export function KycView({ search }: { search: KycSearch }) {
  const t = useTranslations("onboarding");
  const status = activeStatus(search);
  const q = useKycQueue(status);
  const showSkeleton = useDelayed(q.isPending);

  let body;
  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    body = (
      <EmptyState
        role="alert"
        title={t("kyc.errorTitle")}
        hint={forbidden ? t("kyc.errorForbidden") : t("kyc.errorHint")}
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
        <EmptyState title={t("kyc.empty")} />
      ) : (
        <>
          <Rows items={items} />
          {q.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="lg"
                disabled={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {q.isFetchingNextPage ? t("kyc.loadingMore") : t("kyc.loadMore")}
              </Button>
            </div>
          ) : null}
        </>
      );
  }

  return (
    <div className="space-y-4">
      <Tabs active={status} />
      {body}
    </div>
  );
}
