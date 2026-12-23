import { Field, Select, Skeleton, humaniseCode } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { EXPORT_STATUSES } from "./dark-patterns";
import { PageFooter, QueryError, SectionCard, StateBadge, useDateFormat } from "./common";
import { useExports } from "./hooks";

export function ExportsSection() {
  const t = useTranslations("adminCompliance");
  const f = useDateFormat();
  const [status, setStatus] = useState<string | null>(null);
  const q = useExports(status);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const last = q.data?.pages[q.data.pages.length - 1];
  return (
    <SectionCard heading={t("exports.heading")} hint={t("exports.hint")}>
      <Field label={t("exports.filter")}>
        {(c) => (
          <Select
            {...c}
            wrapperClassName="sm:max-w-xs"
            value={status ?? ""}
            onChange={(e) => setStatus(e.target.value === "" ? null : e.target.value)}
          >
            <option value="">{t("filterAll")}</option>
            {EXPORT_STATUSES.map((s) => (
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
          {status ? t("filteredNone") : t("exports.none")}
        </p>
      ) : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("exports.caption")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {(["requested", "status", "ready", "expires", "attempts", "error"] as const).map(
                  (c) => (
                    <th key={c} scope="col" className="px-3 py-2 font-medium">
                      {t(`exports.columns.${c}` as never)}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.request_id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 tabular-nums">{f.date(e.requested_at)}</td>
                  <td className="px-3 py-2">
                    <StateBadge status={e.status} />
                  </td>
                  <td className="px-3 py-2 tabular-nums">{f.date(e.ready_at)}</td>
                  <td className="px-3 py-2 tabular-nums">{f.date(e.expires_at)}</td>
                  <td className="px-3 py-2 tabular-nums">{e.attempts}</td>
                  <td className="px-3 py-2">{e.error_code ? humaniseCode(e.error_code) : "—"}</td>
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
    </SectionCard>
  );
}
