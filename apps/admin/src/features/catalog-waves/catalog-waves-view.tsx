import { Card, EmptyState, FilterPills, Skeleton, StatusChip, buttonVariants } from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useCategories } from "../catalog-governance/hooks";
import { orderTree } from "../catalog-governance/helpers";
import { useLicenceName } from "../catalog-governance/categories-tab";
import type { ActiveFilter, CategoryWavesSearch, WaveFilter } from "./filters";

const ALL = "all" as const;

/** Active / inactive as a status chip, with "Restricted" said in words beside it. */
export function CategoryState({ active, restricted }: { active: boolean; restricted: boolean }) {
  const t = useTranslations("adminCatalogWaves");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <StatusChip
        machine="category_gate"
        status={active ? "active" : "gated"}
        label={active ? t("state.active") : t("state.inactive")}
      />
      {restricted ? <span className="text-muted-foreground">{t("restricted")}</span> : null}
    </span>
  );
}

export function CatalogWavesView({ search }: { search: CategoryWavesSearch }) {
  const t = useTranslations("adminCatalogWaves");
  const tStates = useTranslations("common.adminStates");
  const navigate = useNavigate();
  const licenceName = useLicenceName();
  const q = useCategories();

  if (q.isPending) return <Skeleton className="h-96 w-full" />;
  if (q.isError)
    return (
      <DeskQueryError
        error={q.error}
        title={t("loadError")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  const all = orderTree(q.data.categories);
  const rows = all.filter(
    (c) =>
      (!search.wave || String(c.wave) === search.wave) &&
      (!search.state || c.active === (search.state === "active")),
  );
  const setFilter = (next: CategoryWavesSearch) =>
    void navigate({ to: "/catalog-waves", search: next, replace: true });
  const filtered = Boolean(search.wave || search.state);

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">{t("note")}</p>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <FilterPills
          label={t("waveFilterLabel")}
          options={[
            { value: ALL, label: t("filterAll") },
            ...(["1", "2", "3"] as const).map((w) => ({ value: w, label: t("wave", { n: w }) })),
          ]}
          value={search.wave ?? ALL}
          onValueChange={(v) =>
            setFilter({
              ...(v === ALL ? {} : { wave: v as WaveFilter }),
              ...(search.state ? { state: search.state } : {}),
            })
          }
        />
        <FilterPills
          label={t("statusFilterLabel")}
          options={[
            { value: ALL, label: t("filterAll") },
            ...(["active", "inactive"] as const).map((s) => ({ value: s, label: t(`state.${s}`) })),
          ]}
          value={search.state ?? ALL}
          onValueChange={(v) =>
            setFilter({
              ...(search.wave ? { wave: search.wave } : {}),
              ...(v === ALL ? {} : { state: v as ActiveFilter }),
            })
          }
        />
      </div>
      {rows.length === 0 ? (
        filtered && all.length > 0 ? (
          <EmptyState
            title={t("emptyFiltered")}
            hint={t("emptyFilteredHint")}
            headingLevel={2}
            secondaryAction={
              <Link
                to="/catalog-waves"
                search={{}}
                className={buttonVariants({ variant: "outline" })}
              >
                {tStates("clearFilters")}
              </Link>
            }
          />
        ) : (
          <EmptyState
            title={t("empty")}
            hint={t("emptyHint")}
            headingLevel={2}
            action={
              <Link to="/catalog-governance" className={buttonVariants({ variant: "outline" })}>
                {t("openGovernance")}
              </Link>
            }
          />
        )
      ) : (
        <>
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
                      <CategoryState active={c.active} restricted={c.restricted} />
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
          <p className="text-center text-sm text-muted-foreground" aria-live="polite">
            {t("showing", { shown: rows.length, total: all.length })}
          </p>
        </>
      )}
    </div>
  );
}
