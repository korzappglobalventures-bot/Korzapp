import {
  Card,
  EmptyState,
  Skeleton,
  buttonVariants,
  formatDateTime,
  humaniseCode,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { AdminBack, AdminPage, DeskNotFound, DeskQueryError } from "../shell/admin-page";
import { listSearchFor } from "../shell/list-return";
import { useCategoryDetail } from "../catalog-governance/hooks";
import { changeLines } from "../catalog-governance/helpers";
import { useLicenceName } from "../catalog-governance/categories-tab";
import { CategoryState } from "./catalog-waves-view";

/** /catalog-waves/$categoryId: one category's wave, counts and recorded changes, read only. */
export function CategoryWaveDetailView({ categoryId }: { categoryId: string }) {
  const t = useTranslations("adminCatalogWaves");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const licenceName = useLicenceName();
  const q = useCategoryDetail(categoryId);
  const listSearch = listSearchFor("/catalog-waves");
  const fieldLabel = (k: string) =>
    t.has(`field.${k}` as never) ? t(`field.${k}` as never) : humaniseCode(k);
  const fieldValue = (k: string, v: unknown): string | undefined => {
    if (typeof v === "boolean") return v ? t("value.yes") : t("value.no");
    if (k === "parent_id") return v ? t("value.anotherCategory") : t("value.topLevel");
    if (k === "required_licences" && Array.isArray(v))
      return v.length === 0 ? t("value.none") : v.map((x) => licenceName(String(x))).join(", ");
    return undefined;
  };
  const back = (
    <AdminBack to="/catalog-waves" search={listSearch}>
      {t("back")}
    </AdminBack>
  );

  if (q.isPending)
    return (
      <AdminPage title={t("detail.heading")} back={back} narrow>
        <Skeleton className="h-96 w-full" />
      </AdminPage>
    );
  if (q.isError)
    return (
      <AdminPage title={t("detail.heading")} back={back} narrow>
        {q.error.message === "not_found" || q.error.message === "invalid_input" ? (
          <DeskNotFound
            title={t("notFound")}
            hint={t("notFoundHint")}
            backTo="/catalog-waves"
            backSearch={listSearch}
            backLabel={t("back")}
          />
        ) : (
          <DeskQueryError
            error={q.error}
            title={t("detail.loadError")}
            onRetry={() => void q.refetch()}
            retrying={q.isRefetching}
          />
        )}
      </AdminPage>
    );

  const { category: c, usage, history } = q.data;
  return (
    <AdminPage
      title={c.name}
      back={back}
      meta={<CategoryState active={c.active} restricted={c.restricted} />}
      actions={
        <Link
          to="/catalog-governance"
          search={{ tab: "categories" }}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("editInGovernance")}
        </Link>
      }
      narrow
    >
      <Card className="p-4">
        <dl className="divide-y divide-border text-sm">
          {(
            [
              [t("columns.wave"), t("wave", { n: c.wave })],
              [
                t("columns.licences"),
                c.required_licences.length === 0
                  ? "—"
                  : c.required_licences.map(licenceName).join(", "),
              ],
              [t("columns.products"), usage.live_products],
              [t("detail.inReview"), usage.busy_products - usage.live_products],
              [t("columns.sellers"), usage.live_sellers],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-3 py-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-sm text-muted-foreground">{t("detail.subtreeNote")}</p>
      </Card>
      <section aria-labelledby="wave-history" className="space-y-2">
        <h2 id="wave-history" className="text-base font-semibold">
          {t("detail.history")}
        </h2>
        {history.length === 0 ? (
          <EmptyState title={t("detail.historyEmpty")} className="py-6" />
        ) : (
          <ul className="space-y-2">
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <Card className="space-y-0.5 p-3 text-sm">
                  <p className="font-medium">
                    {t.has(`action.${h.action}` as never)
                      ? t(`action.${h.action}` as never)
                      : t("action.other")}{" "}
                    <span className="font-normal text-muted-foreground">
                      · {formatDateTime(h.at, locale)}
                      {h.by_you ? ` · ${t("detail.you")}` : ""}
                    </span>
                  </p>
                  {changeLines(h, fieldLabel, fieldValue).map((l) => (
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
    </AdminPage>
  );
}
