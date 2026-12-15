import { Button, Card, EmptyState, Skeleton, cn, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { activeTab, MAKER_STATUSES, type MakerSearch } from "./filters";
import { useMakerQueue } from "./hooks";
import type { MakerItem } from "./schema";

function Tabs({ active }: { active: string }) {
  const t = useTranslations("adminMaker");
  return (
    <nav aria-label={t("tabsLabel")} className="flex flex-wrap gap-2">
      {MAKER_STATUSES.map((s) => (
        <Link
          key={s}
          to="/maker-verifications"
          search={s === "pending" ? {} : { status: s }}
          aria-current={s === active ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            s === active ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
          )}
        >
          {t(`tabs.${s}`)}
        </Link>
      ))}
    </nav>
  );
}

function useText() {
  const t = useTranslations("adminMaker");
  const locale = useLocale();
  return {
    method: (m: string) => (t.has(`methods.${m}` as never) ? t(`methods.${m}` as never) : m),
    date: (iso: string | null) =>
      iso
        ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(
            locale === "hi" ? "hi-IN" : "en-IN",
            { dateStyle: "medium" },
          )
        : "",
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

function Rows({ items }: { items: MakerItem[] }) {
  const t = useTranslations("adminMaker");
  const x = useText();
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(["shop", "method", "evidence", "requested", "badge"] as const).map((c) => (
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
                  <Link
                    to="/maker-verifications/$id"
                    params={{ id: i.id }}
                    className="inline-flex min-h-11 items-center underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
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
                <td className="px-3 py-2 tabular-nums">{x.date(i.badge_valid_to)}</td>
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
                  className="inline-flex min-h-11 items-center font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {i.shop}
                </Link>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {x.date(i.requested_at)}
                </p>
              </div>
              <p className="text-sm">{x.method(i.method)}</p>
              <p className="text-sm text-muted-foreground">{x.evidence(i)}</p>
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
  const status = activeTab(search);
  const q = useMakerQueue(status);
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
        <EmptyState title={t("empty")} />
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
                {q.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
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
