import { Alert, Card, EmptyState, Skeleton, buttonVariants } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useCategoryDetail } from "../catalog-governance/hooks";
import { changeLines } from "../catalog-governance/helpers";
import { useLicenceName } from "../catalog-governance/categories-tab";

export function CategoryWaveDetailView({ categoryId }: { categoryId: string }) {
  const t = useTranslations("adminCatalogWaves");
  const locale = useLocale();
  const licenceName = useLicenceName();
  const q = useCategoryDetail(categoryId);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (q.data) heading.current?.focus();
  }, [q.data]);

  const back = (
    <Link to="/catalog-waves" className={buttonVariants({ variant: "outline" })}>
      {t("back")}
    </Link>
  );
  if (q.isPending) return <Skeleton className="m-4 h-40" />;
  if (q.isError)
    return (
      <div className="mx-auto w-full max-w-4xl space-y-3 p-4">
        <Alert variant="error">
          {q.error.message === "not_found"
            ? t("notFound")
            : q.error.message === "forbidden"
              ? t("forbidden")
              : t("loadError")}
        </Alert>
        {back}
      </div>
    );
  const { category: c, usage, history } = q.data;
  const when = (iso: string) =>
    new Date(iso).toLocaleString(locale === "hi" ? "hi-IN" : "en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    });
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-4xl space-y-4 p-4 outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">
          {c.name}
        </h1>
        <div className="flex gap-2">
          <Link to="/catalog-governance" className={buttonVariants({ variant: "outline" })}>
            {t("editInGovernance")}
          </Link>
          {back}
        </div>
      </div>
      <Card className="p-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t("columns.wave")}</dt>
          <dd>{t("wave", { n: c.wave })}</dd>
          <dt className="text-muted-foreground">{t("columns.status")}</dt>
          <dd>
            {c.active ? t("state.active") : t("state.inactive")}
            {c.restricted ? ` · ${t("restricted")}` : ""}
          </dd>
          <dt className="text-muted-foreground">{t("columns.licences")}</dt>
          <dd>
            {c.required_licences.length === 0
              ? "—"
              : c.required_licences.map(licenceName).join(", ")}
          </dd>
          <dt className="text-muted-foreground">{t("columns.products")}</dt>
          <dd className="tabular-nums">{usage.live_products}</dd>
          <dt className="text-muted-foreground">{t("detail.inReview")}</dt>
          <dd className="tabular-nums">{usage.busy_products - usage.live_products}</dd>
          <dt className="text-muted-foreground">{t("columns.sellers")}</dt>
          <dd className="tabular-nums">{usage.live_sellers}</dd>
        </dl>
        <p className="mt-2 text-sm text-muted-foreground">{t("detail.subtreeNote")}</p>
      </Card>
      <section aria-labelledby="wave-history" className="space-y-2">
        <h2 id="wave-history" className="text-base font-semibold">
          {t("detail.history")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("detail.historyNote")}</p>
        {history.length === 0 ? (
          <EmptyState title={t("detail.historyEmpty")} />
        ) : (
          <ul className="space-y-2">
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <Card className="space-y-0.5 p-3 text-sm">
                  <p className="font-medium">
                    {t.has(`action.${h.action}` as never)
                      ? t(`action.${h.action}` as never)
                      : h.action}{" "}
                    <span className="font-normal text-muted-foreground">
                      · {when(h.at)}
                      {h.by_you ? ` · ${t("detail.you")}` : ""}
                    </span>
                  </p>
                  {changeLines(h).map((l) => (
                    <p key={l} className="text-muted-foreground">
                      {l}
                    </p>
                  ))}
                  {h.reason ? <p>{t("detail.reason", { reason: h.reason })}</p> : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
