import { Card, EmptyState, PaginationNav, StatusChip, buttonVariants, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { offsetForPage, PAGE_SIZE, type CategoryWavesSearch, type WaveFilter } from "./filters";
import {
  listCategoryWaves,
  type CategoryWave,
  type CategoryWaveFilter,
  type CategoryWaveRow,
} from "./mock";

const WAVE_LABEL_KEY: Record<CategoryWave, string> = {
  1: "wave.launch",
  2: "wave.wave1",
  3: "wave.wave2",
};

const WAVE_FILTERS: WaveFilter[] = ["1", "2", "3", "all_india"];

function waveFilterLabelKey(filter: WaveFilter): string {
  return filter === "all_india" ? "wave.allIndia" : WAVE_LABEL_KEY[Number(filter) as CategoryWave];
}

function toCategoryWaveFilter(wave: WaveFilter | undefined): CategoryWaveFilter {
  if (wave === undefined) return undefined;
  if (wave === "all_india") return "all_india";
  return Number(wave) as CategoryWave;
}

/** Builds a `/catalog-waves` search object for a Link, carrying the current filter forward and
 * omitting any key whose value is undefined (exactOptionalPropertyTypes forbids assigning
 * `key: undefined` to an optional field, same convention as ../sellers/sellers-view.tsx). */
function wavesSearch(
  search: CategoryWavesSearch,
  overrides: { wave?: WaveFilter | undefined; page?: number } = {},
): CategoryWavesSearch {
  const wave = "wave" in overrides ? overrides.wave : search.wave;
  const page = overrides.page;
  const result: CategoryWavesSearch = {};
  if (wave) result.wave = wave;
  if (page && page > 1) result.page = page;
  return result;
}

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

function FilterPills({ search }: { search: CategoryWavesSearch }) {
  const t = useTranslations("adminCatalogWaves");
  return (
    <div role="group" aria-label={t("waveFilterLabel")} className="flex flex-wrap gap-2">
      <Link
        to="/catalog-waves"
        search={wavesSearch(search, { wave: undefined })}
        aria-current={search.wave === undefined ? "true" : undefined}
        className={pillClass(search.wave === undefined)}
      >
        {t("filterAll")}
      </Link>
      {WAVE_FILTERS.map((wave) => (
        <Link
          key={wave}
          to="/catalog-waves"
          search={wavesSearch(search, { wave })}
          aria-current={search.wave === wave ? "true" : undefined}
          className={pillClass(search.wave === wave)}
        >
          {t(waveFilterLabelKey(wave))}
        </Link>
      ))}
    </div>
  );
}

function LicenceChips({ licences }: { licences: string[] }) {
  const t = useTranslations("adminCatalogWaves");
  if (licences.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {licences.map((l) => (
        <span
          key={l}
          className="rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium"
        >
          {t(`licence.${l}`)}
        </span>
      ))}
    </div>
  );
}

function ClaimChips({ claims }: { claims: string[] }) {
  const t = useTranslations("adminCatalogWaves");
  if (claims.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {claims.map((c) => (
        <span
          key={c}
          className="rounded-md border border-destructive/50 bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"
        >
          {t(`claim.${c}`)}
        </span>
      ))}
    </div>
  );
}

function ComplianceCell({ row }: { row: CategoryWaveRow }) {
  const t = useTranslations("adminCatalogWaves");
  if (row.totalSellers === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tabular-nums">
      {t("complianceLine", { compliant: row.compliantSellers, total: row.totalSellers })}
    </span>
  );
}

function Rows({ items }: { items: CategoryWaveRow[] }) {
  const t = useTranslations("adminCatalogWaves");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.category")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.wave")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.status")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.licences")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.claims")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.compliance")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <Link
                    to="/catalog-waves/$categoryId"
                    params={{ categoryId: row.id }}
                    className="inline-flex min-h-11 items-center rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {row.name}
                  </Link>
                  {row.allIndiaReady ? (
                    <p className="text-sm font-normal text-muted-foreground">
                      {t("allIndiaReady")}
                    </p>
                  ) : null}
                </th>
                <td className="px-3 py-2">{t(WAVE_LABEL_KEY[row.wave])}</td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="category_gate"
                    status={row.status}
                    label={t(`status.${row.status}`)}
                  />
                </td>
                <td className="px-3 py-2">
                  <LicenceChips licences={row.requiredLicences} />
                </td>
                <td className="px-3 py-2">
                  <ClaimChips claims={row.blockedClaims} />
                </td>
                <td className="px-3 py-2">
                  <ComplianceCell row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((row) => (
          <li key={row.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to="/catalog-waves/$categoryId"
                  params={{ categoryId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {row.name}
                </Link>
                <StatusChip
                  machine="category_gate"
                  status={row.status}
                  label={t(`status.${row.status}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {t(WAVE_LABEL_KEY[row.wave])}
                {row.allIndiaReady ? ` · ${t("allIndiaReady")}` : ""}
              </p>
              <LicenceChips licences={row.requiredLicences} />
              <ClaimChips claims={row.blockedClaims} />
              <p className="text-sm">
                <ComplianceCell row={row} />
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

export function CatalogWavesView({ search }: { search: CategoryWavesSearch }) {
  const t = useTranslations("adminCatalogWaves");
  const page = search.page ?? 1;
  const { items, total } = listCategoryWaves(
    toCategoryWaveFilter(search.wave),
    offsetForPage(page),
    PAGE_SIZE,
  );
  const offset = offsetForPage(page);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < total;
  const btn = (off: boolean) =>
    cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11", off && "invisible");

  return (
    <div className="space-y-4">
      <FilterPills search={search} />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <>
          <Rows items={items} />
          <PaginationNav
            label={t("pager.label")}
            prev={{ href: "#", label: t("pager.previous") }}
            next={{ href: "#", label: t("pager.next") }}
            status={t("showing", { shown: offset + items.length, total })}
            renderLink={({ side }) =>
              side === "prev" ? (
                <Link
                  to="/catalog-waves"
                  search={wavesSearch(search, { page: page - 1 })}
                  rel="prev"
                  className={btn(!hasPrev)}
                  aria-hidden={!hasPrev}
                  tabIndex={hasPrev ? undefined : -1}
                >
                  {t("pager.previous")}
                </Link>
              ) : (
                <Link
                  to="/catalog-waves"
                  search={wavesSearch(search, { page: page + 1 })}
                  rel="next"
                  className={btn(!hasNext)}
                  aria-hidden={!hasNext}
                  tabIndex={hasNext ? undefined : -1}
                >
                  {t("pager.next")}
                </Link>
              )
            }
          />
        </>
      )}
    </div>
  );
}
