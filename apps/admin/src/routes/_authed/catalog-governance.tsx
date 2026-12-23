import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import {
  CatalogGovernanceView,
  parseGovernanceSearch,
} from "../../features/catalog-governance/catalog-governance-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/catalog-governance")({
  validateSearch: parseGovernanceSearch,
  component: CatalogGovernancePage,
});

function CatalogGovernancePage() {
  const t = useTranslations("adminCatalogGovernance");
  const search = Route.useSearch();
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <CatalogGovernanceView search={search} />
    </AdminPage>
  );
}
