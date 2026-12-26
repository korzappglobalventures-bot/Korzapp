import {
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  StatusChip,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { FieldVisitsPanel } from "../sellers/field-visits";
import { useSellerStatusLabel } from "../sellers/sellers-view";
import {
  AdminBack,
  AdminPage,
  DeskForbidden,
  DeskLoadError,
  isForbidden,
} from "../shell/admin-page";
import { QueueFooter } from "../shell/queue-footer";
import { fetchFieldSeller, fetchFieldSellers, type FieldCursor } from "./api";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input", "not_found"].includes(err.message) &&
  count < 1;

/** A field agent's own list of the shops they may visit: name, city and status, each linking to that shop's visit log. */
export function FieldVisitsListView() {
  const t = useTranslations("adminWave3Ops.fieldVisitsDesk");
  const statusLabel = useSellerStatusLabel();
  const [text, setText] = useState("");
  const query = text.trim();
  const q = useInfiniteQuery({
    queryKey: ["admin-field-sellers", query],
    queryFn: ({ pageParam }) => fetchFieldSellers(query, pageParam),
    initialPageParam: null as FieldCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });
  const showSkeleton = useDelayed(q.isPending);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <Field label={t("search")} hint={t("searchHint")}>
        {(c) => (
          <Input
            {...c}
            type="search"
            autoComplete="off"
            maxLength={80}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
      {q.isError && isForbidden(q.error) ? (
        <DeskForbidden />
      ) : q.isError && !q.data ? (
        <DeskLoadError
          title={t("loadError")}
          hint={t("loadErrorHint")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <Skeleton className="h-40 w-full" aria-busy="true" />
        ) : null
      ) : rows.length === 0 ? (
        <EmptyState title={query ? t("noMatch") : t("empty")} />
      ) : (
        <>
          <ul className="space-y-2" aria-label={t("listLabel")}>
            {rows.map((s) => (
              <li key={s.seller_id}>
                <Card className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{s.display_name}</p>
                    <p className="text-sm text-muted-foreground">{s.city ?? t("cityUnknown")}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
                    <Link
                      to="/field-visits/$sellerId"
                      params={{ sellerId: s.seller_id }}
                      className={buttonVariants({ variant: "outline" })}
                    >
                      {t("open")}
                      <span className="sr-only"> {s.display_name}</span>
                    </Link>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          <QueueFooter
            status={t("showing", { count: rows.length })}
            hasMore={q.hasNextPage}
            loading={q.isFetchingNextPage}
            failed={q.isFetchNextPageError}
            onMore={() => void q.fetchNextPage()}
            moreLabel={t("more")}
            loadingLabel={t("loadingMore")}
            failedLabel={t("moreFailed")}
          />
        </>
      )}
    </AdminPage>
  );
}

/** One shop's visit log for a field agent: the shop's name, city and status above the existing log and the form to add a visit. */
export function FieldVisitsSellerView({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminWave3Ops.fieldVisitsDesk");
  const statusLabel = useSellerStatusLabel();
  const q = useQuery({
    queryKey: ["admin-field-seller", sellerId],
    queryFn: () => fetchFieldSeller(sellerId),
    retry: noRetry,
  });
  const back = <AdminBack to="/field-visits">{t("back")}</AdminBack>;
  if (q.isError && isForbidden(q.error)) return <DeskForbidden headingLevel={1} />;
  if (q.isError)
    return (
      <AdminPage title={t("notFoundTitle")} back={back}>
        {q.error.message === "not_found" ? (
          <p className="text-sm text-muted-foreground">{t("notFoundHint")}</p>
        ) : (
          <DeskLoadError
            title={t("loadError")}
            hint={t("loadErrorHint")}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        )}
      </AdminPage>
    );
  const s = q.data;
  return (
    <AdminPage
      title={s ? s.display_name : t("title")}
      description={s ? (s.city ?? t("cityUnknown")) : undefined}
      back={back}
      meta={
        s ? (
          <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
        ) : undefined
      }
    >
      {s ? (
        <FieldVisitsPanel sellerId={sellerId} />
      ) : (
        <Skeleton className="h-40 w-full" aria-busy="true" />
      )}
    </AdminPage>
  );
}
