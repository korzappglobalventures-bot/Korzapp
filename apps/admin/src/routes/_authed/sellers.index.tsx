import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseSellersSearch } from "../../features/sellers/filters";
import { SellersView } from "../../features/sellers/sellers-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/sellers/")({
  validateSearch: parseSellersSearch,
  component: SellersPage,
});

function SellersPage() {
  const t = useTranslations("adminSellers");
  const search = Route.useSearch();
  useRememberListSearch("/sellers");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <SellersView search={search} />
    </AdminPage>
  );
}
