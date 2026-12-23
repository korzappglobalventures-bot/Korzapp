import { Skeleton, humaniseCode } from "@korza/ui";
import { useTranslations } from "use-intl";
import { QueryError, SectionCard } from "./common";
import { useConsentSummary } from "./hooks";

export function ConsentSection() {
  const t = useTranslations("adminCompliance");
  const q = useConsentSummary();
  return (
    <SectionCard heading={t("consent.heading")} hint={t("consent.hint")}>
      {q.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {q.error ? <QueryError error={q.error} onRetry={() => void q.refetch()} /> : null}
      {q.data ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("consent.caption")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {(["purpose", "granted", "withdrawn", "changes"] as const).map((c) => (
                  <th key={c} scope="col" className="px-3 py-2 font-medium">
                    {t(`consent.columns.${c}` as never)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.purposes.map((p) => (
                <tr key={p.purpose} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {t.has(`consent.purposes.${p.purpose}` as never)
                      ? t(`consent.purposes.${p.purpose}` as never)
                      : humaniseCode(p.purpose)}
                  </th>
                  <td className="px-3 py-2 tabular-nums">{p.granted}</td>
                  <td className="px-3 py-2 tabular-nums">{p.withdrawn}</td>
                  <td className="px-3 py-2 tabular-nums">{p.changes_30d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">{t("consent.note")}</p>
    </SectionCard>
  );
}
