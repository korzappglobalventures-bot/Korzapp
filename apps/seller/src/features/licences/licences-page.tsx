import { Button, Card, EmptyState, Skeleton, formatDate } from "@korza/ui";
import { useLocale, useTranslations } from "use-intl";
import { FssaiForm } from "./fssai-form";
import { useLicences } from "./hooks";

/** /settings/licences: what the shop's categories need and what Korza recorded. Read only; nothing here blocks selling. */
export function LicencesPage() {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useLicences();
  if (q.isError)
    return (
      <Card className="space-y-3 p-4" role="alert">
        <p>{t("sellerLicences.errorTitle")}</p>
        <Button variant="outline" onClick={() => void q.refetch()}>
          {t("sellerLicences.retry")}
        </Button>
      </Card>
    );
  if (q.isPending)
    return (
      <div aria-busy="true" className="space-y-2">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("sellerLicences.intro")}</p>
      <FssaiForm
        key={q.data.find((r) => r.code === "fssai")?.number ?? "none"}
        current={q.data.find((r) => r.code === "fssai")}
      />
      {q.data.length === 0 ? (
        <EmptyState title={t("sellerLicences.none")} />
      ) : (
        <ul className="space-y-2">
          {q.data.map((r) => (
            <li key={r.code}>
              <Card className="space-y-1 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">{r.name}</h2>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                      r.status === "verified"
                        ? "border-success text-success"
                        : r.status === "expired"
                          ? "border-destructive text-destructive"
                          : "border-border text-muted-foreground"
                    }`}
                  >
                    {t(`sellerLicences.status.${r.status}`)}
                  </span>
                </div>
                {r.required ? (
                  <p className="text-sm text-muted-foreground">
                    {t("sellerLicences.neededBy", { categories: r.categories.join(", ") })}
                  </p>
                ) : null}
                {r.number ? (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    {t("sellerLicences.numberLine", {
                      number: r.number,
                      expiry: r.expires_on
                        ? formatDate(r.expires_on, locale)
                        : t("sellerLicences.noExpiry"),
                    })}
                    {r.verified_at
                      ? ` · ${t("sellerLicences.verifiedAt", { at: formatDate(r.verified_at, locale) })}`
                      : ""}
                  </p>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
