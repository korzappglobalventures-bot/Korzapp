import { Button, Card, EmptyState, FilterPills, Skeleton, formatDate, useDelayed } from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { activeTab, MAKER_STATUSES, type MakerSearch, type MakerStatusTab } from "./filters";
import { useMakerQueue } from "./hooks";
import type { MakerItem } from "./schema";

const DASH = "—";
const ROW_LINK =
  "inline-flex min-h-11 items-center underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function useText() {
  const t = useTranslations("adminMaker");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return {
    method: (m: string) =>
      t.has(`methods.${m}` as never) ? t(`methods.${m}` as never) : t("methods.other"),
    date: (iso: string | null) => (iso ? formatDate(iso, locale) || DASH : DASH),
    evidence: (i: MakerItem) =>
      [
        t("evidenceCount", { photos: i.photos }),
        i.has_location ? t("evidenceLocation") : null,
        i.has_video_link ? t("evidenceVideo") : null,
      ]
        .filter(Boolean)
        .join(" · "),
  };
}

/** The badge date means something only for an approved or withdrawn request. */
const showsBadge = (status: MakerStatusTab) => status === "passed" || status === "revoked";

function Rows({ items, status }: { items: MakerItem[]; status: MakerStatusTab }) {
  const t = useTranslations("adminMaker");
  const x = useText();
  const columns = (["shop", "method", "evidence", "requested", "badge"] as const).filter(
    (c) => c !== "badge" || showsBadge(status),
  );
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {columns.map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-medium">
                  {t(`columns.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link to="/maker-verifications/$id" params={{ id: i.id }} className={ROW_LINK}>
                    {i.shop}
                  </Link>
                  {i.status === "pending" && !i.can_decide ? (
                    <span className="ml-2 rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-normal">
                      {t("ownRequestNote")}
                    </span>
                  ) : null}
                </th>
                <td className="px-3 py-2">{x.method(i.method)}</td>
                <td className="px-3 py-2">{x.evidence(i)}</td>
                <td className="px-3 py-2 tabular-nums">{x.date(i.requested_at)}</td>
                {showsBadge(status) ? (
                  <td className="px-3 py-2 tabular-nums">{x.date(i.badge_valid_to)}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((i) => (
          <li key={i.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/maker-verifications/$id"
                  params={{ id: i.id }}
                  className={`${ROW_LINK} font-medium`}
                >
                  {i.shop}
                </Link>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {x.date(i.requested_at)}
                </p>
              </div>
              <p className="text-sm">{x.method(i.method)}</p>
              <p className="text-sm text-muted-foreground">{x.evidence(i)}</p>
              {showsBadge(status) ? (
                <p className="text-sm text-muted-foreground">
                  {t("columns.badge")}: {x.date(i.badge_valid_to)}
                </p>
              ) : null}
              {i.status === "pending" && !i.can_decide ? (
                <p className="text-sm text-muted-foreground">{t("ownRequestNote")}</p>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

/** /maker-verifications: the reviewer's queue. Error before empty (a failed or forbidden load never reads as "nothing waiting"). */
export function MakerQueueView({ search }: { search: MakerSearch }) {
  const t = useTranslations("adminMaker");
  const navigate = useNavigate();
  const status = activeTab(search);
  const q = useMakerQueue(status);
  const showSkeleton = useDelayed(q.isPending);

  let body;
  if (q.isError && !q.data) {
    body = (
      <DeskQueryError
        error={q.error}
        title={t("errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  } else if (q.isPending) {
    body = (
      <div className="space-y-2" aria-busy="true">
        {showSkeleton
          ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11 w-full" />)
          : null}
      </div>
    );
  } else {
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];
    body =
      items.length === 0 ? (
        <EmptyState title={t("empty")} hint={t(`emptyHint.${status}`)} />
      ) : (
        <>
          <Rows items={items} status={status} />
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm text-muted-foreground" role="status">
              {t("showing", { count: items.length })}
            </p>
            {q.hasNextPage ? (
              <Button
                variant="outline"
                loading={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {q.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
              </Button>
            ) : null}
            {q.isFetchNextPageError ? (
              <p role="alert" className="text-sm text-destructive">
                {t("loadMoreFailed")}
              </p>
            ) : null}
          </div>
        </>
      );
  }
  return (
    <div className="space-y-4">
      <FilterPills
        label={t("tabsLabel")}
        options={MAKER_STATUSES.map((s) => ({ value: s, label: t(`tabs.${s}`) }))}
        value={status}
        onValueChange={(s) =>
          void navigate({
            to: "/maker-verifications",
            search: s === "pending" ? {} : { status: s },
          })
        }
      />
      {body}
    </div>
  );
}
