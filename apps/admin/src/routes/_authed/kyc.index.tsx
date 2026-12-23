import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseKycSearch } from "../../features/kyc/filters";
import { KycView } from "../../features/kyc/kyc-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/kyc/")({
  validateSearch: parseKycSearch,
  component: KycPage,
});

function KycPage() {
  const t = useTranslations("onboarding");
  const search = Route.useSearch();
  useRememberListSearch("/kyc");
  return (
    <AdminPage title={t("kyc.title")} description={t("kyc.intro")}>
      <KycView search={search} />
    </AdminPage>
  );
}
