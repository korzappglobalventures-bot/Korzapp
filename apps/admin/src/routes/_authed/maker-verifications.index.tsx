import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseMakerSearch } from "../../features/maker-verifications/filters";
import { MakerQueueView } from "../../features/maker-verifications/queue-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/maker-verifications/")({
  validateSearch: parseMakerSearch,
  component: MakerQueuePage,
});

function MakerQueuePage() {
  const t = useTranslations("adminMaker");
  const search = Route.useSearch();
  useRememberListSearch("/maker-verifications");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <MakerQueueView search={search} />
    </AdminPage>
  );
}
