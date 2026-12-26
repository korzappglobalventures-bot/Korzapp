import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import {
  PlatformListsView,
  parsePlatformListsSearch,
} from "../../features/platform-lists/platform-lists-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/platform-lists")({
  validateSearch: parsePlatformListsSearch,
  component: PlatformListsPage,
});

function PlatformListsPage() {
  const t = useTranslations("wave3AdminCatalog");
  const search = Route.useSearch();
  return (
    <AdminPage title={t("platformLists.title")} description={t("platformLists.intro")}>
      <PlatformListsView search={search} />
    </AdminPage>
  );
}
