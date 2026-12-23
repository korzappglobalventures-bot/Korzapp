import { Card, Skeleton, useDelayed } from "@korza/ui";
import { useLocale, useTranslations } from "use-intl";
import { useSellerFunnel } from "./hooks";
import type { SellerFunnel } from "./schema";

type Stage = { key: string; count: number | null };

/** The stages, in the PRD order: lead, KYC, first listing, live with 5 products, first sale (docs/03-PRD.md 4.3). */
function stages(f: SellerFunnel): Stage[] {
  return [
    { key: "lead", count: f.lead },
    { key: "kycSubmitted", count: f.kyc_submitted },
    { key: "kycApproved", count: f.kyc_approved },
    { key: "firstListing", count: f.first_listing },
    { key: "live5", count: f.live_5_products },
    { key: "firstSale", count: f.first_sale },
  ];
}

/** Share of the previous stage that has a number. A stage with no number (lead) or a previous count of 0 has no share. */
export function shares(list: Stage[]): (number | null)[] {
  return list.map((s, i) => {
    const prev = list[i - 1];
    if (s.count === null || !prev || prev.count === null || prev.count === 0) return null;
    return Math.round((s.count / prev.count) * 100);
  });
}

function Panel({ f }: { f: SellerFunnel }) {
  const t = useTranslations("adminSellers");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN");
  const list = stages(f);
  const pct = shares(list);
  const max = Math.max(1, ...list.map((s) => s.count ?? 0));
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("funnel.heading")}</h2>
      <table className="w-full text-sm">
        <caption className="sr-only">{t("funnel.tableLabel")}</caption>
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th scope="col" className="py-1 pr-3 font-medium">
              {t("funnel.columns.stage")}
            </th>
            <th scope="col" className="py-1 pr-3 text-right font-medium">
              {t("funnel.columns.count")}
            </th>
            <th scope="col" className="py-1 pr-3 text-right font-medium">
              {t("funnel.columns.share")}
            </th>
            <th scope="col" className="hidden w-1/3 py-1 sm:table-cell">
              <span className="sr-only">{t("funnel.columns.bar")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((s, i) => (
            <tr key={s.key} className="border-b border-border last:border-0">
              <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                {t(`funnel.stage.${s.key}`)}
              </th>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                {s.count === null ? (
                  <span className="text-muted-foreground">{t("funnel.notAvailable")}</span>
                ) : (
                  nf.format(s.count)
                )}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-muted-foreground">
                {pct[i] === null ? "—" : t("funnel.sharePct", { pct: pct[i] ?? 0 })}
              </td>
              <td className="hidden py-1.5 sm:table-cell" aria-hidden="true">
                {s.count === null ? null : (
                  <div className="h-2 rounded-full bg-muted">
                    <div
                      className="h-2 rounded-full bg-primary"
                      style={{ width: `${Math.round((s.count / max) * 100)}%` }}
                    />
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="max-w-prose text-sm text-muted-foreground">{t("funnel.note")}</p>
    </Card>
  );
}

/** The Seller Success funnel (api.admin_seller_funnel, 0114): counts only. A forbidden load shows nothing (the list above says so). */
export function FunnelPanel() {
  const t = useTranslations("adminSellers");
  const q = useSellerFunnel();
  const showSkeleton = useDelayed(q.isPending);
  if (q.isError) {
    return q.error.message === "forbidden" ? null : (
      <p role="alert" className="text-sm text-muted-foreground">
        {t("funnel.error")}
      </p>
    );
  }
  if (q.isPending) {
    // As tall as the loaded panel (heading, six stage rows, the note), so nothing jumps when it arrives.
    return (
      <Card className={showSkeleton ? "space-y-3 p-4" : "invisible space-y-3 p-4"} aria-busy="true">
        <Skeleton className="h-6 w-48" />
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
        <Skeleton className="h-20 w-full" />
      </Card>
    );
  }
  return <Panel f={q.data} />;
}
