import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { SynonymsView } from "../../features/search-synonyms/synonyms-view";

export const Route = createFileRoute("/_authed/search-synonyms")({
  component: SearchSynonymsPage,
});

function SearchSynonymsPage() {
  const t = useTranslations("adminSearchSynonyms");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <SynonymsView />
    </AdminPage>
  );
}
