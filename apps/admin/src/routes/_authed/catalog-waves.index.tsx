import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseCategoryWavesSearch } from "../../features/catalog-waves/filters";
import { CatalogWavesView } from "../../features/catalog-waves/catalog-waves-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/catalog-waves/")({
  validateSearch: parseCategoryWavesSearch,
  component: CatalogWavesPage,
});

function CatalogWavesPage() {
  const t = useTranslations("adminCatalogWaves");
  const search = Route.useSearch();
  useRememberListSearch("/catalog-waves");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <CatalogWavesView search={search} />
    </AdminPage>
  );
}
