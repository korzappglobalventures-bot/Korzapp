import { Alert, Card, EmptyState, Skeleton, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useCategories } from "../catalog-governance/hooks";
import { orderTree } from "../catalog-governance/helpers";
import { useLicenceName } from "../catalog-governance/categories-tab";
import type { CategoryWavesSearch } from "./filters";

const chip = (active: boolean) =>
  cn(
    "inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium",
    active ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
  );

export function CatalogWavesView({ search }: { search: CategoryWavesSearch }) {
  const t = useTranslations("adminCatalogWaves");
  const licenceName = useLicenceName();
  const q = useCategories();
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError)
    return (
      <Alert variant="error">
        {q.error.message === "forbidden" ? t("forbidden") : t("loadError")}
      </Alert>
    );
  const rows = orderTree(q.data.categories).filter(
    (c) =>
      (!search.wave || String(c.wave) === search.wave) &&
      (!search.state || c.active === (search.state === "active")),
  );
  return (
    <div className="space-y-4">
      <Alert variant="info">{t("note")}</Alert>
      <nav aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
        <Link to="/catalog-waves" search={{}} className={chip(!search.wave && !search.state)}>
          {t("filterAll")}
        </Link>
        {(["1", "2", "3"] as const).map((w) => (
          <Link
            key={w}
            to="/catalog-waves"
            search={{ wave: w }}
            aria-current={search.wave === w ? "page" : undefined}
            className={chip(search.wave === w)}
          >
            {t("wave", { n: w })}
          </Link>
        ))}
        {(["active", "inactive"] as const).map((s) => (
          <Link
            key={s}
            to="/catalog-waves"
            search={{ state: s }}
            aria-current={search.state === s ? "page" : undefined}
            className={chip(search.state === s)}
          >
            {t(`state.${s}`)}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("tableLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {(["category", "wave", "status", "licences", "products", "sellers"] as const).map(
                  (c) => (
                    <th key={c} scope="col" className="px-3 py-2 font-medium">
                      {t(`columns.${c}`)}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-b border-border last:border-0">
                  <th
                    scope="row"
                    className="px-3 py-2 text-left font-medium"
                    style={{ paddingLeft: `${0.75 + (c.depth - 1) * 1.25}rem` }}
                  >
                    <Link
                      to="/catalog-waves/$categoryId"
                      params={{ categoryId: c.id }}
                      className="inline-flex min-h-11 items-center underline-offset-2 hover:underline"
                    >
                      {c.name}
                    </Link>
                  </th>
                  <td className="px-3 py-2">{t("wave", { n: c.wave })}</td>
                  <td className="px-3 py-2">
                    {c.active ? t("state.active") : t("state.inactive")}
                    {c.restricted ? ` · ${t("restricted")}` : ""}
                  </td>
                  <td className="px-3 py-2">
                    {c.required_licences.length === 0
                      ? "—"
                      : c.required_licences.map(licenceName).join(", ")}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{c.live_products}</td>
                  <td className="px-3 py-2 tabular-nums">{c.live_sellers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card className="space-y-1 p-4">
        <h2 className="text-base font-semibold">{t("notBuilt.title")}</h2>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          {(["checklist", "claims", "gating", "history"] as const).map((k) => (
            <li key={k}>{t(`notBuilt.${k}`)}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
