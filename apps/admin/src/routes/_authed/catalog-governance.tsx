import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CatalogGovernanceView } from "../../features/catalog-governance/catalog-governance-view";

export const Route = createFileRoute("/_authed/catalog-governance")({
  component: CatalogGovernancePage,
});

function CatalogGovernancePage() {
  const t = useTranslations("adminCatalogGovernance");
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <CatalogGovernanceView />
    </main>
  );
}
