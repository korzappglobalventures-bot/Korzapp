import {
  Field,
  Select,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  humaniseCode,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { ERASURE_STATUSES } from "./dark-patterns";
import { PageFooter, QueryError, SectionCard, StateBadge, useDateFormat } from "./common";
import { useErasureDetail, useErasures } from "./hooks";
import type { ErasureItem } from "./schema";

function useBlockLabel() {
  const t = useTranslations("adminCompliance");
  return (key: string) =>
    t.has(`blockReason.${key}` as never) ? t(`blockReason.${key}` as never) : humaniseCode(key);
}

function DetailSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useTranslations("adminCompliance");
  const f = useDateFormat();
  const blockLabel = useBlockLabel();
  const q = useErasureDetail(id);
  const d = q.data;
  const rows: [string, string][] = d
    ? [
        [t("erasure.detail.requested"), f.dateTime(d.requested_at)],
        [t("erasure.detail.due"), f.dateTime(d.due_at)],
        [t("erasure.detail.completed"), f.dateTime(d.completed_at)],
        [t("erasure.detail.cancelled"), f.dateTime(d.cancelled_at)],
        [t("erasure.detail.attempts"), String(d.attempts)],
        [t("erasure.detail.lastError"), d.last_error ? humaniseCode(d.last_error) : "—"],
        [
          t("erasure.detail.phone"),
          d.phone_masked ?? (d.status === "completed" ? t("erasure.phoneErased") : "—"),
        ],
      ]
    : [];
  return (
    <Sheet open={id !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{t("erasure.detail.title")}</SheetTitle>
          <SheetDescription>{t("erasure.detail.audited")}</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-4">
          {q.isPending && id !== null ? <Skeleton className="h-40 w-full" /> : null}
          {q.error ? <QueryError error={q.error} onRetry={() => void q.refetch()} /> : null}
          {d ? (
            <>
              <StateBadge status={d.status} />
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {rows.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <section aria-labelledby="blocked-heading" className="space-y-1">
                <h3 id="blocked-heading" className="text-sm font-semibold">
                  {t("erasure.detail.lastBlocks")}
                </h3>
                {d.block_reasons.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("erasure.detail.noBlocks")}</p>
                ) : (
                  <ul className="list-disc pl-5 text-sm">
                    {d.block_reasons.map((r) => (
                      <li key={r}>{blockLabel(r)}</li>
                    ))}
                  </ul>
                )}
              </section>
              {d.blockers_now ? (
                <section aria-labelledby="blocked-now-heading" className="space-y-1">
                  <h3 id="blocked-now-heading" className="text-sm font-semibold">
                    {t("erasure.detail.blocksNow")}
                  </h3>
                  {d.blockers_now.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("erasure.detail.noBlocks")}</p>
                  ) : (
                    <ul className="list-disc pl-5 text-sm">
                      {d.blockers_now.map((r) => (
                        <li key={r}>{blockLabel(r)}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}
              <p className="text-sm text-muted-foreground">{t("erasure.detail.noActions")}</p>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function ErasureSection() {
  const t = useTranslations("adminCompliance");
  const f = useDateFormat();
  const blockLabel = useBlockLabel();
  const [status, setStatus] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useErasures(status);
  const items: ErasureItem[] = q.data?.pages.flatMap((p) => p.items) ?? [];
  const last = q.data?.pages[q.data.pages.length - 1];
  return (
    <SectionCard heading={t("erasure.heading")} hint={t("erasure.hint")}>
      <Field label={t("erasure.filter")}>
        {(c) => (
          <Select
            {...c}
            wrapperClassName="sm:max-w-xs"
            value={status ?? ""}
            onChange={(e) => setStatus(e.target.value === "" ? null : e.target.value)}
          >
            <option value="">{t("filterAll")}</option>
            {ERASURE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}` as never)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {q.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {q.error ? <QueryError error={q.error} onRetry={() => void q.refetch()} /> : null}
      {q.data && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {status ? t("filteredNone") : t("erasure.none")}
        </p>
      ) : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("erasure.caption")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {(
                  ["requested", "due", "status", "attempts", "blocked", "phone", "open"] as const
                ).map((c) => (
                  <th key={c} scope="col" className="px-3 py-2 font-medium">
                    {t(`erasure.columns.${c}` as never)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.request_id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 tabular-nums">{f.date(e.requested_at)}</td>
                  <td className="px-3 py-2 tabular-nums">{f.date(e.due_at)}</td>
                  <td className="px-3 py-2">
                    <StateBadge status={e.status} />
                  </td>
                  <td className="px-3 py-2 tabular-nums">{e.attempts}</td>
                  <td className="px-3 py-2">
                    {e.block_reasons.length === 0
                      ? "—"
                      : e.block_reasons.map(blockLabel).join(", ")}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{e.phone_masked ?? "—"}</td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      className="relative inline-flex min-h-11 items-center rounded-sm px-1 text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                      onClick={() => setOpenId(e.request_id)}
                    >
                      {t("erasure.open")}
                      <span className="sr-only"> {f.date(e.requested_at)}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {last ? (
        <PageFooter
          shown={items.length}
          total={last.total}
          capped={last.total_capped}
          hasNext={q.hasNextPage}
          loading={q.isFetchingNextPage}
          onMore={() => void q.fetchNextPage()}
        />
      ) : null}
      <DetailSheet id={openId} onClose={() => setOpenId(null)} />
    </SectionCard>
  );
}
