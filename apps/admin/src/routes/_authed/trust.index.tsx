import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";
import { parseTrustSearch } from "../../features/trust/filters";
import { TrustView } from "../../features/trust/trust-view";

export const Route = createFileRoute("/_authed/trust/")({
  validateSearch: parseTrustSearch,
  component: TrustPage,
});

function TrustPage() {
  const t = useTranslations("adminTrust");
  const search = Route.useSearch();
  useRememberListSearch("/trust");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <TrustView search={search} />
    </AdminPage>
  );
}
